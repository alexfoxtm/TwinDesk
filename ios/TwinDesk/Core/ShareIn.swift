// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The share sheet's Send to Computer (ios/Share/ShareViewController.swift) hands what was shared to
// us on 127.0.0.1:47833: files land in Caches/Outbox and go to the computer as File Sharing's (now,
// or once connected); text and links go to its clipboard. Loopback only.
//   in:  {"t":"hello"}  {"t":"file","name","size"} <size bytes>  {"t":"text","text"}  {"t":"end"}
//   out: {"ok":true,"to","connected"} after hello, {"done":true,"sent"} after end
import Foundation
import Network
import UIKit

final class ShareIn: Feature {
    static let port: UInt16 = 47833
    private let q = DispatchQueue(label: "td.sharein")
    private var listener: NWListener?
    private var pendingText: [String] = [] // main: for when the session is back

    override init(_ core: Core) {
        super.init(core)
        q.async { self.listen() }
    }

    private func listen() {
        let p = NWParameters.tcp
        p.allowLocalEndpointReuse = true
        p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.port)!)
        guard let l = try? NWListener(using: p) else { return }
        l.newConnectionHandler = { [weak self] c in self?.serve(c) }
        l.stateUpdateHandler = { [weak self] st in
            if case .failed = st { l.cancel(); self?.q.asyncAfter(deadline: .now() + 3) { self?.listen() } }
        }
        l.start(queue: q)
        listener = l
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            let t = self.pendingText
            self.pendingText = []
            for s in t { self.core.clip.sendText(s) }
        }
    }

    private final class Session {
        var buf = Data()
        var scanned = 0 // bytes of the current incomplete line already checked for LF
        var file: (handle: FileHandle, url: URL, left: Int64)?
        var files: [URL] = []
        var texts: [String] = []
        var route: Link.FileRoute?
        var targets = Set<String>()
        var selected = false
        var target = ""
        var hello = false
    }

    private func serve(_ c: NWConnection) {
        let s = Session()
        // Shared from another app (Photos in front, TwinDesk behind it): iOS would suspend us part
        // way through the bytes and the share sheet waited forever. Kept running while it lasts.
        var task = UIBackgroundTaskIdentifier.invalid
        DispatchQueue.main.async {
            task = UIApplication.shared.beginBackgroundTask(withName: "TwinDesk share") { c.cancel() }
        }
        c.stateUpdateHandler = { st in
            switch st {
            case .cancelled, .failed:
                DispatchQueue.main.async {
                    if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
                }
            default: break
            }
        }
        c.start(queue: q)
        func reply(_ o: JSON) {
            guard var d = try? JSONSerialization.data(withJSONObject: o) else { return }
            d.append(10)
            c.send(content: d, completion: .contentProcessed { _ in })
        }
        func fail() {
            if let f = s.file { try? f.handle.close(); try? FileManager.default.removeItem(at: f.url) }
            // Without "end" nothing will ever send these: a cancelled or broken share leaves none behind.
            for u in s.files { try? FileManager.default.removeItem(at: u) }
            s.files = []
            c.cancel()
        }
        // What's in buf: a file's bytes, or lines.
        func take() -> Bool {
            // Slice while draining this receive. Only an incomplete line needs to
            // survive the callback, without keeping the consumed file bytes alive.
            defer { if s.buf.startIndex != 0 { s.buf = Data(s.buf) } }
            while true {
                if let f = s.file {
                    if s.buf.isEmpty { return true }
                    let n = Int(min(Int64(s.buf.count), f.left))
                    do { try f.handle.write(contentsOf: s.buf.prefix(n)) } catch { return false }
                    s.buf = s.buf.dropFirst(n)
                    let left = f.left - Int64(n)
                    if left == 0 {
                        try? f.handle.close()
                        s.files.append(f.url)
                        s.file = nil
                    } else { s.file = (f.handle, f.url, left); return true }
                    continue
                }
                guard let i = s.buf[(s.buf.startIndex + s.scanned)...].firstIndex(of: 10) else {
                    s.scanned = s.buf.count
                    return s.buf.count < 1 << 20
                }
                s.scanned = 0
                let line = s.buf[s.buf.startIndex..<i]
                s.buf = s.buf[(i + 1)...]
                guard let o = (try? JSONSerialization.jsonObject(with: line)) as? JSON else { return false }
                switch o.str("t", max: 16) {
                case "hello":
                    guard !s.hello else { return false }
                    s.hello = true
                    let st = DispatchQueue.main.sync { () -> (Bool, String, Link.FileRoute?, [Files.ShareTarget]) in
                        (self.core.connected, self.core.link.host?.name ?? Store.shared.hosts().first?.name ?? "",
                         self.core.link.fileRoute(), self.core.files.shareTargets)
                    }
                    s.route = st.2
                    s.targets = Set(st.3.map(\.id))
                    reply(["ok": true, "connected": st.0, "to": st.1,
                           "targets": st.3.map { ["id": $0.id, "name": $0.name] }])
                case "select":
                    let target = o.str("to", max: 65)
                    let allowed = DispatchQueue.main.sync {
                        s.route.map { self.core.link.fileRouteCurrent($0) } == true &&
                        (target.isEmpty || (s.targets.contains(target) && self.core.files.shareTargets.contains { $0.id == target }))
                    }
                    guard s.hello, allowed, s.files.isEmpty, s.file == nil, s.texts.isEmpty, !s.selected else { return false }
                    s.selected = true
                    s.target = target
                    reply(["selected": true])
                case "text":
                    guard s.hello else { return false }
                    let t = o.str("text", max: Proto.clipMaxBytes)
                    if !t.isEmpty { s.texts.append(t) }
                case "file":
                    guard s.hello else { return false }
                    let size = o.int64("size", -1)
                    var name = (o.str("name", max: 200) as NSString).lastPathComponent
                    if name.isEmpty || name == "." || name == ".." { name = "Shared" }
                    guard size >= 0 else { return false }
                    let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
                        .appendingPathComponent("Outbox", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
                    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    let url = dir.appendingPathComponent(name)
                    guard FileManager.default.createFile(atPath: url.path, contents: nil), let h = try? FileHandle(forWritingTo: url) else { return false }
                    if size == 0 { try? h.close(); s.files.append(url) } else { s.file = (h, url, size) }
                case "end":
                    guard s.hello else { return false }
                    let files = s.files, texts = s.texts
                    s.files = []
                    s.texts = []
                    let result = DispatchQueue.main.sync { () -> (sent: Bool, rejected: Bool) in
                        let on = self.core.connected
                        if s.selected {
                            guard let route = s.route, self.core.link.fileRouteCurrent(route),
                                  s.target.isEmpty || texts.isEmpty else { return (false, true) }
                            if !files.isEmpty, !self.core.files.send(files, to: s.target, route: route) { return (false, true) }
                            for text in texts { self.core.clip.sendText(text) }
                            return (true, false)
                        }
                        if !files.isEmpty { self.core.files.queue(files) }
                        for t in texts { if on { self.core.clip.sendText(t) } else { self.pendingText.append(t) } }
                        if !files.isEmpty || !texts.isEmpty { self.core.changed() }
                        return (on, false)
                    }
                    if result.rejected {
                        for file in files { try? FileManager.default.removeItem(at: file) }
                    }
                    reply(["done": true, "sent": result.sent, "rejected": result.rejected])
                default: return false
                }
            }
        }
        func more() {
            c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { d, _, end, err in
                if let d = d { s.buf.append(d) }
                if !take() { return fail() }
                if end || err != nil {
                    if s.file != nil { fail() } else { c.cancel() }
                    return
                }
                more()
            }
        }
        more()
    }
}
