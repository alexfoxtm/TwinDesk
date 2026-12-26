// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2 (docs/protocol.md "fx2", the computers' shared/fx2-engine.js, Android's Fx2.kt): the
// computer's files engine has a server of its own (welcome {fx2: {port}}). A file up to 8 MB goes as
// one range, a bigger one as 4 ranges at once, each its own TLS connection (pinned like the session):
//   PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=, the fx token in x-twindesk-fx.
// Straight HTTP/1.1 on Network.framework sockets: each range is read (or written) at its offset and
// hashed (SHA-256) as it streams, with no temporary copy and nothing read twice. file.end carries
// the sender's hashes ({fx2: [hex]}, sha256 = SHA-256 of the hashes joined by ','). Anything wrong
// before a byte went (early): that file and the rest of the session's go the fx way.
import Foundation
import Network
import CryptoKit
import Darwin

enum Fx2 {
    static let path = "/twindesk/fx2/"
    static let oneRangeMax: Int64 = 8 << 20
    static let ranges: Int64 = 4
    static let align: Int64 = 1 << 20
    static let ioBytes = 1 << 20
    static let inFlight = 4 // sends handed to the socket at once, per range

    struct Range { let i: Int; let off: Int64; let len: Int64 }
    struct To { let host: String; let port: UInt16; let fp: String; let token: String }
    struct Failure: Error { let early: Bool; let why: String }
    typealias Done = (Result<[String], Failure>) -> Void
    typealias RangeDone = (Int, String) -> Void

    // The ranges a fetch finished, in whatever order they arrive. The connection queue writes
    // them and a main-queue keep() reads them, so one lock covers both. An attempt is the live
    // fetch: a range from an older one (the computer went another way) is not recorded. ended
    // is the job's own end, under the same lock, so a range the job has given up on is not
    // stored after the check.
    final class Finished {
        private let lock = NSLock()
        private var hashes: [Int: String] = [:]
        private var attempt = 0
        private var live = false
        private var ended = false

        func start(_ attempt: Int) {
            lock.lock()
            self.attempt = attempt
            live = true
            ended = false
            lock.unlock()
        }

        // The job ended (all ranges in, or failed): a later range is not stored. Only the
        // current attempt can end it: an older job's end arriving after a new start is ignored.
        func end(_ attempt: Int) {
            lock.lock()
            if self.attempt == attempt { ended = true }
            lock.unlock()
        }

        // The bytes are gone (truncated back to the resume prefix): forget them.
        func stop() {
            lock.lock()
            live = false
            hashes.removeAll()
            lock.unlock()
        }

        @discardableResult
        func record(_ i: Int, _ h: String, _ attempt: Int) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard live, !ended, self.attempt == attempt else { return false }
            hashes[i] = h
            return true
        }

        func snapshot() -> [Int: String] {
            lock.lock()
            defer { lock.unlock() }
            return hashes
        }
    }

    // One range finished on the connection queue: the hash is recorded here, before the hop
    // to the job's queue, so a main-queue keep() that runs while the hop is still queued sees
    // it. The hop updates the job and the main notice updates UI: neither is the only record.
    static func rangeFinished(_ i: Int, _ h: String, record: RangeDone?, hop: DispatchQueue, job: @escaping () -> Void) {
        record?(i, h)
        hop.async(execute: job)
    }

    // The same plan as the engine's: the computer refuses a range that isn't one of it.
    static func plan(_ size: Int64) -> [Range] {
        if size <= oneRangeMax { return [Range(i: 0, off: 0, len: size)] }
        let step = ((size + ranges * align - 1) / (ranges * align)) * align
        var out: [Range] = []
        var off: Int64 = 0
        while off < size {
            out.append(Range(i: out.count, off: off, len: min(step, size - off)))
            off += step
        }
        return out
    }

    static func joined(_ hashes: [String]) -> String { Proto.sha256(Data(hashes.joined(separator: ",").utf8)).hex }

    private static func isHash(_ s: String) -> Bool {
        s.count == 64 && s.allSatisfy { $0.isHexDigit && !$0.isUppercase }
    }

    // The ranges still to get or send when the leading `have` ones are already there. Never the
    // whole file: a transfer with nothing left to move is not one.
    static func missing(_ have: [String], of size: Int64) -> [Range] {
        let ranges = plan(size)
        return Array(ranges.dropFirst(min(have.count, ranges.count - 1)))
    }

    // What a receiver with these complete leading ranges may propose in file.accept, or nil:
    // at least one whole range, never the whole file, each a SHA-256 in hex.
    static func propose(_ hashes: [String], of size: Int64) -> [String]? {
        let ranges = plan(size)
        guard !hashes.isEmpty, hashes.count < ranges.count, hashes.allSatisfy(isHash) else { return nil }
        return hashes
    }

    // How many complete leading ranges a receive has: the bytes a chunk path wrote from its
    // offset, the ranges fx2 finished (they arrive out of order, so a byte counter alone is
    // not a prefix), and the ranges a kept file already holds. have: the ranges a resume
    // started from. proposal: the ranges file.accept proposed for a kept file; until the
    // computer answers, nothing of its bytes is in, so those ranges are still a prefix.
    static func leading(of size: Int64, off: Int64, got: Int64, fx2: [Int: String], have: [String], proposal: [String] = []) -> Int {
        let ranges = plan(size)
        guard ranges.count > 1 else { return 0 }
        var byBytes = 0
        while byBytes < ranges.count, ranges[byBytes].off + ranges[byBytes].len <= off + got { byBytes += 1 }
        var byRanges = min(have.count, ranges.count - 1)
        if off == 0, got == 0, fx2.isEmpty, have.isEmpty {
            byRanges = max(byRanges, min(proposal.count, ranges.count - 1))
        }
        while byRanges < ranges.count - 1, fx2[byRanges] != nil { byRanges += 1 }
        return min(max(byBytes, byRanges), ranges.count - 1)
    }

    // The leading ranges of a receive worth keeping, and their hashes read from the file's
    // start. A range the store names past the shortened file is forgotten: the prefix the file
    // still holds is kept. nil only when less than one complete leading range remains.
    static func keepable(_ url: URL, size: Int64, off: Int64, got: Int64, fx2: [Int: String], have: [String], proposal: [String] = []) -> (k: Int, hashes: [String])? {
        let ranges = plan(size)
        guard ranges.count > 1 else { return nil }
        var k = leading(of: size, off: off, got: got, fx2: fx2, have: have, proposal: proposal)
        while k > 0 {
            if let d = hashRanges(url, ranges, k) { return (k, d.hashes) }
            k -= 1 // a named range whose bytes are not in the file (a truncation): forget it
        }
        return nil
    }

    // One file.chunk's fields. The first chunk of a resumed send repeats where it starts: the
    // receiver restarts unless it sees off. Later chunks stay as they are.
    static func chunkFields(id: String, seq: Int, data: Data, off: Int64) -> JSON {
        var m: JSON = ["id": id, "seq": seq, "data": data.base64EncodedString()]
        if seq == 0, off > 0 { m["off"] = off }
        return m
    }

    // One buffer per synchronous file pass. Consume each slice before the next read so
    // Data can reuse its storage. Asynchronous socket sends still own their own bytes.
    struct ReadBuffer {
        private var bytes = Data(count: ioBytes)

        mutating func read(_ file: FileHandle, remaining: Int64 = Int64.max) -> Data? {
            let limit = Int(min(remaining, Int64(ioBytes)))
            let n = bytes.withUnsafeMutableBytes { raw -> Int in
                while true {
                    let n = Darwin.read(file.fileDescriptor, raw.baseAddress, limit)
                    if n >= 0 || errno != EINTR { return n }
                }
            }
            return n < 0 ? nil : bytes.prefix(n)
        }
    }

    // The hashes of a file's first k ranges, read once from its start, and the whole-file hash
    // fed the same bytes (a sender's hash goes on from where a resume starts).
    static func hashRanges(_ url: URL, _ ranges: [Range], _ k: Int) -> (hashes: [String], whole: SHA256)? {
        guard k > 0, k <= ranges.count, let fh = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? fh.close() }
        var out: [String] = []
        var whole = SHA256()
        var buffer = ReadBuffer()
        for r in ranges.prefix(k) {
            var h = SHA256()
            var left = r.len
            while left > 0 {
                guard let d = buffer.read(fh, remaining: left), !d.isEmpty else { return nil }
                h.update(data: d)
                whole.update(data: d)
                left -= Int64(d.count)
            }
            out.append(Data(h.finalize()).hex)
        }
        return (out, whole)
    }

    // A sender's check of a receiver's proposal against its own file. nil (start at 0) unless the
    // file is the offered size and every proposed range matches, hashed from its start.
    static func verify(_ url: URL, size: Int64, proposal: [String]?) -> (off: Int64, hashes: [String], whole: SHA256)? {
        let ranges = plan(size)
        guard let p = proposal, !p.isEmpty, p.count < ranges.count else { return nil }
        guard let onDisk = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, Int64(onDisk) == size else { return nil }
        guard let d = hashRanges(url, ranges, p.count) else { return nil }
        for (i, h) in d.hashes.enumerated() where p[i].lowercased() != h { return nil }
        return (ranges[p.count].off, d.hashes, d.whole)
    }

    // Where a receive goes on: the offset after the ranges we proposed, only when the computer
    // answers exactly that. Anything else (another offset, or no answer) starts it at 0.
    static func resumeOffset(_ answer: Int64?, proposal: [String], size: Int64) -> Int64 {
        let ranges = plan(size)
        guard !proposal.isEmpty, proposal.count < ranges.count else { return 0 }
        let off = ranges[proposal.count].off
        return answer == off ? off : 0
    }

    static func same(_ theirs: Any?, _ ours: [String]) -> Bool {
        guard let a = theirs as? [Any], a.count == ours.count else { return false }
        for (i, h) in ours.enumerated() where ((a[i] as? String) ?? "").lowercased() != h { return false }
        return true
    }

    // Our file, PUT in its ranges at once. have: the leading ranges the computer already has
    // (a resume); their bytes are not read again. record comes on the job's queue as each range
    // finishes (a pause or a drop may keep the file); range and progress on the main queue.
    // Returns its stop (Cancel on the Files page): done then fails with "cancelled".
    @discardableResult
    static func put(_ to: To, id: String, url: URL, size: Int64, have: [String] = [], record: RangeDone? = nil, range: RangeDone? = nil, onEnd: (() -> Void)? = nil, progress: @escaping (Int64) -> Void, done: @escaping Done) -> () -> Void {
        let j = Job(to, id: id, url: url, size: size, put: true, have: have, record: record, range: range, onEnd: onEnd, progress: progress, done: done)
        j.start()
        return { j.cancel() }
    }

    // The computer's file, its ranges fetched at once into `url` (truncated to `size` first).
    // have: the leading ranges already in `url` (a resume); they are not asked for again.
    // record comes on the job's queue as each range finishes (a pause or a drop may keep the
    // file); range and progress on the main queue.
    // Returns its stop (the computer went another way): done then fails with "cancelled".
    @discardableResult
    static func get(_ to: To, id: String, url: URL, size: Int64, have: [String] = [], record: RangeDone? = nil, range: RangeDone? = nil, onEnd: (() -> Void)? = nil, progress: @escaping (Int64) -> Void, done: @escaping Done) -> () -> Void {
        let j = Job(to, id: id, url: url, size: size, put: false, have: have, record: record, range: range, onEnd: onEnd, progress: progress, done: done)
        j.start()
        return { j.cancel() }
    }

    // Nothing through by then (a connection or TLS handshake that hangs: NWConnection has no timeout
    // of its own): an early failure, so the file goes the fx way at once. Under the computer's own
    // 10 s (fastfile.js PULL_MS), which otherwise gives up first while this one still waits.
    static let firstByteSeconds: Double = 7

    private final class Job {
        let to: To, id: String, url: URL, size: Int64, put: Bool
        let have: [String]
        let progress: (Int64) -> Void
        let onRecord: RangeDone? // each range finished, on the connection queue (before keep() may read it)
        let onRange: RangeDone? // each range finished, on the main queue (UI, progress)
        let onEnd: (() -> Void)? // the job ended: a later range is not accepted
        let done: Done
        private let q = DispatchQueue(label: "td.fx2.job")
        private var hashes: [String?] = []
        private var left = 0
        private var moved: Int64 = 0 // bytes through, all ranges (0 at a failure: early)
        private var unreported: Int64 = 0
        private var reportAt = Date.distantPast
        private var ended = false
        private var conns: [NWConnection] = []

        init(_ to: To, id: String, url: URL, size: Int64, put: Bool, have: [String], record: RangeDone?, range: RangeDone?, onEnd: (() -> Void)?, progress: @escaping (Int64) -> Void, done: @escaping Done) {
            self.to = to; self.id = id; self.url = url; self.size = size; self.put = put; self.have = have; self.onRecord = record; self.onRange = range; self.onEnd = onEnd; self.progress = progress; self.done = done
        }

        func start() {
            let plan = Fx2.plan(size)
            let missing = Fx2.missing(have, of: size)
            hashes = Array(repeating: nil, count: plan.count)
            for i in 0..<(plan.count - missing.count) { hashes[i] = have[i] }
            left = missing.count
            if !put {
                guard let fh = try? FileHandle(forWritingTo: url), (try? fh.truncate(atOffset: UInt64(size))) != nil else {
                    return fail("can't write the file")
                }
                try? fh.close()
            }
            for r in missing { open(r) }
            q.asyncAfter(deadline: .now() + Fx2.firstByteSeconds) { [weak self] in
                guard let self = self, !self.ended, self.moved == 0 else { return }
                self.fail("no answer in \(Int(Fx2.firstByteSeconds)) s")
            }
        }

        func cancel() { fail("cancelled") }

        private func fail(_ why: String) {
            q.async {
                guard !self.ended else { return }
                self.ended = true
                self.onEnd?() // under the store's lock: a range after this is not recorded
                self.conns.forEach { $0.cancel() }
                let f = Failure(early: self.moved == 0, why: why)
                DispatchQueue.main.async { self.done(.failure(f)) }
            }
        }

        private func rangeDone(_ i: Int, _ h: String) {
            // Recorded on the connection queue, before the hop: a keep() on main (a pause or a
            // dropped session) may run while the job block is still queued, and must see it.
            Fx2.rangeFinished(i, h, record: onRecord, hop: q) {
                guard !self.ended else { return }
                self.hashes[i] = h
                self.left -= 1
                if let onRange = self.onRange { DispatchQueue.main.async { onRange(i, h) } }
                guard self.left == 0 else { return }
                self.ended = true
                self.onEnd?()
                self.conns.forEach { $0.cancel() }
                let n = self.unreported
                self.unreported = 0
                let all = self.hashes.map { $0 ?? "" }
                DispatchQueue.main.async {
                    if n > 0 { self.progress(n) }
                    self.done(.success(all))
                }
            }
        }

        private func count(_ n: Int) {
            q.async {
                self.moved += Int64(n)
                self.unreported += Int64(n)
                let now = Date()
                guard now.timeIntervalSince(self.reportAt) > 0.1 else { return }
                self.reportAt = now
                let k = self.unreported
                self.unreported = 0
                DispatchQueue.main.async { self.progress(k) }
            }
        }

        private func open(_ r: Range) {
            let rq = DispatchQueue(label: "td.fx2.range")
            let tls = NWProtocolTLS.Options()
            let pin = to.fp
            sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
                complete(Link.leafFingerprint(sec_trust_copy_ref(trust).takeRetainedValue()) == pin)
            }, rq)
            let tcp = NWProtocolTCP.Options()
            tcp.noDelay = true
            let c = NWConnection(host: NWEndpoint.Host(to.host), port: NWEndpoint.Port(rawValue: to.port)!, using: NWParameters(tls: tls, tcp: tcp))
            q.sync { conns.append(c) }
            var began = false
            c.stateUpdateHandler = { [weak self] st in
                guard let self = self else { return }
                switch st {
                case .ready:
                    if began { return }
                    began = true
                    if self.put { self.send(c, r) } else { self.fetch(c, r) }
                case .failed(let e): self.fail("\(e)")
                case .waiting(let e): self.fail("\(e)") // unreachable: not worth waiting for
                default: break
                }
            }
            c.start(queue: rq)
        }

        private func head(_ method: String, _ r: Range) -> Data {
            let enc = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? id
            let host = to.host.contains(":") ? "[\(to.host)]" : to.host
            var s = "\(method) \(Fx2.path)\(enc)?i=\(r.i)&off=\(r.off)&len=\(r.len)&total=\(size) HTTP/1.1\r\n"
            s += "Host: \(host):\(to.port)\r\n\(Proto.fxHeader): \(to.token)\r\nConnection: close\r\n"
            if method == "PUT" { s += "Content-Type: application/octet-stream\r\nContent-Length: \(r.len)\r\n" }
            return Data((s + "\r\n").utf8)
        }

        // PUT: the range read at its offset, hashed, a few sends handed to the socket at once.
        private func send(_ c: NWConnection, _ r: Range) {
            guard let fh = try? FileHandle(forReadingFrom: url), (try? fh.seek(toOffset: UInt64(r.off))) != nil else {
                return fail("can't read the file")
            }
            c.send(content: head("PUT", r), completion: .contentProcessed { _ in })
            var h = SHA256()
            var left = r.len
            var flying = 0
            var finished = false
            func finish() {
                if finished { return }
                finished = true
                try? fh.close()
                let hex = Data(h.finalize()).hex
                self.status(c) { code, _ in
                    if (200..<300).contains(code) { self.rangeDone(r.i, hex) } else { self.fail("HTTP \(code)") }
                }
            }
            func pump() {
                while flying < Fx2.inFlight && left > 0 {
                    let n = Int(min(left, Int64(Fx2.ioBytes)))
                    let d: Data
                    do { d = try fh.read(upToCount: n) ?? Data() } catch { return fail("read: \(error.localizedDescription)") }
                    if d.count != n { return fail("the file changed") }
                    h.update(data: d)
                    left -= Int64(n)
                    flying += 1
                    c.send(content: d, completion: .contentProcessed { e in
                        flying -= 1
                        if let e = e { return self.fail("\(e)") }
                        self.count(n)
                        pump()
                    })
                }
                if left == 0 && flying == 0 { finish() }
            }
            pump()
        }

        // GET: the body written at the range's offset, hashed as it comes.
        private func fetch(_ c: NWConnection, _ r: Range) {
            c.send(content: head("GET", r), completion: .contentProcessed { _ in })
            status(c) { code, first in
                guard code == 200 else { return self.fail("HTTP \(code)") }
                guard let fh = try? FileHandle(forWritingTo: self.url), (try? fh.seek(toOffset: UInt64(r.off))) != nil else {
                    return self.fail("can't write the file")
                }
                var h = SHA256()
                var got: Int64 = 0
                var pending = Data()
                func take(_ d: Data) -> Bool {
                    if got + Int64(d.count) > r.len { return false }
                    h.update(data: d)
                    pending.append(d)
                    got += Int64(d.count)
                    if pending.count >= Fx2.ioBytes || got == r.len {
                        do { try fh.write(contentsOf: pending) } catch { return false }
                        self.count(pending.count)
                        pending.removeAll(keepingCapacity: true)
                    }
                    return true
                }
                func finish() {
                    try? fh.close()
                    self.rangeDone(r.i, Data(h.finalize()).hex)
                }
                if !first.isEmpty, !take(first) { try? fh.close(); return self.fail("too long") }
                func more() {
                    if got == r.len { return finish() }
                    c.receive(minimumIncompleteLength: 1, maximumLength: Fx2.ioBytes) { d, _, end, err in
                        if let d = d, !d.isEmpty, !take(d) { try? fh.close(); return self.fail("too long, or no room") }
                        if got == r.len { return finish() }
                        if end || err != nil { try? fh.close(); return self.fail(err.map { "\($0)" } ?? "closed early") }
                        more()
                    }
                }
                more()
            }
        }

        // The response's status code, and whatever of the body came with the head.
        private func status(_ c: NWConnection, _ buf: Data = Data(), _ done: @escaping (Int, Data) -> Void) {
            c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { d, _, end, err in
                var b = buf
                if let d = d { b.append(d) }
                if let k = b.range(of: Data("\r\n\r\n".utf8)) {
                    let line = String(decoding: b[b.startIndex..<k.lowerBound], as: UTF8.self).split(separator: "\r\n").first ?? ""
                    let parts = line.split(separator: " ")
                    return done(parts.count > 1 ? Int(parts[1]) ?? 0 : 0, Data(b[k.upperBound...]))
                }
                if end || err != nil || b.count > 16384 { return done(0, Data()) }
                self.status(c, b, done)
            }
        }
    }
}
