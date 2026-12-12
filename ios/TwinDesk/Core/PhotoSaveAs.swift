// TwinDesk — GPL-3.0, see LICENSE.
// The computer's Save As request for one photo (media.saveAs), kept apart from Hub (Photos, UIKit)
// so it can be checked on macOS without a device. The Mac offers Save As only for a photo, on the
// connection the listing came from, and withdraws it when that connection changes.
import Foundation

enum PhotoSaveAs {
    struct Request: Equatable {
        let id: String
        let batch: String
    }

    enum Plan: Equatable {
        case ignore // not ours to answer: a bad request, or the route it came on is gone
        case fail(String) // that photo cannot be read: media.saveAs {batch, ok: false}
        case send(Request)
    }

    // i123: a photo this session listed, with a batch shaped as Android accepts it
    // ([0-9a-f]{8}-…, and the Mac's randomUUID is lowercase). v123 (a video), i, i12x, i with 19
    // digits, an empty, uppercase or malformed batch: no.
    static func request(id: String, batch: String) -> Request? {
        guard isBatch(batch) else { return nil }
        guard id.count <= 19, id.first == "i" else { return nil }
        let digits = id.dropFirst()
        guard !digits.isEmpty, digits.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        return Request(id: id, batch: batch)
    }

    // What to do with a request on the route it came on. The route is checked again when the answer
    // is sent (Link.sendFile), so a stale one is ignored here and the answer is dropped there too.
    // `listed` is that route's own listing: a phone-to-phone session fills the same id table
    // (Hub.page), so a photo id alone does not prove this computer was shown it.
    static func plan(id: String, batch: String, routeCurrent: Bool, photo: Bool, listed: Bool) -> Plan {
        guard let r = request(id: id, batch: batch), routeCurrent else { return .ignore }
        return photo && listed ? .send(r) : .fail(r.batch)
    }

    // The answer when the photo could not be read or its file offer could not be sent.
    static func failed(_ batch: String) -> [String: Any] { ["batch": batch, "ok": false] }

    // The Photos switch a Save As started under. Turning Photos off (or a new session) ends it, so an
    // export or file send that began before cannot finish after; a later switch-on is a new grant.
    // The token is read from the file-sending queue too, so the generation is behind a lock.
    final class Grant {
        struct Token {
            fileprivate let owner: Grant
            fileprivate let generation: Int
            var valid: Bool { owner.valid(generation) }
            // The last check and what it allows are one step: an invalidate on another queue
            // either lands before it (nothing runs) or waits until the write is submitted.
            func whileValid(_ body: () -> Bool) -> Bool { owner.whileValid(generation, body) }
        }

        private let lock = NSLock()
        private var generation = 0

        func invalidate() {
            lock.lock()
            generation += 1
            lock.unlock()
        }

        func token() -> Token {
            lock.lock()
            defer { lock.unlock() }
            return Token(owner: self, generation: generation)
        }

        fileprivate func valid(_ g: Int) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            return g == generation
        }

        // `body` runs under the lock: it must not ask this grant anything (the lock is not
        // recursive), only do the work the grant authorizes.
        fileprivate func whileValid(_ g: Int, _ body: () -> Bool) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard g == generation else { return false }
            return body()
        }
    }

    // The Save As copy being written from PhotoKit's data handler. A failed write is recorded,
    // never raised (FileHandle.write(_:) raises NSException, which ends the app); later chunks
    // are dropped and the caller cancels the PhotoKit request once. Locked, so it does not rely
    // on PhotoKit's handler queue being serial.
    final class Stage {
        enum Append: Equatable { case ok, failedNow, ignored }

        private let lock = NSLock()
        private let write: (Data) throws -> Void
        private let close: () throws -> Void
        private var failureValue: Error?
        private var bytes = 0
        private var finished = false

        init(write: @escaping (Data) throws -> Void, close: @escaping () throws -> Void) {
            self.write = write
            self.close = close
        }

        convenience init(_ h: FileHandle) {
            self.init(write: { try h.write(contentsOf: $0) }, close: { try h.close() })
        }

        func append(_ d: Data) -> Append {
            lock.lock()
            defer { lock.unlock() }
            if finished || failureValue != nil { return .ignored }
            do {
                try write(d)
                bytes += d.count
                return .ok
            } catch {
                failureValue = error
                return .failedNow
            }
        }

        // nil after the first call. true only when PhotoKit delivered, no write failed, close
        // succeeded and at least one byte was written.
        func finish(delivery: Error?) -> Bool? {
            lock.lock()
            defer { lock.unlock() }
            if finished { return nil }
            finished = true
            do { try close() } catch { if failureValue == nil { failureValue = error } }
            guard delivery == nil else { return false }
            return failureValue == nil && bytes > 0
        }

        var failure: Error? {
            lock.lock()
            defer { lock.unlock() }
            return failureValue
        }
    }

    // One Save As, from request to its end. The phone's bound sits just past the Mac's
    // (shared/asked-send.js DEFAULT_MS, 120 s, started before this request arrived), so it never
    // cuts a transfer the Mac still waits for, and nothing staged outlives the Mac's request by more.
    static let lifetime: TimeInterval = 130
    enum Phase: Equatable { case exporting, handedOff, ended }
    enum Event: Equatable {
        case receiverEnded(sameRoute: Bool, ok: Bool)
        case expired
        case exported(handedOff: Bool)
        case withdrawn
    }
    enum Action: Equatable { case cancelExport, cancelBatch }

    static func next(_ p: Phase, _ e: Event) -> (Phase, [Action]) {
        switch (p, e) {
        case (.exporting, .receiverEnded(let sameRoute, let ok)):
            return sameRoute && !ok ? (.ended, [.cancelExport]) : (.exporting, [])
        case (.exporting, .expired), (.exporting, .withdrawn):
            return (.ended, [.cancelExport])
        case (.exporting, .exported(let handedOff)):
            return handedOff ? (.handedOff, []) : (.ended, [])
        case (.handedOff, .expired), (.handedOff, .withdrawn):
            return (.ended, [.cancelBatch])
        case (.handedOff, .receiverEnded):
            return (.handedOff, [])
        case (.ended, _):
            return (.ended, [])
        default:
            return (p, [])
        }
    }

    private static func isBatch(_ s: String) -> Bool {
        let bytes = Array(s.utf8)
        guard bytes.count == 36 else { return false }
        for (i, b) in bytes.enumerated() {
            switch i {
            case 8, 13, 18, 23: if b != UInt8(ascii: "-") { return false }
            default: if !((b >= 48 && b <= 57) || (b >= 97 && b <= 102)) { return false } // 0-9 a-f
            }
        }
        return true
    }
}
