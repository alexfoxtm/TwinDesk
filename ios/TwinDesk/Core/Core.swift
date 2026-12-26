// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's one model: the session (Link), discovery, and the features on it. The UI observes it.
// Like android/…/Core.kt, the phone connects only when asked (Connect, an invite from the
// computer, a QR code) or to resume a session that dropped by accident (PHONE_GRACE_MS), plus one
// thing iOS needs: the last computer is reconnected to when the app wakes in the background.
import Foundation
import Combine
import Network

class Feature: NSObject {
    unowned let core: Core
    init(_ core: Core) { self.core = core; super.init() }
    func onWelcome(_ host: Computer, _ m: JSON) {}
    func onClosed() {}
    func onMessage(_ t: String, _ m: JSON) -> Bool { false }
}

final class Core: ObservableObject, LinkEvents {
    static let shared = Core()

    let store = Store.shared
    let link = Link()
    let embeddedNetwork = EmbeddedNetwork()
    let discovery = Discovery()
    private(set) var features: [Feature] = []
    lazy var sync = PairSync(self)
    lazy var clip = Clip(self)
    lazy var notifs = Notifs(self)
    lazy var history = History(self) // the clipboard's and notifications' history, kept encrypted when asked
    lazy var files = Files(self)
    lazy var fclip = FileClip(self)
    lazy var info = PhoneInfo(self)
    lazy var taskAlerts = TaskAlerts(self) // terminal task alerts from the computer (Notifs.swift)
    lazy var laptopPower = LaptopPower(self) // low laptop battery alerts from a Mac (LaptopPower.swift)
    lazy var capture = Capture(self) // Camera › Take a photo / Scan document, asked by the computer (Capture.swift)
    lazy var mirror = Mirror(self)
    lazy var screen = Screen(self)
    lazy var sound = PcSound(self)
    lazy var remote = Remote(self)
    lazy var media = PcMedia(self)
    lazy var dev = DevCtl(self)
    lazy var smb = Smb(self)
    lazy var hub = Hub(self)
    lazy var camera = Camera(self)
    lazy var usb = Usb(self)
    lazy var ble = Ble(self)
    lazy var shareIn = ShareIn(self)
    lazy var mic = Mic(self)
    lazy var mesh = MeshMgr(self) // the whole mesh's computers on Overview (shared/mesh-view.js, read only): asks only while shown
    lazy var deck = Deck(self) // the Deck: tiles here the computer runs, while it offers it (Deck.swift)
    lazy var signer = Signer(self) // TwinDesk signed with the person's own Apple ID, by the computer (SignerFeature.swift)
    lazy var updates = Updates(self) // new releases on GitHub (About › Updates)
    lazy var computers = Computers(self)
    lazy var drop = Drop(self) // Drop: one conversation with every device (Drop.swift)
    lazy var videoHandoff = VideoHandoff(self)
    lazy var unlock = Unlock(self) // Biometric unlock: Face ID or Touch ID unlocks a Full KVM computer (Unlock.swift), off until turned on
    lazy var peer = Peer(self) // another phone: its own link, one session with the computer's (Peer.swift)

    // Published copies for the UI (main thread).
    @Published private(set) var state = "idle"
    @Published private(set) var message = ""
    @Published private(set) var forgetUnsaved = false // a Forget the Keychain has not saved yet (Store.forgetUnsaved)
    @Published private(set) var pair: PairState?
    @Published private(set) var host: Computer?
    @Published private(set) var rttMs: Int?
    @Published private(set) var doctorRoute: DoctorRoute?
    @Published private(set) var lastDoctorEvent: DoctorCloseEvent?
    @Published private(set) var nearby: [Found] = []
    @Published private(set) var hosts: [Computer] = []
    @Published var invite: Found?
    @Published private(set) var pendingPairURL: PendingPairLink?
    @Published private(set) var tick = 0 // features changed something: views redraw

    private var resumeUntil = Date.distantPast
    private var resumeHost: Computer?
    private var routeRevision = 0 {
        didSet {
            waitingForTailnet = nil
            tailnetDial?.restrict(to: [])
        }
    }
    private weak var tailnetDial: TailnetDial?
    private var candidateOffset = [String: Int]()
    private var waitingForTailnet: (host: Computer, until: Date)?
    private let pathMonitor = NWPathMonitor()
    private var cellularOnly: Bool {
        let path = pathMonitor.currentPath
        // Wi-Fi without Internet can still reach a local Mac.
        return path.status == .satisfied && path.usesInterfaceType(.cellular) &&
            !path.usesInterfaceType(.wifi) && !path.usesInterfaceType(.wiredEthernet) &&
            Discovery.interfaces().isEmpty
    }

    // Quiet links (Link.swift, #143): what keeps the session pinging every second. Clipboard,
    // notifications and cursor sharing switched on don't (their messages make it active at once).
    // inFront: on screen (the scene is active); read on the link's queue.
    private(set) var inFront = true
    private var busySnapshot = false
    // General › Connection › Prioritize performance over battery life (off): pings every second as before.
    var performance: Bool {
        get { store.flag("performance", false) }
        set { store.setFlag("performance", newValue); link.keepPinging = newValue; link.nudge(); changed() }
    }
    // General › Connection › Reconnect in the background (on). Off: a session that dropped is taken up
    // again only once TwinDesk is on screen.
    var reconnectBg: Bool {
        get { store.flag("reconnectBg", true) }
        set { store.setFlag("reconnectBg", newValue); changed() }
    }
    private var held: Bool { !reconnectBg && !inFront }
    private var resumeLater: Computer?

    // Main: what's live here, copied for the link's queue (Swift's main-thread state isn't read off it).
    func quietCheck() {
        let busy = inFront || screen.viewing || screen.sharing || remote.active || mic.running || mirror.sharing
        if busy != busySnapshot { busySnapshot = busy; link.nudge() }
        discovery.setSlow(!inFront) // off screen: a beacon a minute, no subnet sweeps (the radio stays asleep)
    }

    func setFront(_ on: Bool) {
        inFront = on
        if !on, tailnetDial?.automatic == true { tailnetDial?.restrict(to: []) }
        if on { offScreenWork?.cancel(); offScreenWork = nil; unfocused = false; Notifier.shared.cancel("net.need") }
        // Back in front: revalidate the OS permission, wherever the return happens.
        if on { laptopPower.refresh() }
        computers.setFront(on) // a page's 30-second ask only while it is shown
        mesh.setFront(on)
        quietCheck()
        if on {
            autoConnectTailnet()
            link.wake()
            updates.onScreen()
            if let h = resumeLater {
                resumeLater = nil
                if link.state == "idle", link.pair == nil, !peer.connected {
                    NSLog("TwinDesk: on screen: reconnecting")
                    reconnect(h)
                }
            }
        }
    }
    private var started = false

    var connected: Bool { state == "connected" }

    private init() {
        link.events = self
        embeddedNetwork.onChange = { [weak self] in
            guard let self else { return }
            self.link.setRouteNetwork(self.embeddedNetwork.state == .running)
            if let dial = self.tailnetDial { dial.restrict(to: self.embeddedNetwork.candidates(for: dial.host)) }
            self.autoConnectTailnet()
        }
        embeddedNetwork.onRevoke = { [weak self] in self?.revokeTailnet() }
        discovery.self_ = { [unowned self] in (self.store.deviceId, self.store.deviceName) }
        discovery.known = { [unowned self] in self.store.hosts().map { $0.address } }
        discovery.wantSweep = { [unowned self] in !self.link.connected }
        discovery.onChange = { [unowned self] in self.refresh(); DispatchQueue.main.async { self.offBle(); self.ble.start() } }
        discovery.onInvite = { [unowned self] f in self.onInvite(f) }
        features = [sync, clip, notifs, signer, files, fclip, info, capture, taskAlerts, laptopPower, mirror, screen, sound, remote, media, dev, smb, hub, camera, usb, ble, shareIn, mic, deck, videoHandoff, computers, mesh, drop, unlock]
        link.bleRx = { [unowned self] in self.ble.lastDown }
    }

    func start() {
        if started { return }
        started = true
        _ = Files.receivedDir // Files › On My iPad › TwinDesk › Received, there from the start
        pathMonitor.pathUpdateHandler = { [weak self] _ in
            guard let self, self.waitingForTailnet != nil else { return }
            self.autoConnectTailnet()
        }
        pathMonitor.start(queue: .main)
        discovery.start()
        remote.watchControllers()
        ble.start()
        _ = peer
        refresh()
        Background.shared.apply()
        link.keepPinging = performance
        link.busyHere = { [weak self] in self?.busySnapshot ?? true }
        embeddedNetwork.restore()
    }

    // The app woke (foreground, or in the background by location / audio / an intent): back on the
    // last computer if it's around and we're not connected.
    func wake() {
        start()
        discovery.refresh()
        // Back in front on Bluetooth (the network session dropped): onto the cable or the network again.
        if link.viaBle, link.connected, let h = link.host {
            if NetemRoute.configured?.peer == h.id {
                if !peer.connected { reconnect(h) }
                return
            }
            if usb.computerId == h.id, let fresh = store.host(h.id) { connectWired(fresh) } else { offBle() }
        }
        if link.state == "idle", link.pair == nil, let id = store.lastHostId, let h = store.host(id),
           store.flag("autoConnect", true), !held, !peer.connected {
            reconnect(h)
        }
    }

    func changed() { DispatchQueue.main.async { self.tick &+= 1; self.quietCheck() } }

    private func refresh() {
        let l = link
        let apply = {
            let state = l.state
            if self.state != state { self.state = state }
            let pair = l.pair
            if self.pair != pair { self.pair = pair }
            let host = l.host
            if self.host != host { self.host = host }
            let rttMs = l.rttMs
            if self.rttMs != rttMs { self.rttMs = rttMs }
            let doctorRoute = l.doctorRouteView
            if self.doctorRoute != doctorRoute { self.doctorRoute = doctorRoute }
            let lastDoctorEvent = l.lastDoctorEvent
            if self.lastDoctorEvent != lastDoctorEvent { self.lastDoctorEvent = lastDoctorEvent }
            let nearby = self.discovery.list()
            if self.nearby != nearby { self.nearby = nearby }
            let hosts = self.store.hosts().sorted { $0.lastSeen > $1.lastSeen }
            if self.hosts != hosts { self.hosts = hosts }
            let message = l.message
            if self.message != message { self.message = message }
            // After that read, which retries a Forget the Keychain would not save. Its own flag: a
            // session or another message must not hide it (ConnectionView).
            let unsaved = self.store.forgetUnsaved()
            if self.forgetUnsaved != unsaved { self.forgetUnsaved = unsaved }
            self.discovery.setSlow(!self.inFront)
        }
        if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
    }

    @discardableResult
    func send(_ m: JSON) -> Bool { link.send(m) }

    // ---- actions ----

    // One session at a time: a phone's (Peer) ends when this one is welcomed (linkWelcome), and
    // nothing brings a computer back by itself while a phone holds it (resume, invites, the cable).
    func connect(_ h: Computer, automatic: Bool = false, inviteOnly: Bool = false, preferBluetooth: Bool = false) {
        if NetemRoute.configured?.peer != h.id, link.connected, link.host?.sameMacPair(h) == true { return }
        routeRevision += 1
        if let paired = link.pairedNetemHost(h) {
            resumeUntil = .distantPast
            return link.connect(paired)
        }
        if usb.computerId == h.id { return connectWired(h, user: true) } // on the cable to it: through the cable
        let deadline = automatic ? resumeUntil : .distantPast
        resumeUntil = .distantPast
        var h = h
        let bluetooth = ble.has(h.id) && (preferBluetooth || discovery.get(h.id) == nil || Discovery.interfaces().isEmpty)
        // A nearby radio and a cached beacon can both outlive Wi-Fi. Explicit invites
        // keep their transport, and background returns can still use Bluetooth.
        let backgroundBluetooth = automatic && !inFront && bluetooth
        if !inviteOnly, !backgroundBluetooth, h.os == "mac", cellularOnly {
            if !embeddedNetwork.candidates(for: h).isEmpty {
                return connectTailnet(h, automatic: automatic, deadline: deadline)
            }
            if automatic, !bluetooth, inFront, store.lastHostId == h.id, store.flag("autoConnect", true),
               embeddedNetwork.state == .starting || embeddedNetwork.state == .running {
                waitingForTailnet = (h, deadline == .distantPast ? Date().addingTimeInterval(Proto.phoneGrace) : deadline)
                return
            }
        }
        if bluetooth { return connectBle(h) }
        if let f = discovery.get(h.id) {
            guard let fresh = store.updateHostAddress(h, f.address, f.port) else { return }
            h = fresh
        }
        // Saved at the cable's address (paired over Bluetooth or the cable, never seen on a network)
        // and the cable isn't in: 127.0.0.1 would only reach our own cable listener, a TLS error each
        // time. It waits for its Bluetooth link instead (linking connects it: bleLinked).
        else if h.address == "127.0.0.1" || h.address.isEmpty {
            if h.tailnetNode != nil { return connectTailnet(h, automatic: automatic) }
            NSLog("TwinDesk: %@ not on this network or the cable: waiting for Bluetooth", h.name)
            ble.start()
            return
        }
        if h.address == "127.0.0.1" { usb.aim(h.id) } // saved at the cable's address: only that computer's cable
        link.connect(h)
    }

    func connectTailnet(_ h: Computer, automatic: Bool = false, deadline: Date = .distantPast) {
        if automatic {
            guard inFront, link.state == "idle", link.pair == nil, !peer.connected,
                  store.flag("autoConnect", true), store.lastHostId == h.id,
                  prefersTailnet(h.id) || cellularOnly else { return }
        }
        let nodes = embeddedNetwork.candidates(for: h)
        guard NetemRoute.configured?.peer != h.id, let saved = store.host(h.id),
              saved.sameMacPair(h), !nodes.isEmpty else {
            message = tr("The paired Mac is unavailable over Tailscale.")
            return
        }
        routeRevision += 1
        resumeUntil = .distantPast
        resumeHost = nil
        resumeLater = nil
        // Like Android, try at most four same-owner Macs per action. Rotate
        // larger sets on later attempts, never by name or by a LAN beacon.
        let offset = (candidateOffset[h.id] ?? 0) % nodes.count
        let batch = (0..<min(4, nodes.count)).map { nodes[(offset + $0) % nodes.count] }
        candidateOffset[h.id] = (offset + batch.count) % nodes.count
        let until = deadline == .distantPast ? Date().addingTimeInterval(Proto.phoneGrace) : deadline
        let dial = TailnetDial(saved, nodes: batch, automatic: automatic, until: until)
        tailnetDial = dial
        link.connectTailnet(dial)
    }

    private func prefersTailnet(_ id: String) -> Bool {
        store.lastHostId == id && store.flag("lastHostTailnet", false) && NetemRoute.configured?.peer != id
    }

    private func autoConnectTailnet() {
        if let pending = waitingForTailnet, Date() < pending.until, cellularOnly,
           usb.computerId != pending.host.id,
           !embeddedNetwork.candidates(for: pending.host).isEmpty {
            return connectTailnet(pending.host, automatic: true, deadline: pending.until)
        }
        guard inFront, link.state == "idle", link.pair == nil, !peer.connected,
              store.flag("autoConnect", true), let id = store.lastHostId, prefersTailnet(id),
              let h = store.host(id), let node = h.tailnetNode, embeddedNetwork.isOnline(node) else { return }
        connectTailnet(h, automatic: true)
    }

    private func revokeTailnet() {
        if waitingForTailnet != nil || tailnetDial != nil {
            resumeHost = nil
            resumeLater = nil
            resumeUntil = .distantPast
        }
        routeRevision += 1
        if store.flag("lastHostTailnet", false) { store.lastHostId = nil }
        link.stopTailnet()
    }

    // Through a Bluetooth pipe (Ble): the computer's port reached on 127.0.0.1 here.
    func connectBle(_ h: Computer) {
        if link.pairedNetemHost(h) != nil { return }
        resumeUntil = .distantPast
        let revision = routeRevision
        ble.openPipe(h.id) { [weak self] port in
            guard let self, self.routeRevision == revision else { return }
            guard let port = port else { // no link after all: the network, if it was ever seen on one
                if h.address != "127.0.0.1", !h.address.isEmpty { self.link.connect(h) }
                return
            }
            var b = h
            b.address = "127.0.0.1"
            b.port = port
            // Connected on the network: the session moves onto the pipe without ending.
            if self.link.connected, self.link.host?.id == h.id {
                self.link.move(to: "127.0.0.1", port: port, ble: true) { ok in
                    if !ok { NSLog("TwinDesk: the session stays on the network (the move onto Bluetooth didn’t work)") }
                }
                return
            }
            NSLog("TwinDesk: session through Bluetooth")
            self.link.connect(b, force: true, ble: true)
        }
    }

    // A paired computer just linked over Bluetooth: connected through it if we're waiting for it
    // (not on this network: offBle moves it onto the network as soon as it's seen there).
    func bleLinked(_ id: String) {
        guard !link.connected, link.state != "connecting", tailnetDial == nil, discovery.get(id) == nil else { return }
        bleInvite(id, automatic: true)
    }

    // The computer asked over Bluetooth (its invite on CTRL, which also wakes the app): back on it
    // unless we left it on purpose or are with another.
    // A computer that can't advertise opened a pipe to us (BleServe: its invite, as bleInvite for one
    // that can): the session through it, with the same guards. False: not taken, the pipe closes.
    func bleServed(_ id: String, _ port: UInt16) -> Bool {
        guard let h = store.host(id), link.pair == nil, !peer.connected,
              ReverseBle.accept(selected: store.lastHostId, invited: id, linkState: link.state, linkHost: link.host?.id),
              !prefersTailnet(id) else { return false }
        resumeUntil = .distantPast
        var b = h
        b.address = "127.0.0.1"
        b.port = port
        NSLog("TwinDesk: session through Bluetooth (%@ linked to us)", h.name)
        link.connect(b, force: true, ble: true)
        return true
    }

    func bleInvite(_ id: String, automatic: Bool = false) {
        guard let h = store.host(id), link.pair == nil, !peer.connected,
              ReverseBle.accept(selected: store.lastHostId, invited: id, linkState: link.state, linkHost: link.host?.id),
              !prefersTailnet(id) else { return }
        // Merely linking is not an invite from the Mac. Keep any pending return's deadline.
        if automatic, let pending = waitingForTailnet, pending.host.id == id, cellularOnly,
           !embeddedNetwork.candidates(for: pending.host).isEmpty { return autoConnectTailnet() }
        connect(h, automatic: automatic, inviteOnly: !automatic)
    }

    // Off the screen, iOS's own way (General › Background › Off screen: Bluetooth, the default): the
    // session moves onto the Bluetooth link, which iOS keeps while TwinDesk is suspended and wakes it
    // for each thing that comes on it (bluetooth-central), the computer's pings included, so the
    // session lives on; back on Wi-Fi when TwinDesk is open again (wake). Not while the backups keep
    // the app running (the network stays), the microphone is recording (iOS keeps it running), the
    // screen is shared or files are on their way (they need the network). "Wi-Fi" keeps the session
    // on the network for as long as iOS lets the app run, Bluetooth only once it drops.
    var bleOffScreen: Bool { store.string("bg.mode", "ble") == "ble" }

    // Something that needs the network is going: the session stays on it. A screen either way
    // (Share Screen here, the computer's or a phone's screen watched here), the computer's sound
    // playing here, the camera, files, the microphone.
    private var networkBusy: Bool {
        mirror.sharing || mirror.starting || screen.viewing || sound.playing || camera.on || files.busy || mic.running || peer.screenOn
    }

    // Off screen (closed, in the background, locked) or out of focus: onto Bluetooth at once. The
    // session moves without ending (Link.move), so it costs nothing to go and come back. Out of focus
    // (the scene inactive: an iPad window that isn't the one in use, the app switcher) waits a moment,
    // so Control Center or a notification pulled down over TwinDesk doesn't move it.
    private var offScreenWork: DispatchWorkItem?
    private var unfocused = false
    func backgrounded() {
        offScreenWork?.cancel()
        offScreenWork = nil
        moveOffScreen()
    }

    func outOfFocus() {
        unfocused = true
        offScreenWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.moveOffScreen() }
        offScreenWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: w)
    }

    private func moveOffScreen() {
        guard !inFront || unfocused, Background.shared.enabled, bleOffScreen, link.connected, !link.viaTailnet, !link.viaBle, link.pair == nil, let h = link.host, ble.has(h.id),
              !Background.shared.active, !networkBusy else { return }
        NSLog("TwinDesk: off screen: the session onto Bluetooth")
        connectBle(h)
    }

    // The computer holds files back until the session is on Wi-Fi (net.need, netlink.js): on screen,
    // the session moves now; off screen, a notification: opening TwinDesk moves it (wake).
    private func computerNeedsNetwork(_ m: JSON) {
        guard link.viaBle, link.connected, let h = link.host else { return }
        if (inFront && !unfocused) || mirror.sharing { return needNetwork() } // sharing this screen: its picture needs it now
        let title = m.str("why") == "screen" ? tr("{name} wants to show its screen", ["name": h.name]) : tr("{name} is sending files", ["name": h.name])
        Notifier.shared.note("net.need", title, tr("Open TwinDesk to receive them over Wi-Fi."), sound: true)
    }

    // Something that needs the network started while on Bluetooth (Share Screen, files): back on it.
    func needNetwork() {
        guard link.viaBle, link.connected else { return }
        wantNetwork = true
        discovery.refresh()
        offBle()
    }
    private var wantNetwork = false // needNetwork asked: off Bluetooth even off screen, once it's seen

    // On Bluetooth and the computer showed up on the network: the session moves back to it. Only
    // once discovery sees it here: its saved address on another network (or with Wi-Fi off) broke a
    // working Bluetooth session for one that can't connect, again at every discovery change.
    // Off screen (General › Background: Bluetooth) it stays on Bluetooth unless something needs the
    // network (needNetwork).
    private func offBle() {
        guard link.viaBle, link.connected, !cellularOnly, let h = link.host, let saved = store.host(h.id), let f = discovery.get(h.id) else { return }
        guard wantNetwork || (inFront && !unfocused) || !bleOffScreen || !Background.shared.enabled else { return }
        wantNetwork = false
        guard !f.address.isEmpty, f.address != "127.0.0.1",
              let w = store.updateHostAddress(saved, f.address, f.port) else { return }
        NSLog("TwinDesk: back on the network from Bluetooth")
        // Without ending the session (what's under way on it carries on); a computer that can't
        // resume (an older one): a new session there, as before.
        link.move(to: w.address, port: w.port, ble: false) { [weak self] ok in
            if ok { self?.mirror.networkBack(); return }
            guard let self = self, !ok, self.link.viaBle, self.link.connected, self.link.host?.id == w.id else { return }
            // Wi-Fi may have disappeared while the move was pending.
            if self.link.resumable || self.cellularOnly { return }
            self.link.connect(w, force: true)
        }
    }

    // Onto the USB cable (Usb): the same computer at 127.0.0.1, the session moved there.
    func connectWired(_ h: Computer, user: Bool = false) {
        if link.pairedNetemHost(h) != nil { return }
        if !user && (link.viaTailnet || prefersTailnet(h.id)) { return }
        if peer.connected && !user { NSLog("TwinDesk: USB: a phone holds the session"); return }
        resumeUntil = .distantPast
        var w = h
        w.address = "127.0.0.1"
        w.port = Proto.port
        usb.aim(h.id)
        link.connect(w, force: true, automatic: !user)
    }

    func disconnect() {
        routeRevision += 1
        resumeUntil = .distantPast
        resumeHost = nil
        resumeLater = nil
        store.lastHostId = nil // not back on our own until Connect again
        link.disconnect(clearSelection: true)
    }

    func pair(_ f: Found) {
        routeRevision += 1
        invite = nil
        discovery.clearInvite(f.id)
        if let h = store.host(f.id) { return connect(h) }
        link.startPairing(address: f.address, port: f.port, name: f.name)
    }

    // Pair with a computer on the USB cable (Usb.unpaired): through the cable, any network or none.
    func pairUsb() { routeRevision += 1; usb.pair() }

    // Pair with a computer found over Bluetooth (Ble.unpaired): through a Bluetooth pipe, for two
    // devices on different networks. The code is compared as over Wi-Fi; the session then stays on
    // Bluetooth until the computer turns up on this network (or the cable).
    func pairBle(_ id: String) {
        guard link.pair == nil, let name = ble.unpaired[id] else { return }
        ble.openPipe(id) { [weak self] port in
            guard let self = self, let port = port, self.link.pair == nil else { return }
            NSLog("TwinDesk: pairing through Bluetooth")
            self.link.startPairing(address: "127.0.0.1", port: port, name: name, ble: true)
        }
    }

    func pairAddress(_ address: String) {
        let a = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !a.isEmpty else { return }
        routeRevision += 1
        link.startPairing(address: a, port: Proto.port, name: a)
    }

    // twindesk://pair?id=…&n=<name>&a=<address,address>&p=<port>&k=<nonce> (the computer's QR code).
    // External links ask for confirmation before pairing an unpaired or non-matching computer.
    @discardableResult
    func openURL(_ url: URL) -> Bool {
        if url.isFileURL {
            files.adopt(url)
            files.flushShares()
            if !connected { wake() }
            return true
        }
        guard url.scheme == "twindesk", url.host == "pair" else { return false }
        return openPairURL(url, fromScanner: false)
    }

    // Only called by the in-app QR scanner (HomeView.PairScanButton): skips the external-link prompt
    // once for that scanned pairing code and never imports file URLs.
    @discardableResult
    func openScannedURL(_ url: URL) -> Bool {
        guard url.scheme == "twindesk", url.host == "pair" else { return false }
        let accepted = openPairURL(url, fromScanner: true)
        if accepted { setPendingPairURL(nil) }
        return accepted
    }

    func confirmPendingPairURL(_ id: UUID) {
        guard let pending = pendingPairURL, pending.id == id else { return }
        pendingPairURL = nil
        executePairDecision(PairLink.confirmedDecision(for: pending))
    }

    func cancelPendingPairURL(_ id: UUID? = nil) {
        guard let pending = pendingPairURL, id == nil || pending.id == id else { return }
        pendingPairURL = nil
    }

    private func setPendingPairURL(_ pending: PendingPairLink?) {
        if Thread.isMainThread { pendingPairURL = pending }
        else { DispatchQueue.main.async { self.pendingPairURL = pending } }
    }

    private func openPairURL(_ url: URL, fromScanner: Bool) -> Bool {
        switch PairLink.parse(url, expectedPort: Proto.port) {
        case .notPairLink, .invalidLan:
            return false
        case .invalidTailnet:
            link.rejectTailnetOffer(tr("This Tailscale pairing QR code is invalid."))
            return true
        case .valid(let offer):
            if !fromScanner, let active = link.pair, active.phase != "failed" { return false }
            let saved = store.host(offer.hostId).map {
                SavedPairHost(id: $0.id, os: $0.os, fp: $0.fp, tailnetNode: $0.tailnetNode)
            }
            let decision = PairLink.decide(offer: offer, savedHost: saved, fromScanner: fromScanner)
            if case .confirm(let pending) = decision {
                setPendingPairURL(pending)
                return true
            }
            executePairDecision(decision)
            return true
        }
    }

    private func executePairDecision(_ decision: PairLinkDecision) {
        switch decision {
        case .confirm(let pending):
            setPendingPairURL(pending)
        case .reconnectLan(let id, let addresses, let port, let displayName):
            runLanOffer(id: id, addresses: addresses, port: port, displayName: displayName, nonce: "", mayPair: false)
        case .pairLan(let id, let name, let addresses, let port, let nonce):
            runLanOffer(id: id, addresses: addresses, port: port, displayName: name, nonce: nonce, mayPair: true)
        case .reconnectTailnet(let id, let node, let fp):
            guard NetemRoute.configured?.peer != id, embeddedNetwork.isOnline(node) else {
                link.rejectTailnetOffer(tr("Enable Tailscale and make sure the Mac is online, then scan the QR code again."))
                return
            }
            guard let saved = store.host(id),
                  PairLink.tailnetHostMatches(SavedPairHost(id: saved.id, os: saved.os, fp: saved.fp, tailnetNode: saved.tailnetNode),
                                              fp: fp, node: node) else { return }
            routeRevision += 1
            resumeUntil = .distantPast
            resumeHost = nil
            resumeLater = nil
            let dial = TailnetDial(saved, nodes: [node], automatic: false, until: Date().addingTimeInterval(Proto.phoneGrace))
            tailnetDial = dial
            link.connectTailnet(dial)
        case .pairTailnet(let id, let name, let node, let fp, let nonce):
            guard NetemRoute.configured?.peer != id, embeddedNetwork.isOnline(node) else {
                link.rejectTailnetOffer(tr("Enable Tailscale and make sure the Mac is online, then scan the QR code again."))
                return
            }
            routeRevision += 1
            resumeUntil = .distantPast
            resumeHost = nil
            resumeLater = nil
            link.pairTailnet(node: node, fp: fp, id: id, name: name.isEmpty ? tr("Mac") : name, nonce: nonce)
        }
    }

    private func runLanOffer(id: String, addresses: [String], port: UInt16, displayName: String, nonce: String, mayPair: Bool) {
        routeRevision += 1
        let revision = routeRevision
        DispatchQueue.global().async {
            guard let address = addresses.first(where: { Self.reachable($0, port) }) else {
                DispatchQueue.main.async {
                    guard self.routeRevision == revision else { return }
                    self.message = tr("Can’t reach {name}. Is the {device} on the same network?",
                                      ["name": displayName.isEmpty ? tr("the computer") : displayName, "device": Device.word])
                }
                return
            }
            DispatchQueue.main.async {
                guard self.routeRevision == revision else { return }
                self.resumeUntil = .distantPast
                if let h = self.store.host(id) {
                    var fresh = h
                    fresh.address = address
                    fresh.port = port
                    self.link.connect(fresh)
                } else if mayPair {
                    self.link.startPairing(address: address, port: port,
                                           name: displayName.isEmpty ? "Computer" : displayName,
                                           nonce: nonce, expectedId: id)
                }
            }
        }
    }

    // A TCP connect within 800 ms.
    static func reachable(_ address: String, _ port: UInt16) -> Bool {
        let s = socket(address.contains(":") ? AF_INET6 : AF_INET, SOCK_STREAM, IPPROTO_TCP)
        guard s >= 0 else { return false }
        defer { close(s) }
        var tv = timeval(tv_sec: 0, tv_usec: 800_000)
        setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        if address.contains(":") {
            var a = sockaddr_in6()
            a.sin6_len = UInt8(MemoryLayout<sockaddr_in6>.size)
            a.sin6_family = sa_family_t(AF_INET6)
            a.sin6_port = port.bigEndian
            guard inet_pton(AF_INET6, address, &a.sin6_addr) == 1 else { return false }
            return withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(s, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) } } == 0
        }
        var a = sockaddr_in()
        a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        a.sin_family = sa_family_t(AF_INET)
        a.sin_port = port.bigEndian
        guard inet_pton(AF_INET, address, &a.sin_addr) == 1 else { return false }
        return withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } } == 0
    }

    func confirmCode() { link.confirmCode() }
    func cancelPairing() { routeRevision += 1; link.cancelPairing() }

    func forget(_ id: String) {
        forgetLocal(id)
        // The record goes before this returns: a welcome already in flight has nothing to commit.
        // A failed removal is retired in memory by Store and retried; refresh() says so until it is saved.
        _ = store.forgetHost(id)
        link.forget(id)
    }

    // Everything this app keeps for one computer, without touching the link. Every Forget route
    // uses it, a person's Forget and a refused token alike, so no per-id state outlives the pairing.
    // unlockKey/unlockOwner: what a Store retirement read before it cleared the pointer, so Unlock
    // still deletes its own files and never a replacement's. cancelRoute: only when the pending
    // route work is this computer's; a refusal for A must not cancel a connect to B.
    private func forgetLocal(_ id: String, unlockKey: String? = nil, unlockOwner: String? = nil, cancelRoute: Bool = true) {
        if cancelRoute { routeRevision += 1 }
        if resumeHost?.id == id { resumeHost = nil }
        if resumeLater?.id == id { resumeLater = nil }
        candidateOffset[id] = nil
        taskAlerts.forget(id)
        laptopPower.forget(id)
        unlock.forget(id, key: unlockKey, owner: unlockOwner)
    }

    func dismissInvite() {
        if let f = invite { discovery.clearInvite(f.id) }
        invite = nil
    }

    func rename(_ name: String) {
        store.deviceName = name
        refresh()
    }

    private func onInvite(_ f: Found) {
        if let h = store.host(f.id) {
            if link.host?.id == h.id && (link.state == "connected" || link.state == "connecting") { return }
            if peer.connected || link.viaTailnet || prefersTailnet(h.id) { return }
            if let fresh = store.updateHostAddress(h, f.address, f.port) { connect(fresh, inviteOnly: true) }
            return
        }
        if link.pair != nil { return }
        invite = f
        Notifier.shared.invite(f.name)
    }

    // ---- LinkEvents (link queue) ----

    func linkChanged() { refresh() }

    // The computer refused our token (it forgot the pair). Only that exact pairing is retired:
    // a replacement that took the id keeps its unlock state, and a connection
    // being made to another computer is not cancelled. The key is read before the store entry
    // goes, so Unlock can still delete the files it names.
    func linkRefused(_ host: Computer) {
        DispatchQueue.main.async {
            guard let record = PairRecord(host) else { return }
            let key = self.store.string(Unlock.preferenceKey(host.id), "")
            PairRefusal.run(record,
                            retire: { self.store.forgetHost($0) },
                            saved: { self.store.hostsRead()?.compactMap { PairRecord($0) } },
                            cleanup: {
                self.forgetLocal(host.id, unlockKey: key, unlockOwner: Unlock.owner(fp: record.fp, token: record.token), cancelRoute: false)
                if self.store.lastHostId == host.id { self.store.lastHostId = nil }
            })
        }
    }

    func linkWelcome(_ host: Computer, _ m: JSON) {
        NSLog("TwinDesk: session with %@", host.name)
        let session = link.sessionID
        DispatchQueue.main.async {
            guard session != nil, self.link.sessionID == session else { return }
            self.resumeUntil = .distantPast
            self.waitingForTailnet = nil
            self.invite = nil
            if self.peer.connected { NSLog("TwinDesk: ending the phone session for %@", host.name); self.peer.disconnect() }
            for f in self.features { f.onWelcome(host, m) }
            self.refresh()
            Background.shared.apply()
        }
    }

    func linkMessage(_ t: String, _ m: JSON) {
        if t == "phone.mirror.want" {
            guard let session = link.sessionID else { return }
            DispatchQueue.main.async { self.mirror.receiveWant(m, session: session) }
            return
        }
        let session = link.sessionID
        DispatchQueue.main.async {
            guard session != nil, self.link.sessionID == session else { return }
            if t == "net.need" { return self.computerNeedsNetwork(m) }
            if t.hasPrefix("net.") { return } // the computers' Wi-Fi links (netlink.js): nothing more here
            if t == "drop.route" {
                self.capture.routeChanged()
                self.info.send()
                self.taskAlerts.sendPolicy()
            }
            if t == "mesh.view" {
                guard let route = m["_filesRoute"] as? Link.FileRoute, self.link.fileRouteCurrent(route) else { return }
                // The read-only roster and the manager share the same authenticated snapshot.
                _ = self.computers.onMessage(t, m)
                _ = self.mesh.onMessage(t, m)
                return
            }
            for f in self.features where f.onMessage(t, m) { return }
        }
    }

    func linkClosed(_ host: Computer, _ code: String?) {
        DispatchQueue.main.async {
            for f in self.features { f.onClosed() }
            if code == "tailnet-dropped" || code == "tailnet-ended" {
                self.refresh()
                if code == "tailnet-dropped" {
                    let revision = self.routeRevision
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                        guard revision == self.routeRevision, self.prefersTailnet(host.id) else { return }
                        self.autoConnectTailnet()
                    }
                }
                return
            }
            // The session on the cable (not Bluetooth's pipe, also on 127.0.0.1) failed: maybe unplugged.
            if code != "local", host.address == "127.0.0.1", host.port == Proto.port { self.usb.sessionFailed() }
            self.refresh()
            // An accident (Wi-Fi blip, the computer restarting): back within the grace, as Android does.
            let deliberate = [Proto.E.badToken, Proto.E.busy, Proto.E.replaced, Proto.E.released, Proto.E.asleep, "local", "identity"]
            if let c = code, deliberate.contains(c) { return }
            if self.held { self.resumeLater = host; NSLog("TwinDesk: dropped in the background: reconnecting when on screen"); return }
            if self.resumeUntil == .distantPast { self.resumeUntil = Date().addingTimeInterval(Proto.phoneGrace) }
            self.resumeHost = host
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.resume() }
        }
    }

    private func resume() {
        if held, let h = resumeHost { resumeLater = h; return }
        guard let h = resumeHost, Date() < resumeUntil, link.state == "idle", link.pair == nil, !peer.connected else {
            // Past the grace: keep trying now and then while kept alive in the background.
            if let h = resumeHost, link.state == "idle", link.pair == nil, Background.shared.active, store.lastHostId == h.id {
                DispatchQueue.main.asyncAfter(deadline: .now() + 15) { self.retryLater(h) }
            }
            return
        }
        let until = resumeUntil
        reconnect(h, preferBluetooth: true)
        guard resumeHost != nil else { return }
        resumeUntil = until
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.resume() }
    }

    private func reconnect(_ h: Computer, preferBluetooth: Bool = false) {
        // A delayed callback must still hold the saved pair before dialing its test endpoint.
        if NetemRoute.configured?.peer == h.id {
            if let saved = link.pairedNetemHost(h) { connect(saved) }
            return
        }
        guard let fresh = store.host(h.id), fresh.os == h.os, fresh.fp == h.fp,
              fresh.token == h.token, fresh.tailnetNode == h.tailnetNode else { return }
        if prefersTailnet(h.id) { autoConnectTailnet(); return }
        if usb.computerId == h.id { connectWired(fresh) }
        else { connect(fresh, automatic: true, preferBluetooth: preferBluetooth) }
    }

    private func retryLater(_ h: Computer) {
        if held { resumeLater = h; return }
        guard link.state == "idle", link.pair == nil, !peer.connected, store.lastHostId == h.id, !prefersTailnet(h.id), store.host(h.id) != nil else { return }
        // This is a background LAN retry after the foreground grace has expired.
        if !cellularOnly, discovery.get(h.id) != nil || Discovery.interfaces().isEmpty == false { reconnect(h) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { self.retryLater(h) }
    }
}
