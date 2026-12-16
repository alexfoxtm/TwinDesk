// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's side of the session, as android/…/Link.kt: a WSS client with the computer's
// certificate pinned (its SHA-256 is the identity), pairing as the initiator (numeric comparison,
// or Allow only with a QR code's nonce), hello, liveness. The session moves between the network and
// a Bluetooth pipe without ending (move: hello {resume} on a second socket, which takes over once the
// computer says welcome {resumed}), so what's under way on it (a file the computer holds back until
// the session is on Wi-Fi) carries on.
import Foundation

struct PairState: Equatable {
    var phase: String // connecting | starting | code | waiting | failed
    var address: String
    var port: UInt16
    var name: String
    var code = ""
    var error = ""
    var qr = false
}

protocol LinkEvents: AnyObject {
    func linkChanged()
    func linkWelcome(_ host: Computer, _ m: JSON)
    func linkMessage(_ t: String, _ m: JSON)
    func linkClosed(_ host: Computer, _ code: String?)
    // The computer refused this session's token: it forgot the pairing. Its owner retires
    // everything it keeps for that id, with the key files, before the store entry goes.
    func linkRefused(_ host: Computer)
}

// Main can revoke a queued or in-flight attempt. Only Link's queue advances
// the candidate list. A new online snapshot can remove candidates, never add them.
final class TailnetDial {
    let host: Computer
    let automatic: Bool
    let until: Date
    private let lock = NSLock()
    private var eligible: Set<String>
    private var remaining: ArraySlice<String>

    init(_ host: Computer, nodes: [String], automatic: Bool, until: Date) {
        self.host = host
        self.automatic = automatic
        self.until = until
        eligible = Set(nodes)
        remaining = nodes[...]
    }

    func restrict(to nodes: [String]) {
        lock.lock(); defer { lock.unlock() }
        eligible.formIntersection(nodes)
    }

    func allows(_ node: String, store: Store) -> Bool {
        guard Date() < until, let saved = store.host(host.id), saved.sameMacPair(host),
              host.tailnetNode == nil || host.tailnetNode == node,
              !automatic || (store.lastHostId == host.id && store.flag("autoConnect", true)) else { return false }
        lock.lock(); defer { lock.unlock() }
        return eligible.contains(node)
    }

    func next(store: Store) -> String? {
        while let node = remaining.popFirst() {
            if allows(node, store: store) { return node }
        }
        return nil
    }
}

final class Link: NSObject, URLSessionWebSocketDelegate {
    weak var events: LinkEvents?
    private let store = Store.shared
    let q = DispatchQueue(label: "td.link")

    // idle | connecting | connected | failed (read on main through Core's published copy)
    private(set) var state = "idle"
    private(set) var message = ""
    private(set) var pair: PairState?
    private(set) var host: Computer?
    private(set) var rttMs: Int?
    // The Connection Doctor's Check (Doctor.swift): one ping/pong on the live socket.
    let roundTripCheck = RoundTripCheck()
    // The last close of a session with a computer, for the Doctor. Kept per pair: another
    // computer or a new pairing cannot inherit it.
    private(set) var lastDoctorEvent: DoctorCloseEvent?
    private(set) var address = "" // where the socket goes now
    var connected: Bool { state == "connected" }
    // Through the USB cable (Usb.swift mirrors the computer's port on 127.0.0.1).
    var wired: Bool { address == "127.0.0.1" && !viaBle }

    private var session: URLSession!
    private var ws: URLSessionWebSocketTask?
    private var embeddedSocket: EmbeddedWebSocket?
    private var embeddedScreen: EmbeddedScreen?
    private var screenKey: String?
    private var screenTurn: EmbeddedTurn?
    private var pendingIce: [JSON]?
    private var embeddedDial: UUID?
    private var savedDial: TailnetDial?
    private var embeddedTarget: (node: String, appID: String)?
    var viaTailnet: Bool { embeddedTarget != nil }
    private var netemSerial = 0
    private var netemDial: (route: NetemRoute, started: UInt64, serial: Int)?

    func pairedNetemHost(_ h: Computer) -> Computer? {
        guard list == "hosts", h.os == "mac", NetemRoute.configured?.peer == h.id,
              let saved = store.host(h.id, list), saved.os == "mac", saved.fp == h.fp,
              saved.token == h.token else { return nil }
        return saved
    }

    // Viewer callbacks call this on the main thread. Only the current authenticated dial can report.
    func netemElapsed(_ serial: Int) -> UInt64? {
        q.sync {
            guard connected, ws != nil, let dial = netemDial, dial.serial == serial else { return nil }
            return (DispatchTime.now().uptimeNanoseconds - dial.started) / 1_000_000
        }
    }
    private(set) var sessionID: UUID? // link queue; survives a transport move, never a new welcome
    // The socket tenure a Doctor Check is admitted for: every open, handoff, close or replacement
    // is a new one, so a tap from before starts nothing.
    private var routeTenure: UInt64 = 0
    // A socket whose receive failed is terminal for the Doctor at once, before its close is
    // queued. Held weakly, so the marker is the live socket itself, not an address: an old
    // socket's late failure never blocks its replacement, and a reused allocation cannot
    // inherit it because a deallocated socket's weak reference is already nil.
    private let terminalLock = NSLock()
    private weak var terminalSocket: URLSessionWebSocketTask?
    private func markTerminal(_ t: URLSessionWebSocketTask) {
        terminalLock.lock(); terminalSocket = t; terminalLock.unlock()
    }
    private func clearTerminal() {
        terminalLock.lock(); terminalSocket = nil; terminalLock.unlock()
    }
    private func socketTerminated() -> Bool {
        terminalLock.lock(); defer { terminalLock.unlock() }
        guard let terminalSocket, let ws else { return false }
        return terminalSocket === ws
    }

    // The Doctor's route as the row draws it, published off Link's queue so a view never waits
    // on it. Admission still rechecks the route on the queue; this only decides what to show.
    private let routeViewLock = NSLock()
    private var routeView: DoctorRoute?
    private func publishRouteView() {
        let v = doctorRouteOnQueue()
        routeViewLock.lock(); routeView = v; routeViewLock.unlock()
    }
    var doctorRouteView: DoctorRoute? {
        routeViewLock.lock(); defer { routeViewLock.unlock() }
        return routeView
    }
    struct FileRoute: Equatable {
        let session: UUID
        let transport: UUID
    }
    private var fileTransport = UUID()

    private func fileRouteOnQueue() -> FileRoute? {
        guard state == "connected", let sessionID, ws != nil || embeddedSocket != nil else { return nil }
        return FileRoute(session: sessionID, transport: fileTransport)
    }

    var supportsCapture: Bool { q.sync { state == "connected" && !viaTailnet } }

    func fileRoute() -> FileRoute? { q.sync { fileRouteOnQueue() } }
    func fileRouteCurrent(_ expected: FileRoute) -> Bool { q.sync { fileRouteOnQueue() == expected } }
    // The same session, even after a move from Bluetooth to Wi-Fi (the transport changes, the
    // session does not).
    func fileRouteSessionCurrent(_ expected: FileRoute) -> Bool {
        q.sync { fileRouteOnQueue()?.session == expected.session }
    }
    // The connected computer and its file route, read together: a share's owner never comes from
    // one session and its route from another.
    func fileSession() -> (host: Computer, route: FileRoute)? {
        q.sync {
            guard let host, let route = fileRouteOnQueue() else { return nil }
            return (host, route)
        }
    }

    // The laptop battery's last decision runs on this queue only while the session is still live
    // for that route: no terminal error and no move since. It keeps a post or rearm from slipping
    // in between the check and the effect during teardown.
    @discardableResult
    func laptopPowerCommit(_ route: FileRoute, _ act: @escaping () -> Void) -> Bool {
        q.sync {
            guard fileRouteOnQueue() == route, lastCode == nil else { return false }
            act()
            return true
        }
    }

    @discardableResult
    func sendFile(_ message: JSON, route: FileRoute, authorize: ((() -> Bool) -> Bool)? = nil) -> Bool {
        guard let text = encodeJSON(message) else { return false }
        return q.sync {
            guard fileRouteOnQueue() == route else { return false }
            let send = {
                if self.quietSince != nil && self.probeAt == nil { self.probeAt = Date() }
                self.write(text)
                return true
            }
            return authorize?(send) ?? send()
        }
    }

    private var mode = "" // session | pair
    private var nw = ""
    private var pairNonce = ""
    private var pinFp: String?
    private(set) var seenFp = ""
    // The saved record this connection started from (PairRecord): its welcome writes back only
    // while that is still the saved one. Nil: a first pairing, with nothing saved yet.
    private var startedPair: PairRecord?
    private var lastRx = Date()
    private var lastCode: String?
    private var pinger: DispatchSourceTimer?
    private var helloTimer: DispatchWorkItem?
    private(set) var fxToken = ""
    private(set) var viaBle = false // through a Bluetooth pipe (Ble.swift) on 127.0.0.1
    var bleRx: () -> Date = { .distantPast } // bytes through Bluetooth count as alive (a big message takes seconds)
    private var timeout: TimeInterval { viaBle ? 20 : Proto.timeout }
    private(set) var fx2Port: UInt16 = 0 // the computer's files engine (Fx2.swift), 0: none
    private var queuedBytes = 0 // sent but not yet written (file sending waits while it is high)
    // Resume (move): the session's key from welcome, and the socket being opened to take over.
    private var resumeKey = "" { didSet { resumeLock.lock(); hasKey = !resumeKey.isEmpty; resumeLock.unlock() } }
    private var hasKey = false
    private let resumeLock = NSLock()
    // The computer said how to resume this session (any thread).
    var resumable: Bool { resumeLock.lock(); defer { resumeLock.unlock() }; return hasKey }
    private var pending: (task: URLSessionWebSocketTask, address: String, ble: Bool, done: (Bool) -> Void)?
    private let qLock = NSLock()

    // Quiet links (shared/quiet.js, #143): while nothing is live here and the computer says the same
    // (`idle {on}`), the session stops pinging every second: one ping every quietPing, closed after
    // quietTimeout of silence. A message sent while quiet is followed by one ping (a probe): no answer
    // within the timeout and the socket closes (and the session comes back). Messages don't end the
    // quiet; busyHere (Core: something live here), the computer saying busy or wake() do. A computer
    // that never says idle (an older app) keeps today's pings. Not through Bluetooth. All on q.
    static let quietIdle = "idle"
    static let quietActive: TimeInterval = 15
    static let quietPing: TimeInterval = 5 * 60
    static let quietTimeout: TimeInterval = 11 * 60
    var busyHere: () -> Bool = { false }
    // Low laptop battery (LaptopPower.swift): what a numeric pong adds for this route, read here.
    var laptopWatch: (FileRoute?) -> JSON? = { _ in nil }
    // A terminal error or a transport move ends the old route's battery authority before the close.
    var laptopPowerEnded: () -> Void = {}
    var laptopPowerMoved: () -> Void = {}
    var keepPinging = false
    private var peerIdle = false
    private var saidIdle = false
    private var lastUse = Date() // the session's start: active for quietActive
    private var probeAt: Date?
    private var probed = false
    private var wokeAt = Date.distantPast
    private var quietSince: Date?
    private var quietEnd = Date.distantPast
    private var quietPingAt = Date.distantPast

    // The app came to the front, a hold started or ended: look at the session now.
    func wake() { q.async { self.wokeAt = Date(); self.sayIdle() } }
    func nudge() { q.async { self.sayIdle() } }

    @discardableResult
    private func sayIdle() -> Bool {
        guard state == "connected" else { return false }
        let mine = !keepPinging && !busyHere() && Date().timeIntervalSince(max(lastUse, wokeAt)) >= Link.quietActive
        if mine != saidIdle, !viaBle, let text = encodeJSON(msg(Link.quietIdle, ["on": mine])) {
            write(text)
            saidIdle = mine
        }
        return mine
    }

    let list: String // the store's list its hosts go in: "hosts", or "peerHosts" (Peer.swift)

    init(list: String = "hosts") {
        self.list = list
        super.init()
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.waitsForConnectivity = false
        cfg.httpMaximumConnectionsPerHost = 6
        let dq = OperationQueue()
        dq.underlyingQueue = q
        dq.maxConcurrentOperationCount = 1
        session = URLSession(configuration: cfg, delegate: self, delegateQueue: dq)
    }

    // ---- what the app asks for ----

    // force: even when already on this computer (moving onto the cable, or off it).
    func connect(_ h: Computer, force: Bool = false, ble: Bool = false, automatic: Bool = false) {
        q.async {
            if automatic && self.viaTailnet { return }
            let saved = self.pairedNetemHost(h)
            let route = saved == nil ? nil : NetemRoute.configured
            // Recheck after queueing so stale work can't dial an ordinary endpoint for the test pair.
            if self.list == "hosts", h.os == "mac", NetemRoute.configured?.peer == h.id, route == nil || ble { return }
            let address = route?.address ?? h.address
            if !force, self.ws != nil, self.host?.id == h.id, self.address == address, self.viaBle == ble, self.state == "connecting" || self.state == "connected" { return }
            if self.list == "hosts", self.store.flag("lastHostTailnet", false) { self.store.lastHostId = nil }
            self.closeSocket()
            self.viaBle = ble
            self.pair = nil
            self.host = saved ?? h
            // The record the person chose, not what the store says when the dial runs: a Forget
            // queued before it must still refuse this welcome.
            self.startedPair = PairRecord(self.host)
            if let route {
                self.netemSerial += 1
                self.netemDial = (route, DispatchTime.now().uptimeNanoseconds, self.netemSerial)
            }
            self.open("session", address, route == nil ? h.port : NetemRoute.controlPort, h.fp)
            self.setState("connecting", "")
        }
    }

    func connectTailnet(_ dial: TailnetDial) {
        q.async {
            let h = dial.host
            guard self.list == "hosts", NetemRoute.configured?.peer != h.id,
                  !dial.automatic || (self.state == "idle" && self.pair == nil),
                  let node = dial.next(store: self.store) else { return }
            if self.connected, self.embeddedTarget?.appID == h.id, self.embeddedTarget?.node == node { return }
            if !dial.automatic { self.store.lastHostId = nil }
            self.closeSocket()
            self.pair = nil
            self.host = h
            self.startedPair = PairRecord(h)
            self.savedDial = dial
            self.openEmbedded("session", node: node, appID: h.id, fp: h.fp)
            self.setState("connecting", "")
        }
    }

    func rejectTailnetOffer(_ error: String) {
        q.async {
            guard self.pair == nil || self.pair?.phase == "failed" else { return }
            self.pair = PairState(phase: "failed", address: "", port: Proto.port, name: "Tailscale", error: error)
            self.changed()
        }
    }

    func pairTailnet(node: String, fp: String, id: String, name: String, nonce: String) {
        q.async {
            guard self.list == "hosts", NetemRoute.configured?.peer != id,
                  self.mode != "pair" || self.pair?.phase == "failed" || self.pair == nil else { return }
            if let saved = self.store.host(id), saved.fp != fp || saved.os != "mac" {
                self.pair = PairState(phase: "failed", address: name, port: Proto.port, name: name,
                                      error: tr("The QR code does not match the paired Mac."))
                self.changed()
                return
            }
            self.store.lastHostId = nil
            self.closeSocket()
            self.state = "idle"
            self.message = ""
            self.host = nil
            self.pairNonce = nonce
            // A pairing commits its own new record at onPairOk; nothing was saved for it to undo.
            self.startedPair = nil
            self.pair = PairState(phase: "connecting", address: name, port: Proto.port, name: name, qr: true)
            self.openEmbedded("pair", node: node, appID: id, fp: fp)
            self.changed()
        }
    }

    func stopTailnet() {
        q.async {
            self.routeNetwork = false
            self.routeRequest = nil
            if self.store.flag("lastHostTailnet", false) { self.store.lastHostId = nil }
            guard self.viaTailnet else { return }
            self.pair = nil
            self.closeSocket()
            self.setState("idle", "")
        }
    }

    // matching: a refused token. Only a link still on that exact record is closed, and only that
    // record is removed; a replacement pairing keeps its socket and its last computer.
    func forget(_ id: String, matching refused: PairRecord? = nil) {
        q.async {
            // A forgotten pair cannot keep showing its old close, nor hand it to a new pairing.
            if self.lastDoctorEvent?.hostId == id { self.lastDoctorEvent = nil }
            let onIt = refused == nil || (self.host.flatMap { PairRecord($0) }) == refused
            if onIt, self.host?.id == id || self.embeddedTarget?.appID == id {
                if self.connected { self.raw(msg(Proto.T.bye)) }
                self.pair = nil
                self.closeSocket()
                self.setState("idle", "")
            }
            if let refused {
                _ = self.store.forgetHost(refused, self.list)
            } else {
                self.store.forgetHost(id, self.list)
                if self.store.lastHostId == id { self.store.lastHostId = nil }
            }
            self.changed()
        }
    }

    // The session onto another path (the network, or a Bluetooth pipe on 127.0.0.1) without ending it.
    // done(false): it stays where it was (the path didn't open in time, or nothing to resume).
    func move(to address: String, port: UInt16, ble: Bool, _ done: @escaping (Bool) -> Void) {
        q.async {
            guard !self.viaTailnet, self.netemDial == nil, self.state == "connected", self.mode == "session", !self.resumeKey.isEmpty, self.host != nil else {
                return DispatchQueue.main.async { done(false) }
            }
            // The route is about to be replaced (even to the same computer): retire a waiting Check.
            self.retireRoundTripCheck()
            // The current socket stays live until promotion. If the move fails or is
            // abandoned there may never be another welcome or first RTT to refresh Core.
            self.changed()
            self.dropPending(false)
            let a = address.contains(":") ? "[\(address)]" : address
            guard !address.isEmpty, port > 0, let url = URL(string: "wss://\(a):\(port)") else { return DispatchQueue.main.async { done(false) } }
            let t = self.session.webSocketTask(with: url)
            t.maximumMessageSize = Proto.maxPayload
            self.pending = (t, address, ble, done)
            t.resume()
            self.receivePending(t)
            self.q.asyncAfter(deadline: .now() + (ble ? 20 : 8)) {
                if self.pending?.task === t { NSLog("TwinDesk: the move to %@ didn’t answer in time", address); self.dropPending(false) }
            }
        }
    }

    private func dropPending(_ ok: Bool) {
        guard let p = pending else { return }
        pending = nil
        if !ok { p.task.cancel(with: .goingAway, reason: nil) }
        DispatchQueue.main.async { p.done(ok) }
    }

    private func receivePending(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] r in
            guard let self = self else { return }
            self.q.async {
                guard let p = self.pending, p.task === t else { return }
                guard case .success(let m) = r else { return self.dropPending(false) }
                var text: String?
                if case .string(let s) = m { text = s } else if case .data(let d) = m { text = String(data: d, encoding: .utf8) }
                guard let o = text.flatMap(decodeJSON) else { return self.receivePending(t) }
                if o.str("t") == Proto.T.welcome, (o["resumed"] as? Bool) == true {
                    if (o["macId"] != nil && o["macId"] as? String != self.host?.id) ||
                        (o["os"] != nil && o["os"] as? String != "mac") { self.macWelcomed = false }
                    return self.promote(t)
                }
                if o.str("t") == Proto.T.error { return self.dropPending(false) }
                self.receivePending(t)
            }
        }
    }

    // welcome {resumed}: the computer sends on the new socket from now on; so do we. The old one closes.
    private func promote(_ t: URLSessionWebSocketTask) {
        guard let p = pending, p.task === t, state == "connected" else { return dropPending(false) }
        let old = ws
        // A handoff, even to the same computer, is a new socket tenure: no Check from the old one,
        // and no passive reading under the new transport until this route samples its own.
        retireRoundTripCheck()
        clearTerminal()
        rttMs = nil
        fileTransport = UUID()
        // The old transport's watch, pending work and card are retired; the fired bit stays.
        laptopPowerMoved()
        ws = t
        address = p.address
        viaBle = p.ble
        requestMacNode()
        lastRx = Date()
        quietSince = nil
        saidIdle = false
        receive(t)
        old?.cancel(with: .normalClosure, reason: nil)
        NSLog("TwinDesk: the session moved to %@", p.ble ? "Bluetooth" : p.address)
        dropPending(true)
        var fileTargets: JSON = ["t": "files.targets", "targets": []]
        fileTargets["_filesRoute"] = fileRouteOnQueue()
        events?.linkMessage("files.targets", fileTargets)
        var roster: JSON = ["t": "mesh.view", "devices": [], "_meshReset": true]
        roster["_filesRoute"] = fileRouteOnQueue()
        events?.linkMessage("mesh.view", roster)
        var dropRoute: JSON = ["t": "drop.route"]
        dropRoute["_filesRoute"] = fileRouteOnQueue()
        events?.linkMessage("drop.route", dropRoute)
        sayIdle()
        changed()
    }

    func disconnect(clearSelection: Bool = false) {
        q.async {
            if clearSelection { self.store.lastHostId = nil }
            // The deliberate close is recorded here, at its origin; the cancelled socket's later
            // callback owns nothing.
            if self.state == "connected", let h = self.host {
                self.lastDoctorEvent = DoctorCloseEvent(hostId: h.id, fingerprint: h.fp,
                                                        reason: .local, at: Date())
            }
            if self.state == "connected" { self.raw(msg(Proto.T.bye)) }
            self.pair = nil
            self.closeSocket()
            self.setState("idle", "")
        }
    }

    // nonce: from the computer's QR code: no code to compare, only Allow there.
    // ble: through a Bluetooth pipe on 127.0.0.1 (the longer timeout).
    func startPairing(address: String, port: UInt16, name: String, nonce: String = "", ble: Bool = false) {
        q.async {
            self.closeSocket()
            self.viaBle = ble
            self.host = nil
            // A pairing commits its own new record at onPairOk; nothing was saved for it to undo.
            self.startedPair = nil
            self.pairNonce = nonce
            self.pair = PairState(phase: "connecting", address: address, port: port, name: name, qr: !nonce.isEmpty)
            self.open("pair", address, port, nil)
            self.changed()
        }
    }

    func confirmCode() {
        q.async {
            guard var p = self.pair, p.phase == "code", self.mode == "pair" else { return }
            self.raw(msg(Proto.T.pairConfirm))
            p.phase = "waiting"
            self.pair = p
            self.changed()
        }
    }

    func cancelPairing() {
        q.async {
            guard let p = self.pair else { return }
            if self.mode == "pair" && p.phase != "failed" { self.raw(msg(Proto.T.pairCancel)) }
            self.pair = nil
            if self.mode == "pair" { self.closeSocket() }
            self.changed()
        }
    }

    @discardableResult
    func send(_ m: JSON, session expected: UUID? = nil) -> Bool {
        guard state == "connected", let session = expected ?? sessionID, let text = encodeJSON(m),
              !viaTailnet || (!Self.directLane(m.str("t")) && !m.str("t").hasPrefix("in.")) else { return false }
        q.async {
            guard self.sessionID == session else { return }
            if self.quietSince != nil && self.probeAt == nil { self.probeAt = Date() }
            self.write(text)
        }
        return true
    }

    // Bytes waiting to go (file.chunk waits while it's over a megabyte).
    func queued() -> Int { qLock.lock(); defer { qLock.unlock() }; return queuedBytes }

    // ---- socket ----

    private func open(_ m: String, _ address: String, _ port: UInt16, _ fp: String?) {
        mode = m
        nw = ""
        seenFp = ""
        lastCode = nil
        clearTerminal()
        pinFp = fp
        self.address = address
        let h = address.contains(":") ? "[\(address)]" : address
        // No address (a computer never seen on a network): nothing to open; URLSession throws on a URL
        // without a host.
        guard !address.isEmpty, port > 0, let url = URL(string: "wss://\(h):\(port)"), url.host?.isEmpty == false else {
            ws = nil
            return q.async { self.onClose(tr("Invalid computer address")) }
        }
        let t = session.webSocketTask(with: url)
        t.maximumMessageSize = Proto.maxPayload
        ws = t
        t.resume()
        receive(t)
    }

    private func openEmbedded(_ mode: String, node: String, appID: String, fp: String) {
        self.mode = mode
        nw = ""
        seenFp = ""
        lastCode = nil
        clearTerminal()
        pinFp = fp
        address = ""
        viaBle = false
        embeddedTarget = (node, appID)
        let dial = UUID()
        embeddedDial = dial
        EmbeddedNetwork.dial(node, on: q) { [weak self] bridge in
            guard let self, self.embeddedDial == dial else { return }
            if let attempt = self.savedDial, !attempt.allows(node, store: self.store) { return self.onClose(nil) }
            guard let bridge else { return self.onClose(tr("The paired Mac is unavailable over Tailscale.")) }
            let socket = EmbeddedWebSocket(bridge: bridge, fingerprint: fp, queue: self.q)
            self.embeddedSocket = socket
            socket.start(on: self.q, ready: { [weak self, weak socket] in
                guard let self, let socket, self.embeddedSocket === socket else { return }
                // EmbeddedWebSocket reaches ready only after the saved TLS pin matched.
                if let attempt = self.savedDial, !attempt.allows(node, store: self.store) { return self.onClose(nil) }
                self.seenFp = fp
                self.opened()
            }, text: { [weak self, weak socket] text in
                guard let self, let socket, self.embeddedSocket === socket else { return }
                // Already on Link's queue. onText's default wall clock is sampled at this call.
                self.onText(text, arrivedAt: DispatchTime.now().uptimeNanoseconds)
            }, failed: { [weak self, weak socket] failure in
                guard let self, let socket, self.embeddedSocket === socket else { return }
                self.onClose(failure)
            })
        }
        let timeout = min(15, max(0, savedDial?.until.timeIntervalSinceNow ?? 15))
        q.asyncAfter(deadline: .now() + timeout) { [weak self] in
            guard let self, self.embeddedDial == dial else { return }
            self.onClose(tr("No answer over Tailscale."))
        }
    }

    private func clearEmbeddedSocket() {
        retireScreenTurn()
        embeddedScreen = nil
        screenKey = nil
        embeddedDial = nil
        embeddedTarget = nil
        embeddedSocket?.close()
        embeddedSocket = nil
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] r in
            // Monotonic arrival at the callback, before any queue work: queue time between
            // receipt and decoding must not count toward the Doctor's round trip
            // (docs/protocol.md).
            let arrivedAt = DispatchTime.now().uptimeNanoseconds
            let receivedAtMs = Int64(Date().timeIntervalSince1970 * 1000)
            guard let self = self else { return }
            // URLSession delivers this on Link's own queue (delegateQueue.underlyingQueue). The
            // message is processed here, in receive order, so a Check tap queued behind it can
            // never be admitted before its onText retires the route. The failure is terminal at
            // receipt: a tap already waiting behind this callback is refused even before the
            // close reaches the queue.
            if case .failure = r { self.markTerminal(t); self.publishRouteView() }
            guard t === self.ws else { return }
            switch r {
            case .success(let m):
                if case .string(let s) = m { self.onText(s, arrivedAt: arrivedAt, receivedAtMs: receivedAtMs) }
                else if case .data(let d) = m, let s = String(data: d, encoding: .utf8) { self.onText(s, arrivedAt: arrivedAt, receivedAtMs: receivedAtMs) }
                self.receive(t)
            case .failure(let e):
                self.onClose((e as NSError).domain == NSURLErrorDomain && (e as NSError).code == NSURLErrorServerCertificateUntrusted ? "identity" : e.localizedDescription)
            }
        }
    }

    // `check`: the Doctor Check this write carries, so a refused write fails that Check only. A
    // completion after the Check's route or token changed matches nothing (RoundTripCheck).
    private func write(_ text: String, check: (route: DoctorRoute, token: String)? = nil) {
        guard ws != nil || embeddedSocket != nil else { return }
        let n = text.utf8.count
        qLock.lock(); queuedBytes += n; qLock.unlock()
        let complete = { [weak self] (sent: Bool) in
            guard let self else { return }
            // Byte accounting holds for every completion, sent or refused.
            self.qLock.lock(); self.queuedBytes -= n; self.qLock.unlock()
            if !sent, let check { self.roundTripCheck.sendFailed(route: check.route, token: check.token) }
        }
        if let socket = embeddedSocket { socket.send(text) { error in complete(error == nil) } }
        else { ws?.send(.string(text)) { error in complete(error == nil) } }
    }

    private func raw(_ m: JSON) { if let s = encodeJSON(m) { write(s) } }

    // Self-signed certificates: the fingerprint is the identity (pinned once paired). The same check
    // serves the fast files' HTTPS requests (Files), which go through this session too.
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust else { return completionHandler(.performDefaultHandling, nil) }
        guard let fp = Self.leafFingerprint(trust) else { return completionHandler(.cancelAuthenticationChallenge, nil) }
        let pin = pinFp ?? host?.fp
        if mode == "pair" && pinFp == nil { seenFp = fp }
        else if let pin = pin, !pin.isEmpty, pin != fp {
            NSLog("TwinDesk: identity changed (%@ ≠ %@)", fp, pin)
            lastCode = "identity"
            return completionHandler(.cancelAuthenticationChallenge, nil)
        } else { seenFp = fp }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    static func leafFingerprint(_ trust: SecTrust) -> String? {
        var leaf: SecCertificate?
        if #available(iOS 15.0, macOS 12.0, *) {
            leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first
        }
        guard let c = leaf else { return nil }
        return Proto.sha256(SecCertificateCopyData(c) as Data).hex
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        if let p = pending, webSocketTask === p.task, let h = host {
            let hello = msg(Proto.T.hello, ["v": Proto.version, "id": store.deviceId, "name": store.deviceName, "os": Proto.os,
                                            "token": h.token, "resume": resumeKey])
            if let s = encodeJSON(hello) { webSocketTask.send(.string(s)) { _ in } }
            return
        }
        guard webSocketTask === ws else { return }
        opened()
    }

    private func opened() {
        embeddedDial = nil
        lastRx = Date()
        if mode == "pair" {
            if let socket = embeddedSocket {
                q.asyncAfter(deadline: .now() + 75) { [weak self, weak socket] in
                    guard let self, let socket, self.embeddedSocket === socket, self.mode == "pair" else { return }
                    self.pairFailed(tr("Pairing timed out."))
                }
            }
            nw = Proto.randomHex(16)
            var start = msg(Proto.T.pairStart, ["v": Proto.version, "id": store.deviceId, "name": store.deviceName, "os": Proto.os,
                                                "commit": Proto.commitOf(nw)])
            if !pairNonce.isEmpty { start["wired"] = pairNonce }
            raw(start)
            pair?.phase = "starting"
            changed()
            return
        }
        hello()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        guard webSocketTask === ws else { return }
        onClose(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let p = pending, task === p.task { return dropPending(false) }
        guard task === ws else { return }
        onClose(lastCode == "identity" ? "identity" : error?.localizedDescription)
    }

    private func hello() {
        guard let h = host else { return }
        var hello = msg(Proto.T.hello, ["v": Proto.version, "id": store.deviceId, "name": store.deviceName, "os": Proto.os,
                                        "token": h.token, "fx": 1, "fx2": 1])
        if viaTailnet {
            hello["es"] = 1
            hello["esi"] = 1
            hello.removeValue(forKey: "fx")
            hello.removeValue(forKey: "fx2")
        }
        if netemDial != nil { hello["netem"] = 1 }
        raw(hello)
        helloTimer?.cancel()
        let w = DispatchWorkItem { [weak self] in
            guard let self = self, self.state != "connected" else { return }
            self.message = tr("No answer")
            if self.viaTailnet { return self.onClose(nil) }
            self.ws?.cancel(with: .goingAway, reason: nil)
        }
        helloTimer = w
        q.asyncAfter(deadline: .now() + self.timeout, execute: w)
    }

    // arrivedAt: the monotonic instant the socket handed this message over, captured in the receive
    // callback (or the embedded text callback) before any hop onto Link's queue.
    // Battery readings use wall time at receipt. Only the embedded callback already has text
    // and calls directly, so it can take the default before decoding or echoing a ping.
    private func onText(_ text: String, arrivedAt: UInt64,
                        receivedAtMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) {
        guard let m = decodeJSON(text) else { return }
        let t = m.str("t")
        lastRx = Date()
        switch t {
        case Proto.T.pairNonce: return onNonce(m)
        case Proto.T.pairOk: return onPairOk(m)
        case Proto.T.pairCancel: return pairFailed(tr("Pairing was cancelled on the computer."))
        case Proto.T.welcome: return onWelcome(m)
        case "embedded.route": return onMacNode(m)
        case Proto.T.error: return onError(m)
        case Proto.T.ping:
            if state == "connected" {
                // Immediate echo, as before. A numeric heartbeat may carry the Mac's laptop battery
                // fields (LaptopPower.swift); an opaque Doctor probe is echoed untouched.
                var pong = msg(Proto.T.pong, ["ts": m["ts"] ?? NSNull()])
                let numeric = (m["ts"] as? NSNumber).map { CFGetTypeID($0) != CFBooleanGetTypeID() } ?? false
                // After a terminal error the route is no longer the session's, even before main
                // has retired the watch: the echo carries no watch then. The echo itself is never
                // delayed.
                if numeric, lastCode == nil, let watch = laptopWatch(fileRouteOnQueue()) { pong["laptopWatch"] = watch }
                raw(pong)
                // A strict numeric advertisement (version 1) is dispatched even before the first
                // reading: LaptopPower learns support from it and can offer consent. A reading is
                // validated inside it against the local socket receipt time.
                if numeric, lastCode == nil, LaptopPowerRules.whole(m["laptopPowerV"], 1...1) == 1 {
                    var note = m
                    note["_filesRoute"] = fileRouteOnQueue()
                    note["_receivedAtMs"] = receivedAtMs
                    events?.linkMessage("laptop.power", note)
                }
            }
            return
        case Proto.T.pong:
            // A Check's echo is an opaque string on its own route. The heartbeat's number stays
            // the passive sample's alone.
            if roundTripCheck.pong(m["ts"], route: doctorRouteOnQueue(), arrivedAt: arrivedAt) { return }
            if let ts = m["ts"] as? NSNumber {
                // Publish the first sample of a route (a promotion cleared the old one); later
                // heartbeats update the value without redrawing on every second.
                let fresh = rttMs == nil
                rttMs = max(0, Int(Date().timeIntervalSince1970 * 1000) - ts.intValue)
                if fresh { changed() }
            }
            return
        case Link.quietIdle:
            if state == "connected" { peerIdle = (m["on"] as? Bool) == true }
            return
        default: break
        }
        if t == "embedded.media" || (viaTailnet && Self.directLane(t)) {
            if connected, viaTailnet, let screen = embeddedScreen { receiveScreen(m, screen) }
            return
        }
        if state == "connected" {
            if t == "rtc.offer" {
                var offer = m
                offer.removeValue(forKey: "_embeddedOffer")
                offer["_netemDial"] = netemDial?.serial
                offer["_netemTurn"] = netemDial?.route.turnURL
                events?.linkMessage(t, offer)
            } else if t == "files.targets" || t.hasPrefix("file.") || t == Proto.T.filesDone || t == Proto.T.fclipGone || t.hasPrefix("drop.") || t == "media.list" || t == "media.saveAs" || t == "mesh.view" || t == Capture.T || t == Proto.T.taskAlert {
                var fileMessage = m
                fileMessage["_filesRoute"] = fileRouteOnQueue()
                events?.linkMessage(t, fileMessage)
            } else {
                events?.linkMessage(t, m)
            }
        }
    }

    // The general send path still refuses all direct lanes. Only the current viewer can
    // accept a screen or return signaling for the offer that reached its own WebView.
    func sendScreen(_ m: JSON, session: UUID, viewer: UUID, offer: String? = nil) {
        q.async {
            guard self.connected, self.sessionID == session, self.embeddedSocket != nil,
                  let screen = self.embeddedScreen, self.screenKey != nil else { return }
            if m.str("t") == "screen.policy", m.bool("accept") {
                if screen.viewer != viewer { self.retireScreenTurn() }
                screen.viewer = viewer
                self.raw(m)
                return
            }
            guard screen.viewer == viewer else { return }
            if let offer {
                guard let command = screen.control(m, viewer: viewer, offer: offer) else { return }
                self.raw(command)
                return
            }
            switch m.str("t") {
            case "screen.policy":
                self.retireScreenTurn()
                screen.viewer = nil
                self.raw(msg("screen.policy", ["accept": false]))
            case "screen.ctl":
                guard m["displayId"] == nil, m["inputEpoch"] == nil else { return }
                if m["share"] as? Bool == false { self.retireScreenTurn() }
                self.raw(m)
            case "rtc.ice", "rtc.answer":
                if let reply = screen.reply(m, viewer: viewer) { self.raw(reply) }
            default: break
            }
        }
    }

    private func retireScreenTurn() {
        screenTurn?.close()
        screenTurn = nil
        embeddedScreen?.retire()
        pendingIce = nil
    }

    private func receiveScreen(_ m: JSON, _ screen: EmbeddedScreen) {
        let type = m.str("t")
        switch type {
        case "embedded.media":
            guard screenKey == nil, let key = m["key"] as? String, key.utf8.count == 64,
                  Proto.isHex(key, min: 64, max: 64) else { return }
            screenKey = key
            events?.linkMessage(type, [:])
        case "screen.state":
            if m["on"] as? Bool == false { retireScreenTurn() }
            events?.linkMessage(type, m)
        case "stream.stop":
            retireScreenTurn()
            events?.linkMessage(type, m)
        case "stream.input", "screen.pick.result", "screen.desktops", "screen.space.result", "screen.textFocus":
            if let message = screen.receiveControl(m) { events?.linkMessage(type, message) }
        case "stream.info":
            if screen.viewer != nil { events?.linkMessage(type, m) }
        case "rtc.ice":
            if let count = pendingIce?.count {
                if count < 32, let bytes = encodeJSON(m), bytes.utf8.count <= 4096 { pendingIce?.append(m) }
            } else if let ice = screen.candidate(m) { events?.linkMessage(type, ice) }
        case "rtc.offer":
            guard let viewer = screen.viewer, let key = screenKey, let owner = embeddedSocket,
                  let target = embeddedTarget, let h = host, h.tailnetNode == target.node,
                  h.id == target.appID, h.fp == seenFp, let session = sessionID else { return }
            retireScreenTurn()
            pendingIce = []
            let current = { [weak self, weak owner, weak screen] in
                guard let self, let owner, let screen else { return false }
                return self.connected && self.sessionID == session && self.embeddedSocket === owner &&
                    self.embeddedScreen === screen && screen.viewer == viewer && self.screenKey == key &&
                    self.embeddedTarget?.node == target.node && self.host?.sameMacPair(h) == true
            }
            let failed = { [weak self] in
                guard let self, current() else { return }
                self.retireScreenTurn()
                self.events?.linkMessage("stream.stop", ["_failedViewer": viewer])
            }
            do {
                screenTurn = try EmbeddedTurn(queue: q, node: target.node, fingerprint: h.fp, key: key,
                                              current: current, ready: { [weak self, weak screen] port in
                    guard let self, let screen, current() else { return }
                    guard var offer = screen.offer(m, port: port) else { return failed() }
                    offer["_viewer"] = viewer
                    self.events?.linkMessage(type, offer)
                    let queued = self.pendingIce ?? []
                    self.pendingIce = nil
                    for ice in queued { self.receiveScreen(ice, screen) }
                }, failed: failed)
            } catch { failed() }
        default: break
        }
    }

    private static func directLane(_ type: String) -> Bool {
        type.hasPrefix("rtc.") || type.hasPrefix("audio.") || type.hasPrefix("cam.") ||
            type.hasPrefix("smb.") || type.hasPrefix("screen.") ||
            type.hasPrefix("phone.mirror.") || type.hasPrefix("stream.")
    }

    private func onNonce(_ m: JSON) {
        guard var p = pair, !viaTailnet || p.phase == "starting" else { return }
        let nonce = m.str("nonce", max: 200)
        guard mode == "pair", !nw.isEmpty, Proto.isHex(nonce, min: 32, max: 128), nonce.count % 2 == 0 else {
            return pairFailed(tr("The computer sent a bad pairing message."))
        }
        raw(msg(Proto.T.pairReveal, ["nonce": nw]))
        p.phase = "code"
        p.code = Proto.sasCode(fp: seenFp, nw: nw, nm: nonce)
        if p.qr {
            raw(msg(Proto.T.pairConfirm))
            p.phase = "waiting"
        }
        pair = p
        changed()
    }

    private func onPairOk(_ m: JSON) {
        guard let p = pair, mode == "pair", p.phase == "waiting" else { return }
        // A new pairing is a new trust relationship: no earlier close is shown for it.
        lastDoctorEvent = nil
        let token = m.str("token")
        let id = m.str("macId", max: 128)
        guard !token.isEmpty, !id.isEmpty else { return pairFailed(tr("The computer sent a bad pairing message.")) }
        if let target = embeddedTarget, id != target.appID || m.str("os") != "mac" {
            return pairFailed(tr("The Mac does not match the QR code."))
        }
        let name = m.str("macName", max: 64)
        var h = Computer(id: id, name: name.isEmpty ? p.name : name, os: m.str("os").isEmpty ? "mac" : m.str("os"),
                     address: viaTailnet ? "" : p.address, port: viaTailnet ? Proto.port : p.port,
                     fp: seenFp, token: token, lastSeen: Date().timeIntervalSince1970, tailnetNode: embeddedTarget?.node)
        if !viaTailnet {
            // The record it just wrote, not a second read that could see another pairing.
            if let saved = store.putHost(findable(h), list, newPairing: true), saved.fp == h.fp, saved.token == h.token {
                h.tailnetNode = saved.tailnetNode
            }
            // A welcome may commit only while this is still what is saved.
            startedPair = PairRecord(h)
        } else {
            if list == "hosts" {
                store.setString(TaskAlerts.preferenceKey(id), "")
                store.setString(LaptopPower.preferenceKey(id), "")
                store.setString(LaptopPower.firedKey(id), "")
            }
            // Nothing was written yet: the welcome commits over the record it replaces.
            startedPair = PairRecord(store.host(id, list))
        }
        pair = nil
        mode = "session"
        host = h
        pinFp = h.fp
        setState("connecting", "")
        hello()
    }

    // What's saved of a computer reached through the cable or a Bluetooth pipe (127.0.0.1, and the
    // pipe's own port): where it was last seen on a network instead, else 127.0.0.1 on the session's
    // port (the cable's, if it's plugged in). Saving the pipe's address made every later Connect go
    // to it, off the cable too, until the computer was forgotten and paired again.
    private func findable(_ h: Computer) -> Computer {
        guard h.address == "127.0.0.1" else { return h }
        var w = h
        if let old = store.host(h.id, list), old.address != "127.0.0.1", !old.address.isEmpty {
            w.address = old.address
            w.port = old.port
        } else {
            w.port = Proto.port
        }
        return w
    }

    private var macWelcomed = false
    private var routeNetwork = false
    private var routeRequest: String?

    func setRouteNetwork(_ running: Bool) {
        q.async {
            guard self.routeNetwork != running else { return }
            self.routeNetwork = running
            self.requestMacNode()
        }
    }

    // Receive checks the exact WebSocket on this queue. Renew the request even on a resumed transport.
    private func requestMacNode() {
        routeRequest = nil
        guard routeNetwork, macWelcomed, connected, sessionID != nil, ws != nil, !viaTailnet, lastCode == nil else { return }
        let octets = address.split(separator: ".", omittingEmptySubsequences: false).compactMap { UInt8($0) }
        guard octets.count == 4, address == octets.map(String.init).joined(separator: "."),
              wired || viaBle || octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1])) ||
                octets.starts(with: [192, 168]) || octets.starts(with: [169, 254]) else { return }
        let request = Proto.randomHex(16)
        routeRequest = request
        raw(msg("embedded.route.want", ["request": request]))
    }

    private func onMacNode(_ m: JSON) {
        guard routeNetwork, macWelcomed, connected, sessionID != nil, ws != nil, !viaTailnet, lastCode == nil,
              let routeRequest, m["request"] as? String == routeRequest, var h = host,
              m["macId"] as? String == h.id, let node = m["node"] as? String, node != h.tailnetNode,
              node.range(of: #"^[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil,
              store.refreshMacNode(h, node: node) else { return }
        h.tailnetNode = node
        host = h
        changed()
    }

    private func onWelcome(_ m: JSON) {
        guard mode == "session", state != "connected", var h = host else { return }
        helloTimer?.cancel()
        if viaTailnet, m.str("macId") != h.id || m.str("os") != "mac" { return onClose("identity") }
        if netemDial != nil, m.str("macId") != h.id {
            lastCode = "identity"
            ws?.cancel(with: .policyViolation, reason: nil)
            return
        }
        let name = m.str("macName", max: 64)
        if !name.isEmpty { h.name = name }
        h.lastSeen = Date().timeIntervalSince1970
        if viaTailnet {
            h.address = ""
        } else if netemDial == nil && address != "127.0.0.1" {
            h.address = address
        }
        if let dial = savedDial {
            guard let node = embeddedTarget?.node, dial.allows(node, store: store),
                  store.welcomeTailnet(h, node: node) else { return onClose(nil) }
            h.tailnetNode = node
            savedDial = nil
        } else if !viaTailnet, list == "hosts", h.os == "mac" {
            guard store.welcomeLocalMac(findable(h)) else { return refuseWelcome() }
        } else {
            // QR pairing has a new, explicitly approved token and no prior saved dial. The commit
            // still needs the record the connection started from: a Forget or a new pairing that
            // landed while this welcome was on the way must not be written back.
            guard store.commitWelcome(viaTailnet ? h : findable(h), list, from: startedPair) else { return refuseWelcome() }
        }
        host = h
        if list == "hosts" {
            store.setFlag("lastHostTailnet", viaTailnet)
            store.lastHostId = h.id
        }
        rttMs = nil
        resumeKey = viaTailnet ? "" : m.str("resume", max: 64)
        let fx = viaTailnet ? "" : m.str("fx", max: 64)
        fxToken = Proto.isHex(fx, min: 32, max: 32) ? fx : ""
        let p2 = m.obj("fx2")?["port"] as? NSNumber
        fx2Port = p2.map { $0.intValue > 0 && $0.intValue < 65536 ? UInt16($0.intValue) : 0 } ?? 0
        let t = DispatchSource.makeTimerSource(queue: q)
        t.schedule(deadline: .now() + Proto.pingInterval, repeating: Proto.pingInterval)
        peerIdle = false
        saidIdle = false
        quietSince = nil
        quietEnd = .distantPast
        probeAt = nil
        probed = false
        lastUse = Date()
        t.setEventHandler { [weak self] in
            guard let self, self.ws != nil || self.embeddedSocket != nil else { return }
            let now = Date()
            let mine = self.sayIdle()
            // Quiet (both ends idle, on the network): a ping every few minutes, a long silence limit.
            if mine && self.peerIdle && !self.viaBle {
                if self.quietSince == nil { self.quietSince = now; NSLog("TwinDesk: link quiet") }
                if let p = self.probeAt { // something went out while quiet: is anyone there?
                    if self.lastRx >= p { self.probeAt = nil; self.probed = false }
                    else if !self.probed {
                        self.probed = true
                        self.quietPingAt = now
                        self.raw(msg(Proto.T.ping, ["ts": Int(now.timeIntervalSince1970 * 1000)]))
                        return
                    } else if now.timeIntervalSince(p) > Proto.timeout {
                        NSLog("TwinDesk: no answer on a quiet link, closing")
                        self.message = tr("Stopped answering")
                        self.ws?.cancel(with: .goingAway, reason: nil)
                        self.onClose(nil)
                        return
                    } else { return }
                }
                if now.timeIntervalSince(self.lastRx) > Link.quietTimeout {
                    NSLog("TwinDesk: silent on a quiet link, closing")
                    self.message = tr("Stopped answering")
                    self.ws?.cancel(with: .goingAway, reason: nil)
                    self.onClose(nil)
                } else if now.timeIntervalSince(max(self.quietPingAt, self.quietSince!)) >= Link.quietPing {
                    self.quietPingAt = now
                    self.raw(msg(Proto.T.ping, ["ts": Int(now.timeIntervalSince1970 * 1000)]))
                }
                return
            }
            if self.quietSince != nil { self.quietSince = nil; self.quietEnd = now; self.probeAt = nil; self.probed = false; NSLog("TwinDesk: link active") }
            let quiet = now.timeIntervalSince(max(self.viaBle ? max(self.lastRx, self.bleRx()) : self.lastRx, self.quietEnd))
            if quiet > self.timeout {
                NSLog("TwinDesk: socket silent for %.1f s, closing", quiet)
                self.message = tr("Stopped answering")
                self.ws?.cancel(with: .goingAway, reason: nil)
                self.onClose(nil)
            } else {
                self.raw(msg(Proto.T.ping, ["ts": Int(Date().timeIntervalSince1970 * 1000)]))
            }
        }
        t.resume()
        pinger = t
        sessionID = UUID()
        macWelcomed = list == "hosts" && !viaTailnet && netemDial == nil && h.os == "mac" &&
            m["macId"] as? String == h.id && m["os"] as? String == "mac" && pinFp == h.fp && seenFp == h.fp
        setState("connected", "")
        requestMacNode()
        if let dial = netemDial {
            NSLog("TwinDeskNetem welcome_ms=%llu", (DispatchTime.now().uptimeNanoseconds - dial.started) / 1_000_000)
        }
        if viaTailnet, m["es"] as? Int == 1, list == "hosts", embeddedSocket != nil,
           embeddedTarget?.appID == h.id, h.tailnetNode == embeddedTarget?.node, seenFp == h.fp {
            embeddedScreen = EmbeddedScreen(interactive: EmbeddedScreen.supportsInput(m))
        }
        events?.linkWelcome(h, m)
    }

    // The welcome cannot be committed (the pairing it started from is gone or replaced): write
    // nothing back and close, as a deliberate local end so nothing resumes it.
    private func refuseWelcome() {
        lastCode = "local"
        ws?.cancel(with: .goingAway, reason: nil)
        onClose(nil)
    }

    private func onError(_ m: JSON) {
        let code = m.str("code")
        lastCode = code
        // A terminal indication on the current socket: a tap already shown for it starts nothing,
        // even before the close arrives. A replacement socket has its own tenure and Check.
        if mode == "session" { retireRoundTripCheck() }
        if mode == "pair" {
            let known = [Proto.E.pairRefused: tr("Pairing was refused."), Proto.E.pairTimeout: tr("Pairing timed out."),
                         Proto.E.busy: tr("That computer is busy pairing with another device."),
                         Proto.E.versionMismatch: tr("That computer runs a different TwinDesk version. Update both.")]
            return pairFailed(known[code] ?? tr("Pairing failed ({code}).", ["code": code]))
        }
        let name = host?.name ?? tr("The computer")
        switch code {
        case Proto.E.badToken:
            if viaTailnet {
                message = tr("Scan the Tailscale pairing QR code from Connection on the Mac.")
                // Retain the rejected node so discovery cannot silently replace it. Repair uses QR.
            } else {
                message = tr("{name} forgot this {device}. Pair again.", ["name": name, "device": Device.word])
                if let h = host { events?.linkRefused(h) }
            }
        case Proto.E.busy: message = m.str("message").isEmpty ? tr("Busy with another device") : m.str("message")
        case Proto.E.replaced: message = m.str("message").isEmpty ? tr("Another device connected") : m.str("message")
        case Proto.E.released: message = tr("Disconnected from {name}", ["name": name])
        case Proto.E.asleep: message = tr("{name} is asleep", ["name": name])
        default: message = tr("Closed ({code})", ["code": code])
        }
        // The session is over, but the socket may stay open briefly: retire the laptop battery's
        // authority now so a held callback cannot post or rearm for it.
        laptopPowerEnded()
        if viaTailnet, [Proto.E.badToken, Proto.E.busy, Proto.E.replaced, Proto.E.released, Proto.E.asleep].contains(code) {
            onClose(nil)
        } else {
            // Withdraw Check now even if the terminal socket takes time to close.
            changed()
        }
    }

    private func pairFailed(_ error: String) {
        guard var p = pair else { return }
        p.phase = "failed"
        p.error = error
        p.code = ""
        pair = p
        closeSocket()
        changed()
    }

    private func onClose(_ failure: String?) {
        guard ws != nil || viaTailnet || state == "connected" || state == "connecting" || pair != nil else { return }
        let wasTailnet = viaTailnet
        // opened() clears embeddedDial before hello. Never try another node
        // after sending credentials, receiving a refusal, or starting QR pairing.
        if embeddedDial != nil, let dial = savedDial, lastCode == nil,
           let node = dial.next(store: store) {
            clearEmbeddedSocket()
            return openEmbedded("session", node: node, appID: dial.host.id, fp: dial.host.fp)
        }
        let discoveryMiss = embeddedDial != nil && savedDial != nil && savedDial?.host.tailnetNode == nil
        savedDial = nil
        clearEmbeddedSocket()
        let failure = discoveryMiss ? tr("The paired Mac is unavailable over Tailscale.") : failure
        // A closed or replaced socket owns no Check, whatever the reason.
        retireRoundTripCheck()
        if failure == "identity" { lastCode = "identity" }
        pinger?.cancel(); pinger = nil
        helloTimer?.cancel()
        ws = nil
        netemDial = nil
        sessionID = nil
        macWelcomed = false
        routeRequest = nil
        fileTransport = UUID()
        fxToken = ""
        fx2Port = 0
        resumeKey = ""
        dropPending(false)
        if mode == "pair" {
            if let p = pair, p.phase != "failed" {
                if failure == "identity" { return pairFailed(tr("The Mac’s certificate does not match the QR code.")) }
                pairFailed(p.phase == "connecting" ? tr("Couldn’t connect to {address}{reason}.", ["address": p.address, "reason": failure.map { " (\($0))" } ?? ""]) : tr("The connection closed."))
            }
            return
        }
        let was = state
        if let h = host, mode == "session", was == "connected" || was == "connecting" {
            lastDoctorEvent = DoctorCloseEvent(hostId: h.id, fingerprint: h.fp,
                                               reason: DoctorCloseReason.from(code: lastCode, identity: failure == "identity"),
                                               at: Date())
        }
        if failure == "identity" {
            setState("failed", tr("{name} looks different now. Forget it and pair again.", ["name": host?.name ?? tr("The computer")]))
        } else {
            if message.isEmpty, let f = failure { message = f }
            setState(was == "connected" || was == "connecting" ? "idle" : was, message)
        }
        if let h = host, was == "connected" || was == "connecting" {
            if list == "hosts", store.lastHostId == h.id,
               (wasTailnet && lastCode != nil) || lastCode == Proto.E.released || lastCode == Proto.E.replaced {
                store.lastHostId = nil
            }
            if wasTailnet {
                events?.linkClosed(h, lastCode == nil && was == "connected" ? "tailnet-dropped" : "tailnet-ended")
            } else { events?.linkClosed(h, lastCode) }
        }
    }

    private func closeSocket() {
        retireRoundTripCheck()
        pinger?.cancel(); pinger = nil
        helloTimer?.cancel()
        let w = ws
        savedDial = nil
        clearEmbeddedSocket()
        ws = nil
        netemDial = nil
        sessionID = nil
        macWelcomed = false
        routeRequest = nil
        fileTransport = UUID()
        fxToken = ""
        fx2Port = 0
        resumeKey = ""
        dropPending(false)
        let wasConnected = state == "connected"
        if wasConnected { state = "idle" }
        w?.cancel(with: .normalClosure, reason: nil)
        if wasConnected, let h = host { events?.linkClosed(h, "local") }
    }

    // ---- Connection Doctor (Doctor.swift): one explicit Check on the live socket ----

    // The authenticated socket a tap is for, or nil. Read on Link's queue.
    private func doctorRouteOnQueue() -> DoctorRoute? {
        // A terminal error on this socket retires its Check at receipt; no new one is admitted on it.
        guard connected, lastCode == nil, !socketTerminated(), let sessionID,
              ws != nil || embeddedSocket != nil else { return nil }
        return DoctorRoute(session: sessionID, tenure: routeTenure)
    }

    // One ping with an opaque ts on the exact authenticated socket, timed by its pong. No new
    // message type, no throughput, and the heartbeat's own timing is untouched. `route` is the one
    // the button was shown for: a socket that left and came back is not the same route. The tap is
    // enqueued, never waited on: Link's queue may be busy, and the route is rechecked there.
    func checkRoundTrip(_ route: DoctorRoute?) {
        let dismissalCount = roundTripCheck.dismissalCount
        q.async {
            guard let route, self.doctorRouteOnQueue() == route else { return }
            let now = DispatchTime.now().uptimeNanoseconds
            let token = Proto.randomHex(16)
            guard self.roundTripCheck.start(route: route, token: token, now: now, dismissalCount: dismissalCount) else { return }
            // Something is going out on a quiet link: it is the documented probe.
            if self.quietSince != nil && self.probeAt == nil { self.probeAt = Date() }
            guard self.ws != nil || self.embeddedSocket != nil, let text = encodeJSON(msg(Proto.T.ping, ["ts": token])) else {
                self.roundTripCheck.sendFailed(route: route, token: token)
                return
            }
            // The write's own completion reports a refusal for this route and token only.
            self.write(text, check: (route: route, token: token))
            self.scheduleRoundTripDeadline(route: route, token: token, startedAt: now)
        }
    }

    // The bounded wait runs on the main queue, not Link's serial queue: a busy Link must not
    // extend it, and "Checking…" must end at the deadline even when Link is held. RoundTripCheck
    // locks its own state, and expire owns the Check only on the same route and token.
    private func scheduleRoundTripDeadline(route: DoctorRoute, token: String, startedAt: UInt64) {
        let limit = Double(roundTripCheckLimitMs) / 1000
        let elapsed = Double(DispatchTime.now().uptimeNanoseconds - startedAt) / 1_000_000_000
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, limit - elapsed)) { [weak self] in
            guard let self else { return }
            // The deadline carries its own instant: an echo that arrived before it but is
            // correlated after it is still the measurement (RoundTripCheck.pong).
            let firedAt = DispatchTime.now().uptimeNanoseconds
            self.roundTripCheck.expire(route: route, token: token, now: firedAt)
        }
    }

    // Leaving the Doctor drops queued taps and a waiting Check. A finished result stays until the route does.
    // Cancelled here, on the caller's thread, before any deadline queued on main can run: the
    // deadline then owns nothing, so a dismissal never loses to the timeout.
    func dismissRoundTripCheck() { roundTripCheck.cancel() }

    // A new or gone socket, a handoff, a disconnect: its Check belongs to the old route.
    private func retireRoundTripCheck() {
        routeTenure &+= 1
        roundTripCheck.clear()
    }

    private func setState(_ s: String, _ m: String) {
        state = s
        message = m
        changed()
    }

    private func changed() {
        publishRouteView()
        events?.linkChanged()
    }

    // ---- fast files (fx): the file's bytes as one HTTPS stream on the session's port ----

    // A request for /twindesk/fx/<id>, or nil when fast files can't be used (no token, Bluetooth). On
    // the network, the cable, a Wi-Fi Direct group or a hotspot (this phone's or the computer's) alike,
    // as the computers' fastfile.js usable(); anything wrong before a byte: file.chunk (Files.swift).
    func fxRequest(_ id: String, method: String) -> URLRequest? {
        guard state == "connected", !viaTailnet, !viaBle, !fxToken.isEmpty, let h = host else { return nil }
        let a = address.contains(":") ? "[\(address)]" : address
        let enc = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        guard let url = URL(string: "https://\(a):\(h.port)\(Proto.fxPath)\(enc)") else { return nil }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.setValue(fxToken, forHTTPHeaderField: Proto.fxHeader)
        r.timeoutInterval = 30
        return r
    }

    // Where fast files v2 go (Fx2.swift), or nil when they can't (no engine there, Bluetooth). Anything
    // wrong before a byte: the fx way, then file.chunk (Files.swift).
    func fx2Target() -> Fx2.To? {
        guard state == "connected", !viaTailnet, !viaBle, !fxToken.isEmpty, fx2Port > 0, let h = host, !h.fp.isEmpty else { return nil }
        return Fx2.To(host: address, port: fx2Port, fp: h.fp, token: fxToken)
    }

    // An HTTPS request to the session's computer (its port), e.g. the screen's stream.
    func sessionRequest(_ path: String, method: String) -> URLRequest? {
        guard state == "connected", !viaTailnet, let h = host else { return nil }
        let a = address.contains(":") ? "[\(address)]" : address
        guard let url = URL(string: "https://\(a):\(h.port)\(path)") else { return nil }
        var r = URLRequest(url: url)
        r.httpMethod = method
        return r
    }

    // The session's URLSession: its certificate check pins the computer for fx too.
    var urlSession: URLSession { session }
}
