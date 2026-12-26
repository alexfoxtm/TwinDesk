// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen here (Receive screen), as android/…/Web.kt's Screen: what it shares
// (screen.state), Start/Stop and Mirror/Extend (screen.ctl), and the viewer page while it's open
// (screen.policy {accept, width, height} tells the computer to stream, sized for Extend). The
// picture comes as WebRTC (rtc.offer/ice into viewer.html); touches, the Pencil, a mouse or
// trackpad and the keyboard go back as in.* for a granted viewer. Embedded video has no sound.
// On the USB cable the computer adds its relay (TURN).
//
// And the computer's sound here (audio m2w) without the screen: audio.html in a hidden page.
//
// The viewer's keyboard (KeyProxy) types only into the picture it was opened for, and on iPhone or iPad a tap
// in a Mac text field opens it (NativeKeyboard, TextFocus.swift).
import Foundation
import GameController
import UIKit

final class Screen: Feature {
    typealias Display = DeskDisplay // DockModel.swift

    private(set) var state: JSON? // the computer's screen.state
    private(set) var inputOn = true
    private var inputPolicy: JSON?
    private(set) var viewing = false
    private(set) var size: (Int, Int)?
    // The viewer's scale (fill, fit, actual, or custom after a pinch) while it shows a Mac's screen.
    private(set) var viewScale = "fill"
    private(set) var autoOpened = false
    private var host: WebHost?
    private var viewerComputer: String?
    private var viewerViewport: CGSize = .zero
    private var foldAware = false
    private var advertisedViewport: CGSize?
    private var lastInfo: JSON?
    private var embeddedSupported = false
    private var embeddedReady = false
    private(set) var embeddedInteractive = false
    private var embeddedOffer: String?
    private var embeddedViewer: (id: UUID, session: UUID)?
    private var pictureTimeout: DispatchWorkItem?
    private var wantStart = false
    private var startedByUs = false
    private var pendingDisplayRequest = 0
    private var desktopRefresh = 0
    private var viewerGeneration = 0
    private var offerCapture: (session: Int, link: UUID)?
    private var decodedCapture: Int?
    private(set) var displayNote = ""
    private var netemOffer: (dial: Int, session: Int, started: UInt64, presented: Bool)?
    private var keyboard = NativeKeyboard()
    private var heldKeys = HeldKeys() // native key presses sent and not yet released, and whom they went to
    var heldMods: Int { heldKeys.mods } // what a soft key keeps claimed (KeyProxy's Backspace)
    weak var keyProxy: KeyProxy? // KeyProxyView's view while the viewer is up
    // The computer started sharing by itself while we're in front: the page opens the viewer.
    var autoOpen = false

    var sharing: Bool { (state?["on"] as? Bool) == true }
    // The Doctor's Input row: the current viewer's grant, or nil when no stream is up. inputOn's
    // default (true) is not a grant, so it is not shown as one.
    var inputGrant: Bool? { viewing && inputPolicy != nil ? inputOn : nil }
    var mode: String { state?.str("mode") ?? "" }
    var remote: Bool {
        if core.link.viaTailnet { return embeddedReady && state?["remote"] as? Bool == true }
        return (state?["remote"] as? Bool) ?? true
    }
    var modes: [String] {
        if sharing && embeddedInteractive && typingScope == nil { return [] }
        return (state?["modes"] as? [String]) ?? ["mirror", "extend"]
    }
    // This Mac shapes Extend's display like this pane and reshapes it in place (ScreenStart.swift).
    var extendFill: Bool { state?.bool("extendFill") == true }
    private var displayPicker: Bool { state?.bool("displayPicker") == true }
    private var desktopCatalog: JSON? { state?["desktops"] as? JSON }
    var viewedDisplay: String { desktopCatalog?["viewing"] as? String ?? state?.str("displayId") ?? "" }
    var displays: [Display] {
        if core.link.viaTailnet && typingScope == nil { return [] }
        // Direct can offer physical displays even when Spaces has no catalog.
        let offered = state?["displays"] as? [JSON] ?? []
        let legacy = offered.map { $0.str("id") }
        let rows = desktopCatalog?["displays"] as? [JSON] ?? (displayPicker ? [] : offered)
        return rows.prefix(displayPicker ? rows.count : 8).compactMap { row in
            let id = row.str("id", max: 16)
            let n = row.int("slot")
            let slot = (1...4).contains(n) ? n : nil
            let unstarted = slot.map { id == "slot:\($0)" } ?? false
            guard UInt64(id).map({ $0 > 0 }) == true || unstarted else { return nil }
            let count = row.int("count")
            let spaces = Array((row["spaces"] as? [String] ?? []).prefix(64))
            guard (0...256).contains(count), spaces.count <= count else { return nil }
            return Display(id: id, name: row.str("name", max: 60), slot: slot, primary: row.bool("primary"),
                           selectable: remote && (displayPicker ? row.bool("selectable") : legacy.contains(id)),
                           current: row.int("current", -1), count: count, spaces: spaces)
        }
    }

    // ---- options (General › Receive screen, and the viewer's bar) ----
    var touchpad: Bool { core.store.flag("screen.touchpad", false) } // off: touch screen (the pointer is where the finger is)
    var sound: Bool { core.store.flag("screen.sound", false) }
    var smooth: Bool { core.store.flag("screen.smooth", false) }
    var pen: Bool { core.store.flag("screen.pen", true) }
    private var savedScale: String { ScreenStart.viewScale(saved: core.store.string("screen.viewScale", "")) }
    var penFast: Bool { core.store.flag("screen.penFast", false) } // Fast writing: the Pencil's samples batched (viewer.js)

    func setOpt(_ key: String, _ on: Bool) {
        core.store.setFlag(key, on)
        host?.post(opts())
        core.changed()
    }

    func opts() -> JSON {
        msg("opts", ["sound": sound && !core.link.viaTailnet, "pacing": smooth ? "smooth" : "fast", "name": core.host?.name ?? tr("the computer"),
                     "viewGestures": core.host?.os == "mac", "viewScale": savedScale,
                     "touch": touchpad ? "pad" : "direct", "speed": core.remote.speed, "tap": core.remote.tapClick, "pen": pen, "penFast": penFast,
                     "tapMark": true]) // viewer.js marks a deliberate tap's release (`tap`); sendViewerInput removes it
    }

    func repost() { host?.post(opts()) }

    // The computer uses the viewer's size at the start of Extend.
    func attach(_ h: WebHost, viewport: CGSize, foldAware: Bool) {
        if embeddedViewer != nil { finishEmbeddedViewer() }
        retireViewerOffer()
        host = h
        viewerViewport = viewport
        self.foldAware = foldAware
        viewerComputer = core.link.host?.id
        viewing = true
        h.view.keepsFocusAway = { [weak self] in self?.keepsKeyboard == true }
        h.onEvent = { [weak self, weak h] ev, data in
            guard let self, let h, self.host === h else { return }
            if ev == "playing", let d = data { self.size = (d.int("w"), d.int("h")); self.core.changed() }
            if ev == "videoState", let data { self.viewerFrame(h, data) }
            if ev == "netemSample", let data { self.netemSample(h, data) }
            if ev.hasPrefix("viewer.scale.") { self.viewScaleChanged(h, String(ev.dropFirst("viewer.scale.".count))) }
            if ev == "viewer.touch" { self.viewerTouch(h) }
        }
        viewScale = savedScale
        h.post(opts())
        if let policy = inputPolicy { h.post(policy) }
        if let i = lastInfo { h.post(i) }
        if let s = state { h.post(s) }
        if core.link.viaTailnet {
            beginEmbeddedViewer(start: true)
        } else {
            sendViewerPolicy()
            if state == nil { wantStart = true } else { startIfNeeded() }
        }
        Awake.hold("viewer", true)
        core.changed()
    }

    private func beginEmbeddedViewer(start: Bool) {
        guard let session = core.link.sessionID else { return }
        embeddedViewer = (UUID(), session)
        wantStart = start
        guard embeddedSupported else { return unavailable(tr("Update TwinDesk on your Mac to view its screen over Tailscale.")) }
        waitForPicture()
        if embeddedReady {
            sendViewerPolicy()
            if state != nil && wantStart { startIfNeeded() }
        }
    }

    private func waitForPicture() {
        guard let viewer = embeddedViewer, pictureTimeout == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.embeddedViewer?.id == viewer.id, self.core.link.sessionID == viewer.session else { return }
            self.unavailable(tr("No answer over Tailscale."))
        }
        pictureTimeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: work)
    }

    private func cancelPictureTimeout() {
        pictureTimeout?.cancel()
        pictureTimeout = nil
    }

    private func unavailable(_ reason: String) {
        finishEmbeddedViewer()
        retireViewerOffer()
        host?.post(msg("stream.stop"))
        host?.post(msg("viewer.unavailable", ["reason": reason]))
        core.changed()
    }

    private func finishEmbeddedViewer() {
        cancelPictureTimeout()
        guard let viewer = embeddedViewer else { return }
        if startedByUs {
            core.link.sendScreen(msg("screen.ctl", ["share": false]), session: viewer.session, viewer: viewer.id)
        }
        core.link.sendScreen(msg("screen.policy", ["accept": false]), session: viewer.session, viewer: viewer.id)
        embeddedViewer = nil
        startedByUs = false
        wantStart = false
    }

    func viewerReply(_ m: JSON, from sender: WebHost) {
        guard viewing, host === sender, viewerComputer == core.link.host?.id,
              let capture = offerCapture, capture.link == core.link.sessionID, m.int("session") == capture.session else { return }
        if let viewer = embeddedViewer, viewer.session == capture.link {
            core.link.sendScreen(m, session: viewer.session, viewer: viewer.id)
        } else if !core.link.viaTailnet && m["_embeddedOffer"] == nil {
            core.link.send(m, session: capture.link)
        }
    }

    /// Fill, Fit or Actual tapped in the viewer's bar: saved, and the next Mirror starts with it.
    func setViewScale(_ mode: String) {
        guard let h = host, viewing, core.host?.os == "mac", ScreenStart.scalePresets.contains(mode) else { return }
        core.store.setString("screen.viewScale", mode)
        viewScale = mode
        h.post(msg("viewer.scale", ["mode": mode]))
        core.changed()
    }

    // The page's own change (a pinch is "custom"; a preset only when it is the saved one).
    private func viewScaleChanged(_ h: WebHost, _ mode: String) {
        guard host === h, viewing, core.host?.os == "mac", mode == "custom" || mode == savedScale, mode != viewScale else { return }
        viewScale = mode
        core.changed()
    }

    func detach(_ h: WebHost) {
        guard host === h else { return }
        host = nil
        heldKeys.removeAll()
        retireViewerOffer()
        displayNote = ""
        let computer = viewerComputer
        viewerComputer = nil
        viewerViewport = .zero
        foldAware = false
        advertisedViewport = nil
        viewing = false
        size = nil
        wantStart = false
        if embeddedViewer != nil { finishEmbeddedViewer() }
        else if !core.link.viaTailnet && core.connected && core.link.host?.id == computer {
            core.send(msg("screen.policy", ["accept": false]))
            if startedByUs && sharing { control(share: false) }
        }
        startedByUs = false
        autoOpened = false
        Awake.hold("viewer", false)
        core.changed()
    }

    func measureViewport(_ h: WebHost, viewport: CGSize, foldAware: Bool) {
        guard host === h, viewing, viewport.width > 0, viewport.height > 0 else { return }
        viewerViewport = viewport
        self.foldAware = self.foldAware || foldAware
    }

    // Debounced by the page (a rotation, a fold, Split View). While extending on a Mac that
    // reshapes in place, the new pane goes to it, so Extend's display follows this device.
    func publishViewport(_ h: WebHost) {
        if host === h, ScreenStart.publishesPane(sharing: sharing, mode: mode, extendFill: extendFill) { flushViewport() }
    }

    private func flushViewport() {
        guard ScreenStart.measuresPane(foldAware: foldAware, extendFill: extendFill), advertisedViewport != viewerViewport,
              viewing, host != nil, core.connected, viewerComputer == core.link.host?.id else { return }
        sendViewerPolicy()
    }

    private func sendViewerPolicy(keepCapture: Bool = false) {
        let measures = ScreenStart.measuresPane(foldAware: foldAware, extendFill: extendFill)
        let measuredViewport = keepCapture ? advertisedViewport :
            (measures && viewerViewport.width > 0 && viewerViewport.height > 0 ? viewerViewport : nil)
        let px = measuredViewport ?? Orientation.pixels
        guard px.width > 0, px.height > 0 else {
            NSLog("TwinDesk: no window to measure: the screen policy waits")
            return
        }
        let nativeAspect = measuredViewport != nil && core.host?.os == "mac"
        var policy = msg("screen.policy", ["accept": true, "width": Int(nativeAspect ? px.width : max(px.width, px.height)),
                                           "height": Int(nativeAspect ? px.height : min(px.width, px.height)), "full": true])
        if !core.link.viaTailnet || embeddedInteractive {
            policy["inputEpoch"] = true
            policy["displayPicker"] = true
        }
        if core.link.viaTailnet {
            guard embeddedReady, let viewer = embeddedViewer else { return }
            core.link.sendScreen(policy, session: viewer.session, viewer: viewer.id)
        } else {
            guard core.send(policy) else { return }
        }
        advertisedViewport = measuredViewport
    }

    override func onWelcome(_ computer: Computer, _ m: JSON) {
        embeddedSupported = core.link.viaTailnet && m["es"] as? Int == 1
        embeddedReady = false
        embeddedInteractive = embeddedSupported && EmbeddedScreen.supportsInput(m)
        inputOn = !core.link.viaTailnet
        guard viewing, host != nil, viewerComputer == computer.id,
              core.link.state == "connected", core.link.host?.id == computer.id else { return }
        // A surviving viewer must report its presence on the new session. A new remote
        // Start still requires a fresh viewer open or an explicit action in its toolbar.
        retireViewerOffer()
        if core.link.viaTailnet { beginEmbeddedViewer(start: false) }
        else { sendViewerPolicy() }
    }

    // Extend by default on a Mac that reshapes in place; this viewer's own last Mirror or Extend
    // choice wins; an older Mac starts in Mirror as before.
    private func startIfNeeded() {
        if core.link.viaTailnet && !embeddedReady { return }
        wantStart = false
        if !sharing && !remote { cancelPictureTimeout() }
        guard viewing, viewerComputer == core.link.host?.id, !sharing, remote else { return }
        startedByUs = true
        control(share: true, mode: ScreenStart.mode(offered: modes, saved: core.store.string("screen.mode", ""), extendFill: extendFill))
    }

    func control(share: Bool? = nil, mode: String? = nil, close: Bool = false) {
        guard !viewing || viewerComputer == core.link.host?.id else { return }
        var m = msg("screen.ctl")
        if let s = share { m["share"] = s }
        if let md = mode { m["mode"] = md }
        if close { m["close"] = true }
        if share == false { startedByUs = false; retireViewerOffer(); core.changed() }
        if core.link.viaTailnet {
            guard viewing, embeddedReady else { return }
            if share == true && embeddedViewer == nil { beginEmbeddedViewer(start: false) }
            guard let viewer = embeddedViewer else { return }
            core.link.sendScreen(m, session: viewer.session, viewer: viewer.id)
            if share == false {
                // Stop withdraws acceptance too. A late offer cannot recreate the listener.
                finishEmbeddedViewer()
                host?.post(msg("stream.stop"))
            } else if share == true { waitForPicture() }
        } else { core.send(m) }
    }

    func pick(_ mode: String) {
        focusMayChange()
        if mode == "mirror" || mode == "extend" { core.store.setString("screen.mode", mode) } // the next start's mode
        if mode == "extend", !sharing || self.mode != "extend" { flushViewport() }
        if sharing, displayPicker { sendDisplayPick(["mode": mode]) }
        else if sharing, core.link.viaTailnet, embeddedInteractive { sendViewer(msg("screen.ctl", ["share": true, "mode": mode])) }
        else { control(share: true, mode: mode) }
    }

    func pickDisplay(_ display: Display) {
        guard display.selectable, display.id != viewedDisplay else { return }
        focusMayChange()
        if displayPicker {
            if let slot = display.slot { sendDisplayPick(["displaySlot": slot]) }
            else { sendDisplayPick(["displayId": display.id]) }
        } else {
            sendViewer(msg("screen.ctl", ["share": true, "displayId": display.id]))
        }
    }

    private func sendDisplayPick(_ target: JSON) {
        pendingDisplayRequest = pendingDisplayRequest % 0x7fffffff + 1
        var choice = target
        choice["request"] = pendingDisplayRequest
        displayNote = tr("Switching")
        sendViewer(msg("screen.pick", choice))
        core.changed()
    }

    func refreshDesktops() {
        desktopRefresh = desktopRefresh % 0x7fffffff + 1
        sendViewer(msg("screen.desktops", ["epoch": desktopRefresh]))
    }

    func canSwitchDesktop(_ display: Display) -> Bool {
        guard sharing, inputOn, display.id == viewedDisplay, let capture = desktopCatalog?["capture"] as? Int,
              decodedCapture == capture else { return false }
        return state?.str("spaceHold").isEmpty == true
    }

    func pickDesktop(_ display: Display, index: Int) {
        guard canSwitchDesktop(display), display.spaces.indices.contains(index), index != display.current,
              let rev = desktopCatalog?["rev"] as? Int else { return }
        focusMayChange()
        sendViewer(msg("screen.space", ["displayId": display.id, "spaceId": display.spaces[index],
                                         "index": index, "count": display.count, "rev": rev]))
    }

    private func sendViewer(_ m: JSON) {
        guard viewing, viewerComputer == core.link.host?.id, let session = core.link.sessionID else { return }
        if core.link.viaTailnet {
            guard let viewer = embeddedViewer, viewer.session == session, let offer = embeddedOffer,
                  let scope = typingScope, let epoch = scope.inputEpoch else { return }
            var command = m
            command["session"] = scope.capture
            command["inputEpoch"] = epoch
            core.link.sendScreen(command, session: session, viewer: viewer.id, offer: offer)
        } else { core.link.send(m, session: session) }
    }

    private func retireViewerOffer() {
        if core.link.viaTailnet {
            inputOn = false
            inputPolicy = nil
            heldKeys.removeAll()
            displayNote = ""
            host?.post(msg("stream.input", ["on": false, "inputEpoch": NSNull()]))
        }
        embeddedOffer = nil
        offerCapture = nil
        decodedCapture = nil
        netemOffer = nil
        keyboard.close() // Stop, a new capture, the stream gone: the keyboard closes and a late answer opens nothing
        applyKeyboard()
    }

    // ---- the viewer's keyboard (KeyProxy), and taps in Mac text fields (TextFocus.swift) ----

    private var now: Double { ProcessInfo.processInfo.systemUptime }

    // Where the keyboard may type: this viewer's picture is showing (its capture's frames decode) while it may
    // control this Mac, on the same link, computer and input grant.
    private var typingScope: TextFocusScope? {
        guard sharing, inputOn, viewing, host != nil, let computer = viewerComputer, computer == core.link.host?.id,
              let link = core.link.sessionID, let capture = offerCapture, capture.link == link,
              decodedCapture == capture.session else { return nil }
        if core.link.viaTailnet {
            guard embeddedInteractive, embeddedViewer?.session == link, embeddedOffer != nil,
                  inputPolicy?["session"] as? Int == capture.session, inputPolicy?["inputEpoch"] is Int else { return nil }
        }
        return TextFocusScope(link: link, computer: computer, session: inputPolicy?["session"] as? Int,
                              inputEpoch: inputPolicy?["inputEpoch"] as? Int, capture: capture.session)
    }

    // iPhone and iPad use the same foreground probe without a hardware keyboard.
    private var autoKeyboard: Bool {
        !ProcessInfo.processInfo.isiOSAppOnMac && GCKeyboard.coalesced == nil &&
            core.host?.os == "mac" && typingScope != nil && UIApplication.shared.applicationState == .active
    }

    var keyboardAvailable: Bool { typingScope != nil }
    var keyboardOpen: Bool { keyboard.typing(in: typingScope, now: now) }

    // WebKit must not steal the software keyboard from KeyProxy on the next tap.
    // Hardware key events still belong to the page.
    private var keepsKeyboard: Bool { keyProxy?.isFirstResponder == true && keyboardOpen && autoKeyboard }

    /// The bar's Keyboard button.
    func toggleKeyboard() {
        if keyboardOpen { keyboard.close() } else { _ = keyboard.openByHand(scope: typingScope) }
        applyKeyboard()
        core.changed()
    }

    func closeKeyboard() {
        keyboard.close()
        applyKeyboard()
        core.changed()
    }

    /// The app is going away (locked, another app): the tap waited on and an answer not yet shown no longer count.
    func dropTextFocus() {
        keyboard.dropPending()
        applyKeyboard()
        core.changed()
    }

    /// A touch on the picture began: the Mac's answer for an earlier tap no longer counts (TextFocus.swift).
    private func viewerTouch(_ h: WebHost) {
        guard host === h, viewing else { return }
        keyboard.touchBegan()
    }

    /// KeyProxy lost the keyboard by itself.
    func keyboardResigned() {
        guard keyboard.open != nil else { return }
        keyboard.close()
        core.changed()
    }

    // Another display, desktop or mode: the Mac's focus may move (an open keyboard is secure until it says).
    private func focusMayChange() {
        keyboard.dropPending()
        keyboard.focusMayChange(allowed: autoKeyboard)
        applyKeyboard()
    }

    /// Puts KeyProxy in this state now, before the next key or press: open only for the current scope, secure
    /// as NativeKeyboard says.
    func applyKeyboard() {
        keyboard.retire(unless: typingScope)
        let open = keyboardOpen
        // Keep a pending first tap when a frame update arrives before the keyboard opens.
        if !open, keyboard.open != nil { keyboard.close() }
        guard let v = keyProxy else { return }
        // Closing leaves the trait as it is (a reload as ordinary would flash before the keyboard hides); the
        // next open sets it before KeyProxy takes the keyboard.
        if open, v.isSecureTextEntry != keyboard.secure {
            v.isSecureTextEntry = keyboard.secure
            if v.isFirstResponder { v.reloadInputViews() }
        }
        if open {
            if v.isFirstResponder || v.becomeFirstResponder() { keyboard.shown() }
        } else if v.isFirstResponder {
            v.resignFirstResponder()
        }
    }

    private func viewerFrame(_ sender: WebHost, _ m: JSON) {
        guard host === sender, viewing, let capture = offerCapture, capture.link == core.link.sessionID,
              m.int("generation") == viewerGeneration, m.int("session") == capture.session else { return }
        let decoded = m.bool("playing") ? capture.session : nil
        if decoded != nil { cancelPictureTimeout() } else { waitForPicture() }
        if decodedCapture != decoded { decodedCapture = decoded; applyKeyboard(); core.changed() }
    }

    // The viewer's Close: the computer stops sharing too.
    func end() { if core.connected && sharing { control(share: false, close: true) } }

    override func onClosed() {
        cancelPictureTimeout()
        embeddedViewer = nil
        embeddedReady = false
        embeddedSupported = false
        embeddedInteractive = false
        state = nil
        inputOn = true
        inputPolicy = nil
        heldKeys.removeAll()
        retireViewerOffer()
        lastInfo = nil
        wantStart = false
        startedByUs = false
        displayNote = ""
        host?.post(msg("stream.stop"))
        core.changed()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        if core.link.viaTailnet, ["stream.input", "screen.pick.result", "screen.desktops", "screen.space.result", "screen.textFocus"].contains(t) {
            guard let viewer = embeddedViewer, viewer.session == core.link.sessionID,
                  m["_viewer"] as? UUID == viewer.id, let offer = embeddedOffer,
                  m["_embeddedOffer"] as? String == offer else { return true }
        }
        switch t {
        case "embedded.media":
            guard embeddedSupported, core.link.viaTailnet else { return true }
            embeddedReady = true
            if embeddedViewer != nil {
                sendViewerPolicy()
                if state != nil && wantStart { startIfNeeded() }
            }
            core.changed()
        case "screen.state":
            // A pointer-only update (mac/pointer-feed.js) is the viewer's overlay, not a state
            // change: pass it on without replacing the Mac's state.
            if m["pointer"] != nil, m["on"] == nil { host?.post(m); return true }
            let was = state
            state = m
            host?.post(m)
            let on = m.bool("on")
            // A Mac that reshapes in place gets the measured pane before its Extend starts or while
            // extending, not the screen's landscape size sent at attach.
            if viewing, ScreenStart.publishesPane(sharing: on, mode: mode, extendFill: extendFill) { flushViewport() }
            // Off → on, not asked for here: Share Screen on the computer. Open the viewer (in front)
            // or say so in a notification.
            if !core.link.viaTailnet, let w = was, !w.bool("on"), on, !viewing, !startedByUs {
                autoOpened = true
                if UIApplication.shared.applicationState == .active { autoOpen = true }
                else { Notifier.shared.screen(core.host?.name ?? tr("Your computer")) }
            }
            if on && was?.bool("on") != true { waitForPicture() }
            if !on {
                if core.link.viaTailnet, was?.bool("on") == true {
                    startedByUs = false
                    cancelPictureTimeout()
                    host?.post(msg("stream.stop"))
                }
                retireViewerOffer()
                Notifier.shared.cancel("screen")
                if was?.bool("on") == true, !autoOpened { flushViewport() }
            }
            if wantStart { startIfNeeded() }
            applyKeyboard()
            core.changed()
        case "stream.input":
            inputOn = (m["on"] as? Bool) ?? true
            var policy = m
            policy.removeValue(forKey: "_viewer")
            policy.removeValue(forKey: "_embeddedOffer")
            inputPolicy = policy
            // Input off: the Mac released every key (Direct mac/ipc.js setStreamInput, Multi-device the grant
            // gone), so a held key's late release must not land after input is back on the same link and grant.
            // A new grant or picture epoch is the same: what the old one held is let go, never claimed held
            // for a session that never saw it (the Mac releases the replaced grant's keys itself).
            if !inputOn { heldKeys.removeAll() } else { heldKeys.retire(unless: keyOwner) }
            keyboard.dropPending()
            applyKeyboard() // input off or another grant: the keyboard closes
            host?.post(policy)
            if m.bool("refreshViewer"), viewing, viewerComputer == core.link.host?.id {
                retireViewerOffer()
                sendViewerPolicy(keepCapture: sharing)
            }
            core.changed()
        case "stream.info": lastInfo = m; host?.post(m)
        case "rtc.offer":
            guard let host, viewing, viewerComputer == core.link.host?.id, let link = core.link.sessionID else { return true }
            if core.link.viaTailnet {
                guard let viewer = embeddedViewer, viewer.session == link, m["_viewer"] as? UUID == viewer.id else { return true }
                waitForPicture()
            }
            retireViewerOffer()
            let session = m.int("session")
            guard session > 0 else { core.changed(); return true }
            var offer = m
            offer.removeValue(forKey: "_viewer")
            embeddedOffer = offer["_embeddedOffer"] as? String
            if let dial = offer.removeValue(forKey: "_netemDial") as? Int {
                guard core.link.netemElapsed(dial) != nil else { core.changed(); return true }
                netemOffer = (dial, session, DispatchTime.now().uptimeNanoseconds, false)
            }
            viewerGeneration = viewerGeneration % 0x7fffffff + 1
            offerCapture = (session, link)
            offer["viewerGeneration"] = viewerGeneration
            host.post(offer)
            core.changed()
        case "stream.stop":
            // Acknowledging the timeout's withdrawal must not erase its explanation.
            if core.link.viaTailnet && embeddedViewer == nil { return true }
            if let failed = m["_failedViewer"] as? UUID {
                if embeddedViewer?.id == failed { unavailable(tr("Unavailable over Tailscale")) }
                return true
            }
            if core.link.viaTailnet && sharing { waitForPicture() }
            retireViewerOffer()
            host?.post(m)
            core.changed()
        case "screen.pick.result":
            if viewing, m.int("request") == pendingDisplayRequest {
                displayNote = m.bool("ok") ? "" : tr("The screen didn’t change")
                core.changed()
            }
        case "screen.space.result":
            displayNote = m.bool("ok") ? "" : tr("Couldn’t change the desktop")
            refreshDesktops()
            core.changed()
        case "screen.desktops": break
        case "screen.textFocus":
            // Only the answer for our latest tap counts (never one without a number): it opens the keyboard now,
            // or settles whether the open keyboard is secure; a miss (`editable: false`, only when the tap asked)
            // closes a keyboard the Mac opened. No `editable` (an older Mac): a field.
            guard let token = m["focus"] as? Int else { return true }
            let editable = (m["editable"] as? NSNumber)?.boolValue != false
            if keyboard.answer(token, editable: editable, secure: m.bool("secure"), scope: typingScope, now: now,
                               allowed: autoKeyboard) {
                applyKeyboard()
                core.changed()
            }
        case "rtc.ice": host?.post(m)
        default: return false
        }
        return true
    }

    private func netemSample(_ sender: WebHost, _ sample: JSON) {
        guard host === sender, viewing, sharing, UIApplication.shared.applicationState == .active,
              var offer = netemOffer, sample.int("generation") == viewerGeneration,
              sample.int("session") == offer.session, let elapsed = core.link.netemElapsed(offer.dial) else { return }
        if sample.bool("first") {
            guard !offer.presented else { return }
            offer.presented = true
            netemOffer = offer
            let fromOffer = (DispatchTime.now().uptimeNanoseconds - offer.started) / 1_000_000
            NSLog("TwinDeskNetem first_presented_ms=%llu offer_to_presented_ms=%llu", elapsed, fromOffer)
        } else {
            let fps = sample.int("fps", -1), kbps = sample.int("kbps", -1), path = sample.str("path", max: 24)
            guard (-1...240).contains(fps), (-1...1_000_000).contains(kbps),
                  ["unverified", "bypass", "proxy-turn-tcp"].contains(path) else { return }
            NSLog("TwinDeskNetem receiver_fps=%d receiver_kbps=%d media_path=%@", fps, kbps, path)
        }
    }

    // ---- the keyboard (KeyProxy): a US key where one types the character, else the text itself ----

    func typeText(_ typed: String) {
        for event in SoftKeys.events(typed) {
            switch event {
            case .key(let code, let shift):
                // A soft key has no modifier flags of its own: it keeps the modifiers held (a hardware
                // Shift, Control...) and adds Shift for a shifted character only when it is not held.
                let soft = heldKeys.softMods(shift: shift)
                if soft.pressShift { key("ShiftLeft", true, mods: soft.mods) }
                key(code, true, mods: soft.mods); key(code, false)
                if soft.pressShift { key("ShiftLeft", false) }
            case .text(let typed):
                text(typed)
            }
        }
    }

    // Text no US key types (another alphabet, an accent, CJK, an emoji): the Mac types it as it is
    // (mac-helper Inject.type). Like a key-down it goes only while the keyboard is open for this grant,
    // and carries the same session and epoch, so the Mac accepts it for that viewer only.
    func text(_ typed: String) {
        guard let host else { return }
        let owner = keyOwner
        guard keyboardOpen, let owner else { return closeKeyboard() }
        var m = msg("in.text", ["text": typed])
        if let epoch = owner.inputEpoch {
            m["session"] = owner.session
            m["inputEpoch"] = epoch
        }
        if let embeddedOffer { m["_embeddedOffer"] = embeddedOffer }
        sendViewerInput(m, from: host)
    }

    // Whom a native key goes to: this link and the Mac's input grant (none without epochs).
    private var keyOwner: HeldKeys.Owner? {
        guard let link = core.link.sessionID else { return nil }
        let epoch = inputPolicy?["inputEpoch"] as? Int
        return HeldKeys.Owner(link: link, session: epoch == nil ? nil : inputPolicy?["session"] as? Int, inputEpoch: epoch)
    }

    // A key press goes to the Mac only while the keyboard is open for the picture showing now (Stop, a lost
    // picture, input off or another grant closes it); a release goes for a press that went, to the same grant
    // only, so no key stays held and none is released for another owner.
    // mods (key-downs): 1 Shift, 2 Control, 4 Option, 8 Command down here, so the computer lets go of one
    // whose key-up never came (a stuck Shift typed symbols for digits and made Enter Shift+Enter); nil = not known.
    func key(_ code: String, _ down: Bool, mods: Int? = nil) {
        guard let host else { return }
        let owner = keyOwner
        if down {
            guard keyboardOpen, let owner else { return closeKeyboard() }
            heldKeys.press(code, to: owner)
        } else if !heldKeys.release(code, to: owner) {
            return
        }
        var m = msg(down ? "in.kd" : "in.ku", ["code": code])
        if down, let mods { m["mods"] = mods }
        if let owner, let epoch = owner.inputEpoch {
            m["session"] = owner.session
            m["inputEpoch"] = epoch
        }
        if let embeddedOffer { m["_embeddedOffer"] = embeddedOffer }
        sendViewerInput(m, from: host)
    }

    func sendViewerInput(_ m: JSON, from sender: WebHost) {
        guard inputOn, host === sender, viewing, viewerComputer == core.link.host?.id,
              let linkSession = core.link.sessionID else { return }
        if let policy = inputPolicy, policy["inputEpoch"] != nil {
            guard let epoch = policy["inputEpoch"] as? Int, let session = policy["session"] as? Int,
                  m["inputEpoch"] as? Int == epoch, m["session"] as? Int == session else { return }
        }
        var out = m
        // A WebKit event queued on the previous picture must not acquire this one's grant.
        if core.link.viaTailnet || m["_embeddedOffer"] != nil {
            guard core.link.viaTailnet, let embeddedOffer, typingScope != nil,
                  out.removeValue(forKey: "_embeddedOffer") as? String == embeddedOffer else { return }
        }
        out.removeValue(forKey: "focus") // only this numbers a tap
        out.removeValue(forKey: "focusMiss")
        out.removeValue(forKey: "tap") // the page's mark of a deliberate tap stays on this side
        let before = keyboard.open
        if let n = keyboard.outgoing(m, scope: typingScope, now: now, allowed: autoKeyboard) {
            out["focus"] = n
            out["focusMiss"] = true // tell a miss too: a tap outside any field closes the keyboard the Mac opened
        }
        if keyboard.open != before { applyKeyboard(); core.changed() } // secure before the next key; an answer not yet shown dropped
        if core.link.viaTailnet { sendViewer(out) }
        else { core.link.send(out, session: linkSession) }
    }
}

// The computer's sound here (mac/audio.js m2w): accepted while the switch is on, played by
// audio.html in a hidden page.
final class PcSound: Feature {
    private var host: WebHost?
    private(set) var playing = false
    var on: Bool { core.store.flag("audio.in", false) }

    // Shared with the computer (PairSync "audio"): its Send this computer's sound follows.
    func set(_ v: Bool) { core.sync.set("audio", "in", v) }

    func sendPolicy() {
        core.send(msg("audio.policy", ["accept": on]))
        if !on { stop() }
    }

    override func onWelcome(_ host: Computer, _ m: JSON) { sendPolicy() }
    override func onClosed() { stop() }

    private func stop() {
        host?.destroy()
        host = nil
        if playing { playing = false; core.changed() }
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t.hasPrefix("audio."), m.str("dir") == "m2w" else { return false }
        switch t {
        case "audio.offer":
            guard on else { return true }
            let h = host ?? WebHost("audio.html", core: core)
            if host == nil { host = h; HiddenWeb.attach(h) }
            h.post(m)
            playing = true
            core.changed()
        case "audio.stop": stop()
        default: host?.post(m)
        }
        return true
    }
}

// Hardware keys as KeyboardEvent.code names (what in.kd/in.ku and remote.* carry). A typed
// character's key (or its text) is SoftKeys' (SoftKeys.swift).
enum Keys {
    // A hardware key's modifiers as in.kd's mods.
    static func mods(_ f: UIKeyModifierFlags) -> Int {
        (f.contains(.shift) ? 1 : 0) | (f.contains(.control) ? 2 : 0) | (f.contains(.alternate) ? 4 : 0) | (f.contains(.command) ? 8 : 0)
    }

    // Built once. A press then returns the same code string the US layout already uses.
    private static let letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".map { "Key\($0)" }
    private static let digits = (1...9).map { "Digit\($0)" }
    private static let functions = (1...12).map { "F\($0)" }

    // A hardware key (UIKeyboardHIDUsage) as its code.
    static func forHID(_ u: Int) -> String? {
        switch u {
        case 0x04...0x1D: return letters[u - 0x04]
        case 0x1E...0x26: return digits[u - 0x1E]
        case 0x27: return "Digit0"
        case 0x28: return "Enter"
        case 0x29: return "Escape"
        case 0x2A: return "Backspace"
        case 0x2B: return "Tab"
        case 0x2C: return "Space"
        case 0x2D: return "Minus"
        case 0x2E: return "Equal"
        case 0x2F: return "BracketLeft"
        case 0x30: return "BracketRight"
        case 0x31: return "Backslash"
        case 0x33: return "Semicolon"
        case 0x34: return "Quote"
        case 0x35: return "Backquote"
        case 0x36: return "Comma"
        case 0x37: return "Period"
        case 0x38: return "Slash"
        case 0x39: return "CapsLock"
        case 0x3A...0x45: return functions[u - 0x3A]
        case 0x49: return "Insert"
        case 0x4A: return "Home"
        case 0x4B: return "PageUp"
        case 0x4C: return "Delete"
        case 0x4D: return "End"
        case 0x4E: return "PageDown"
        case 0x4F: return "ArrowRight"
        case 0x50: return "ArrowLeft"
        case 0x51: return "ArrowDown"
        case 0x52: return "ArrowUp"
        case 0xE0: return "ControlLeft"
        case 0xE1: return "ShiftLeft"
        case 0xE2: return "AltLeft"
        case 0xE3: return "MetaLeft"
        case 0xE4: return "ControlRight"
        case 0xE5: return "ShiftRight"
        case 0xE6: return "AltRight"
        case 0xE7: return "MetaRight"
        default: return nil
        }
    }
}

// The soft keyboard for the viewer: a view that takes the typing (WebKit shows its keyboard only for
// a tap in the page) and hardware keys while it has them.
final class KeyProxy: UIView, UIKeyInput {
    var onText: (String) -> Void = { _ in }
    var onKey: (String, Bool, Int?) -> Void = { _, _, _ in }
    var onMods: () -> Int = { 0 } // the modifiers held where it types (HeldKeys.mods)
    var onResign: () -> Void = {}
    override var canBecomeFirstResponder: Bool { true }
    var hasText: Bool { true }
    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var keyboardType: UIKeyboardType = .asciiCapable
    var isSecureTextEntry = false // a Mac password field, or one not yet known (NativeKeyboard)

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onResign() }
        return resigned
    }

    func insertText(_ text: String) { onText(text) }
    func deleteBackward() { onKey("Backspace", true, onMods()); onKey("Backspace", false, nil) }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        var handled = false
        for p in presses { if let k = p.key, let c = Keys.forHID(k.keyCode.rawValue) { onKey(c, true, Keys.mods(k.modifierFlags)); handled = true } }
        if !handled { super.pressesBegan(presses, with: event) }
    }

    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        var handled = false
        for p in presses { if let k = p.key, let c = Keys.forHID(k.keyCode.rawValue) { onKey(c, false, nil); handled = true } }
        if !handled { super.pressesEnded(presses, with: event) }
    }

    override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) { pressesEnded(presses, with: event) }
}
