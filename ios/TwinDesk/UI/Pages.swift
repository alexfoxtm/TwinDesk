// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The feature pages: Receive screen (and its full-screen viewer), Share screen, Remote (and its
// full-screen pad), Notifications, Audio, Media, AirPlay & SMB, Shortcuts, About.
import SwiftUI
import Photos
import AVKit
import UIKit

// ---- Receive screen ----

struct ReceiveScreenView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        PageScroll(title: tr("Receive screen"), columnBreakpoint: 720) {
            if !core.connected { NeedsComputer(what: tr("its screen")) }
            Columns {
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "display", color: Page.receive.color, title: tr("{name}’s screen", ["name": core.host?.name ?? tr("The computer")]),
                               detail: statusLine)
                    Button { ui.cover = .viewer } label: { Label(tr("Show It Here"), systemImage: "play.rectangle.fill").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                    Text(tr("Mirror shows the computer’s screen. Extend uses this {device} as a second display, sized to fit. Switch modes from the bar at the top (tap the handle).", ["device": Device.word]))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()

                // The same setting as Share screen › Resolution on the computer (pair.sync "res"): either side changes both.
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Resolution")).font(.headline)
                    Picker(tr("Resolution"), selection: Binding<Int>(get: { _ = core.tick; return Int(core.sync.value("res")) ?? 1080 },
                                                                       set: { core.sync.setValue("res", $0 as Any) })) {
                        Text("1080p").tag(1080)
                        Text("1440p").tag(1440)
                        Text("4K").tag(2160)
                        Text(tr("Full")).tag(0)
                    }
                    .pickerStyle(.segmented)
                    Text(tr("The same as Share screen › Resolution on {name}", ["name": core.host?.name ?? tr("the computer")]))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()

                VStack(alignment: .leading, spacing: 12) {
                    if core.link.viaTailnet {
                        Text(tr("Over Tailscale, you can control the shared screen when the Mac allows input. Audio, camera and shared folders require a direct connection."))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if !core.link.viaTailnet || core.screen.embeddedInteractive {
                        Text(tr("Touch")).font(.headline)
                        Picker(tr("Touch"), selection: Binding(get: { core.screen.touchpad }, set: { core.screen.setOpt("screen.touchpad", $0) })) {
                            Text(tr("Touch screen")).tag(false)
                            Text(tr("Touchpad")).tag(true)
                        }
                        .pickerStyle(.segmented)
                        Text(core.screen.touchpad
                             ? tr("Slide to move the pointer, tap to click, touch and hold to right-click, and scroll with two fingers.")
                             : tr("The pointer follows your finger: tap to click, drag to drag, touch and hold to right-click, and scroll with two fingers."))
                            .font(.caption).foregroundStyle(.secondary)
                        Divider()
                        ToggleRow(title: tr("Apple Pencil as a pen"), detail: tr("Pressure, tilt and eraser, as a drawing tablet on the computer. When off, Apple Pencil acts as a mouse"), on: opt("screen.pen", true))
                        Divider()
                        ToggleRow(title: tr("Fast writing"), detail: tr("Lines reach the computer a little sooner but can lose points along the way. Leave off for smooth drawing and handwriting"), on: opt("screen.penFast", false))
                        Divider()
                    }
                    if !core.link.viaTailnet {
                        ToggleRow(title: tr("Play the computer’s sound"), detail: tr("Along with the screen"), on: opt("screen.sound", false))
                        Divider()
                    }
                    ToggleRow(title: tr("Smooth"), detail: tr("Smoother playback with about one frame of added delay"), on: opt("screen.smooth", false))
                }
                .glassCard()
            } right: {
                if !core.link.viaTailnet || core.screen.embeddedInteractive {
                    VStack(alignment: .leading, spacing: 10) {
                        CardHeader(symbol: "keyboard", color: Color(white: 0.45), title: tr("Keyboard and mouse"))
                        Text(tr("A keyboard, mouse or trackpad connected to this {device} controls the computer while its screen is shown. The Keyboard button in the bar opens the on-screen keyboard.", ["device": Device.word]))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .glassCard()
                }
                VStack(alignment: .leading, spacing: 10) {
                    CardHeader(symbol: "cable.connector", color: TDColor.good, title: tr("Best over USB"))
                    Text(tr("When connected by USB, the screen is sent over the cable instead of Wi-Fi."))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }

    private var statusLine: String {
        guard core.connected else { return tr("Not connected") }
        if core.screen.viewing { return tr("Showing on this {device}", ["device": Device.word]) }
        if core.screen.sharing { return core.screen.mode == "extend" ? tr("Sharing (Extend)") : tr("Sharing (Mirror)") }
        return core.screen.remote ? tr("Starts when opened") : tr("Start sharing on the computer")
    }

    private func opt(_ k: String, _ def: Bool) -> Binding<Bool> {
        Binding(get: { _ = core.tick; return core.store.flag(k, def) }, set: { core.screen.setOpt(k, $0) })
    }
}

// The computer's screen, full screen, with a small bar (tap the handle at the top).
struct ViewerScreen: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.duoHinge) private var hinge
    @Environment(\.displayScale) private var displayScale
    @State private var host: WebHost?
    @State private var bar = true
    @State private var seenOn = false
    @State private var hide: DispatchWorkItem?
    // The Dock (DockModel): hidden by default, opened by its handle or the bar's Displays & desktops.
    @State private var dock = DockModel.Visibility()
    // As the computers' phone windows and Android's side rail: Auto-rotate (off: held the way it is
    // now) and Screenshot (the picture, into Photos).
    @AppStorage("viewer.autoRotate") private var autoRotate = true
    @State private var note: String?

    var body: some View {
        GeometryReader { geometry in
            let whole = CGRect(origin: .zero, size: geometry.size)
            let safe = geometry.safeAreaInsets
            let panes = hinge.panes(in: geometry)
            // The status bar is hidden and the home indicator auto-hides, so top and bottom may
            // bleed. Leading and trailing stay inside their own insets: the vertical tab bar and
            // the island in landscape never cover the picture.
            let picture = panes?.picture ?? EdgeBleed.rect(in: geometry.size, safe: safe, bleed: [.top, .bottom])
            let controls = panes?.controls ?? whole
            let viewport = CGSize(width: (picture.width * displayScale).rounded(),
                                  height: (picture.height * displayScale).rounded())
            let folded = panes != nil
            let measurement = ViewportUpdate(size: viewport, foldAware: folded || hinge != .unknown)
            ZStack(alignment: .top) {
                Backdrop().environment(\.colorScheme, .dark).ignoresSafeArea()
                if let h = host { WebPageView(host: h).foldHitPane(picture) }
                if let n = note {
                    Text(n).font(.subheadline).foregroundStyle(.white).padding(.horizontal, 14).padding(.vertical, 8)
                        .background(.black.opacity(0.7), in: Capsule()).padding(.top, 80).transition(.opacity)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        .foldFrame(picture)
                        .allowsHitTesting(false)
                }
                if folded, core.screen.keyboardOpen, controls.minY > picture.minY {
                    // On Duo the software keyboard can occupy the entire lower display.
                    Button { core.screen.closeKeyboard() } label: {
                        Image(systemName: "keyboard.chevron.compact.down")
                            .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
                    }
                    .accessibilityLabel(tr("Hide keyboard"))
                    .padding(8)
                    .foldControls(picture, alignment: .bottomTrailing)
                }
                ZStack(alignment: .top) {
                    KeyProxyView(screen: core.screen).frame(width: 1, height: 1).opacity(0.01)
                    VStack(spacing: 0) {
                        Button { bar.toggle(); autoHide(folded) } label: {
                            Capsule().fill(Color.white.opacity(0.35)).frame(width: 72, height: 6)
                                .padding(.top, 6).frame(width: 132, height: 44, alignment: .top)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(tr("Controls"))
                        .accessibilityAddTraits(bar ? .isSelected : [])
                        if bar { barView(folded: folded, measurement: measurement).transition(.opacity) }
                    }
                }
                .foldControls(controls, alignment: .top)
                let items = dockItems
                if !items.isEmpty {
                    if dock.shown {
                        // Outside taps dismiss the Dock in either pane, leaving the hinge clear.
                        dockDismissRegion(panes?.picture ?? whole)
                        if let panes, panes.controls != panes.picture {
                            dockDismissRegion(panes.controls).accessibilityHidden(true)
                        }
                    }
                    MacDock(dock: $dock, items: items, note: core.screen.displayNote,
                            onDisplay: pickDockDisplay, onDesktop: pickDockDesktop)
                        .foldControls(controls, alignment: .bottom)
                }
            }
            .onChange(of: dock.shown) { open in
                if open { core.screen.closeKeyboard(); core.screen.refreshDesktops() }
            }
            .onAppear {
                let h = host ?? WebHost("viewer.html", core: core)
                host = h
                core.screen.attach(h, viewport: viewport, foldAware: measurement.foldAware)
                if !autoRotate { Orientation.lockAsNow() }
                autoHide(folded)
            }
            .onChange(of: folded) { now in
                if now { bar = true }
                autoHide(now)
            }
            .onChange(of: measurement) { next in
                if let h = host { core.screen.measureViewport(h, viewport: next.size, foldAware: next.foldAware) }
            }
            .task(id: measurement) {
                try? await Task.sleep(nanoseconds: 250_000_000)
                if !Task.isCancelled, let h = host { core.screen.publishViewport(h) }
            }
        }
        .ignoresSafeArea(.keyboard)
        .statusBarHidden(true)
        .persistentSystemOverlays(.hidden)
        .animation(.easeInOut(duration: 0.2), value: bar)
        .onDisappear {
            hide?.cancel()
            if let h = host { core.screen.detach(h); h.destroy() }
            host = nil
            if !autoRotate { Orientation.free() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in
            core.screen.dropTextFocus() // locked, or another app: a late answer opens nothing
        }
        .onChange(of: core.tick) { _ in
            // The keyboard (Screen.applyKeyboard) closes by itself with Stop, a lost picture or input off.
            if core.screen.sharing { seenOn = true }
            else if seenOn && core.screen.autoOpened && core.screen.state != nil { close() }
            if !core.connected { close() }
        }
    }

    private struct ViewportUpdate: Equatable {
        let size: CGSize
        let foldAware: Bool
    }

    private func barView(folded: Bool, measurement: ViewportUpdate) -> some View {
        let s = core.screen
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Text(core.host?.name ?? tr("Computer")).font(.subheadline.weight(.semibold)).padding(.leading, 6)
                Text(Transport.of(tailnet: core.link.viaTailnet, usb: core.link.wired,
                                  bluetooth: core.link.viaBle, ethernet: Discovery.ethernet(peer: core.link.address)).label).font(.caption2.weight(.semibold))
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background((core.link.wired ? TDColor.good.opacity(0.35) : Color.white.opacity(0.18)), in: RoundedRectangle(cornerRadius: 6))
                if s.remote {
                    ForEach(["mirror", "extend"].filter { s.modes.contains($0) }, id: \.self) { m in
                        barButton(m == "mirror" ? tr("Mirror") : tr("Extend"), selected: s.sharing && s.mode == m, folded: folded) {
                            if let h = host { s.measureViewport(h, viewport: measurement.size, foldAware: measurement.foldAware) }
                            s.pick(m)
                        }
                    }
                    if s.sharing { barButton(tr("Stop"), folded: folded) { s.control(share: false) } }
                }
                // How the picture sits when the display is not this pane's shape: Fill (pan to see the
                // rest) by default, Fit one tap away. In Extend on a Mac that shapes it, both are the same.
                if s.sharing && core.host?.os == "mac" {
                    ForEach(ScreenStart.scalePresets, id: \.self) { preset in
                        barButton(preset == "fill" ? tr("Fill") : preset == "fit" ? tr("Fit") : tr("Actual size"),
                                  selected: s.viewScale == preset, folded: folded) { s.setViewScale(preset) }
                    }
                }
                if !dockItems.isEmpty {
                    barButton(tr("Displays & desktops"), icon: "display", selected: dock.shown, folded: folded) {
                        s.closeKeyboard()
                        dock = dock.toggle(ProcessInfo.processInfo.systemUptime)
                    }
                }
                if !core.link.viaTailnet || s.keyboardAvailable {
                    barButton(s.touchpad ? tr("Touchpad") : tr("Touch"), icon: s.touchpad ? "rectangle.and.hand.point.up.left" : "hand.point.up", folded: folded) {
                        s.setOpt("screen.touchpad", !s.touchpad)
                    }
                }
                // While this viewer's picture shows and it may control the Mac (Screen.keyboardAvailable).
                if s.inputOn && s.keyboardAvailable {
                    barButton(tr("Keyboard"), icon: "keyboard", selected: s.keyboardOpen, folded: folded) { s.toggleKeyboard() }
                }
                barButton(tr("Auto-rotate"), icon: autoRotate ? "arrow.triangle.2.circlepath" : "lock.rotation", selected: autoRotate, folded: folded) {
                    autoRotate.toggle()
                    if autoRotate { Orientation.free() } else { Orientation.lockAsNow() }
                }
                barButton(tr("Screenshot"), icon: "camera.viewfinder", folded: folded) { shot() }
                barButton(tr("Close"), icon: "xmark", folded: folded) { s.end(); close() }
            }
            .padding(.horizontal, 6).padding(.vertical, 5)
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(.ultraThinMaterial, in: Capsule())
        .environment(\.colorScheme, .dark)
        .padding(.horizontal, 12)
        .frame(maxWidth: 720)
    }

    // The Dock's tiles while this Mac shares its screen (displays, then the viewed display's desktops).
    private var dockItems: [DockModel.Item] {
        let s = core.screen
        guard s.sharing, !s.displays.isEmpty else { return [] }
        return DockModel.items(displays: s.displays, viewing: s.viewedDisplay, sharing: s.sharing,
                               canSwitchDesktop: { s.canSwitchDesktop($0) })
    }

    private func pickDockDisplay(_ tile: DockModel.DisplayTile) {
        if let d = core.screen.displays.first(where: { $0.selectionId == tile.selectionId }) { core.screen.pickDisplay(d) }
    }

    private func pickDockDesktop(_ tile: DockModel.DesktopTile) {
        if let d = core.screen.displays.first(where: { $0.id == tile.displayId }) { core.screen.pickDesktop(d, index: tile.index) }
    }

    private func barButton(_ title: String, icon: String? = nil, selected: Bool = false, folded: Bool, _ run: @escaping () -> Void) -> some View {
        Button { run(); autoHide(folded) } label: {
            Group {
                if let icon {
                    let label = Label(title, systemImage: icon)
                    if hinge == .closed { label.labelStyle(.iconOnly) } else { label }
                } else {
                    Text(title)
                }
            }
            .font(.subheadline)
            .padding(.horizontal, 10)
            .frame(minWidth: 44, minHeight: 44)
            .background(selected ? TDColor.accent.opacity(0.6) : Color.clear, in: Capsule())
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func dockDismissRegion(_ rect: CGRect) -> some View {
        Button { dock = dock.outside() } label: { Color.clear.contentShape(Rectangle()) }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Hide Dock"))
            .foldHitPane(rect)
    }

    private func autoHide(_ folded: Bool) {
        hide?.cancel()
        guard !folded else { return }
        let w = DispatchWorkItem { bar = false }
        hide = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: w)
    }

    private func close() { if ui.cover == .viewer { ui.cover = nil } }

    // The picture as the page shows it: the video drawn into a canvas there (a snapshot of the web
    // view leaves a video black), into Photos.
    private func shot() {
        guard let h = host else { return }
        let js = """
        const v = document.getElementById('video');
        if (!v || !v.videoWidth) return '';
        const c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0);
        return c.toDataURL('image/png');
        """
        h.view.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
            guard case .success(let any) = r, let url = any as? String, let comma = url.firstIndex(of: ","),
                  let data = Data(base64Encoded: String(url[url.index(after: comma)...])), let img = UIImage(data: data) else {
                return show(tr("Couldn’t take the screenshot"))
            }
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { st in
                guard st == .authorized || st == .limited else { return DispatchQueue.main.async { show(tr("Allow TwinDesk to add photos in Settings")) } }
                PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest.creationRequestForAsset(from: img) }) { ok, _ in
                    DispatchQueue.main.async { show(ok ? tr("Screenshot saved in Photos") : tr("Couldn’t take the screenshot")) }
                }
            }
        }
    }

    private func show(_ text: String) {
        withAnimation { note = text }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { withAnimation { if note == text { note = nil } } }
    }
}

// The on-screen keyboard for the viewer (KeyProxy takes what's typed). Whether it is open, and secure, is
// Screen's (NativeKeyboard): Screen.applyKeyboard puts KeyProxy in that state as soon as it changes.
struct KeyProxyView: UIViewRepresentable {
    let screen: Screen

    func makeUIView(context: Context) -> KeyProxy {
        let v = KeyProxy()
        let s = screen
        v.onText = { [weak s] t in s?.typeText(t) }
        v.onKey = { [weak s] c, down, mods in s?.key(c, down, mods: mods) }
        v.onMods = { [weak s] in s?.heldMods ?? 0 }
        v.onResign = { [weak s] in s?.keyboardResigned() }
        s.keyProxy = v
        return v
    }

    func updateUIView(_ v: KeyProxy, context: Context) {
        let s = screen
        DispatchQueue.main.async { [weak s] in s?.applyKeyboard() }
    }
}

// ---- Share screen ----

struct ShareScreenView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Share screen")) {
            if !core.connected { NeedsComputer(what: tr("Share Screen")) }
            Columns {
                ShareScreenCard()
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("How it works")).font(.headline)
                    Text(tr("Like presenting in a video call: this {device}’s entire screen appears in a window on {name} until you stop sharing (the red indicator at the top, or Control Center).", ["device": Device.word, "name": core.host?.name ?? tr("the computer")]))
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text(tr("iOS asks each time. Select TwinDesk, then tap Start Broadcast.")).font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayvideo", color: Page.airplay.color, title: tr("Or Screen Mirroring"), detail: tr("Using AirPlay from Control Center"))
                    Text(tr("If Share Screen doesn’t start, use AirPlay instead. Show screen on {name} turns on its AirPlay receiver. Then:", ["name": core.host?.name ?? tr("the computer")]))
                        .font(.caption).foregroundStyle(.secondary)
                    MirrorGuide(target: core.mirror.airplayName)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
                if core.connected && core.host?.os == "mac" { // only a Mac takes the screen over the cable
                    VStack(alignment: .leading, spacing: 10) {
                        CardHeader(symbol: "cable.connector", color: TDColor.good, title: tr("Over USB with a Mac"), detail: tr("Starts automatically"))
                        Text(tr("When connected to a Mac by USB, the {device} window on the Mac shows this screen at 60 frames per second without Share Screen. Tap Trust when this {device} asks.", ["device": Device.word]))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .glassCard()
                }
            }
        }
    }
}

// ---- Remote ----

struct RemoteView: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI

    var body: some View {
        PageScroll(title: tr("Remote")) {
            if !core.connected { NeedsComputer(what: tr("the Remote")) }
            Columns {
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "hand.point.up.left.fill", color: Page.remote.color, title: tr("Touchpad and keyboard"),
                               detail: tr("Control the pointer, click, scroll and type on {name}", ["name": core.host?.name ?? tr("the computer")]))
                    Button { ui.cover = .remote("pad") } label: { Label(tr("Open Touchpad"), systemImage: "rectangle.and.hand.point.up.left.fill").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "gamecontroller.fill", color: Page.remote.color, title: tr("Gamepad"),
                               detail: tr("Sticks and buttons mapped to the computer’s keys, or a virtual controller on Windows and Linux (Remote › Real gamepad)"))
                    Button { ui.cover = .remote("gamepad") } label: { Label(tr("Open Gamepad"), systemImage: "gamecontroller").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                    Text(tr("To customize the layout, use Edit in the gamepad to move, resize, hide or add controls, and Keys to assign what each one presses."))
                        .font(.caption).foregroundStyle(.secondary)
                        // The card's height left over after its button can be short: wrap, not clip.
                        .fixedSize(horizontal: false, vertical: true)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "mic.fill", color: Color(red: 1, green: 0.27, blue: 0.4), title: tr("Voice typing"),
                               detail: tr("Speak with Dictation (the keyboard’s microphone): each word is typed on {name} as it appears, and fixes are typed there too", ["name": core.host?.name ?? tr("the computer")]))
                    Button { ui.cover = .remote("voice") } label: { Label(tr("Open Voice typing"), systemImage: "mic").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "dot.radiowaves.forward", color: Color(red: 0.19, green: 0.69, blue: 0.78), title: tr("Air mouse"),
                               detail: tr("Hold the screen and point the {device}: the pointer follows as you turn it. Tap to click, hold Left click to drag, and slide the strip to scroll.", ["device": Device.word]))
                    Button { ui.cover = .remote("air") } label: { Label(tr("Open Air mouse"), systemImage: "dot.radiowaves.forward").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 14) {
                    CardHeader(symbol: "play.rectangle.on.rectangle.fill", color: .orange, title: tr("Presentation"),
                               detail: tr("A slide clicker for PowerPoint, Keynote, Google Slides and PDFs: Next and Previous, Start, Black screen, and Hold to point, which moves the pointer as you turn the {device}.", ["device": Device.word]))
                    Button { ui.cover = .remote("present") } label: { Label(tr("Open Presentation"), systemImage: "play.rectangle").frame(maxWidth: .infinity) }
                        .primaryButton().controlSize(.large).disabled(!core.connected)
                }
                .glassCard()
                if let a = core.remote.allowed, !a, !core.remote.why.isEmpty {
                    Label(core.remote.why, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(TDColor.warn).glassCard()
                }
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Touchpad")).font(.headline)
                    HStack {
                        Text(tr("Speed"))
                        Slider(value: Binding(get: { core.remote.speed }, set: { core.remote.setSpeed($0) }), in: 0.3...3)
                    }
                    Divider()
                    ToggleRow(title: tr("Tap to click"), detail: tr("A quick tap performs a left click"), on: Binding(get: { _ = core.tick; return core.remote.tapClick }, set: { core.remote.setTapClick($0) }))
                    Divider()
                    ToggleRow(title: tr("Reverse touchpad scrolling"), detail: tr("Scroll the other way: fingers down scroll down, as a mouse wheel"), on: Binding(get: { _ = core.tick; return core.remote.flipScroll }, set: { core.remote.setFlipScroll($0) }))
                    Divider()
                    ToggleRow(title: tr("Smooth pointer"), detail: tr("Smoother pointer movement with about one frame of added delay"), on: Binding(get: { _ = core.tick; return core.remote.smooth }, set: { core.remote.setSmooth($0) }))
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "gamecontroller", color: Color(red: 0.2, green: 0.7, blue: 0.4), title: tr("Game controller"),
                               detail: core.remote.controllerName.map { tr("{name} connected", ["name": $0]) } ?? tr("Pair a controller in Settings › Bluetooth"))
                    ToggleRow(title: tr("Use on the computer"), detail: tr("An Xbox, PlayStation or MFi controller connected to this {device} works on the computer, as a controller when Real gamepad is on there, otherwise as the gamepad’s keys", ["device": Device.word]),
                              on: Binding(get: { _ = core.tick; return core.remote.controllerOn }, set: { core.remote.setControllerOn($0) }))
                }
                .glassCard()
            }
        }
    }
}

// The Remote page itself, full screen.
struct RemoteScreen: View {
    @EnvironmentObject var core: Core
    @EnvironmentObject var ui: AppUI
    @Environment(\.duoHinge) private var hinge
    let mode: String
    @State private var host: WebHost?

    var body: some View {
        GeometryReader { geometry in
            let available = remotePane(mode, hinge: hinge, geometry: geometry)
            ZStack {
                Backdrop().environment(\.colorScheme, .dark).ignoresSafeArea()
                // The same WebView keeps its focus and input state as it moves below
                // a tabletop hinge, up when the keyboard shrinks that pane, or into
                // the cover display's safe area.
                if let h = host { WebPageView(host: h).foldFrame(available) }
            }
        }
        .statusBarHidden(mode != "voice")
        .persistentSystemOverlays(mode == "voice" ? .automatic : .hidden)
        .onAppear {
            let h = host ?? WebHost("remote.html", core: core)
            host = h
            h.onEvent = { ev, _ in
                switch ev {
                case "close": ui.cover = nil
                case "rotate": Orientation.toggle()
                case "padReset": core.remote.resetPad()
                default: break
                }
            }
            core.remote.attach(h, mode: mode)
            if mode == "gamepad" { Orientation.landscape() }
            Awake.hold("remote", true)
        }
        .onDisappear {
            if let h = host { core.remote.detach(h); h.destroy() }
            host = nil
            Orientation.free()
            Awake.hold("remote", false)
        }
    }
}

// remote.css, in points. Voice: toolbar 48, padding 12 and 16, card 140, gap 12, keys 48.
// Touchpad: toolbar 48, padding 12 and 16, keys 40, two gaps of 8, pad 120, clicks 64.
private func remoteControlsMinimum(_ mode: String) -> CGFloat? {
    switch mode {
    case "voice": return 48 + 12 + 140 + 12 + 48 + 16
    case "pad": return 48 + 12 + 40 + 8 + 120 + 8 + 64 + 16
    default: return nil
    }
}

private func remotePane(_ mode: String, hinge: DuoHinge, geometry: GeometryProxy) -> CGRect {
    let safe = geometry.safeAreaInsets
    let full = CGRect(origin: .zero, size: geometry.size)
    let bleed = EdgeBleed.rect(in: geometry.size, safe: safe, bleed: [.top, .bottom])
    // Voice stays inside the safe area. A known hinge, including the cover, does too.
    // Old iOS reports no hinge: the touchpad still bleeds above and below, but never under a side bar.
    let fallback = mode == "voice" || hinge != .unknown ? full : bleed
    guard let panes = hinge.panes(in: geometry) else { return fallback }
    // Gamepad, air, and present are not the voice card or the touchpad stack.
    // A vertical hinge is the same height on both sides, so the page stays there.
    guard let minimum = remoteControlsMinimum(mode), panes.controls.minY > panes.picture.minY else {
        return panes.controls
    }
    // GeometryReader already lays out inside the keyboard safe area.
    let lowerHeight = panes.controls.height
    return lowerHeight < minimum && panes.picture.height > lowerHeight ? panes.picture : panes.controls
}

// The screen kept on while any of these asks for it (the viewer, the camera, the Remote, the Deck
// and its page): one closing no longer lets the phone sleep under another still open.
enum Awake {
    private static var by = Set<String>()
    static func hold(_ who: String, _ on: Bool) {
        if on { by.insert(who) } else { by.remove(who) }
        UIApplication.shared.isIdleTimerDisabled = !by.isEmpty
    }
}

// The window held sideways (the gamepad, the touchpad's Rotate) and back.
enum Orientation {
    // The scene in front, then any: a fold can leave one scene and another in the list.
    static var scene: UIWindowScene? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    }

    static func landscape() { request(.landscape) }
    static func portrait() { request(.portrait) }
    // The app's declared orientations: the iPad's own list is resolved by Bundle, so no idiom check.
    static let freeMask: UIInterfaceOrientationMask = freeBits == 0 ? .allButUpsideDown : UIInterfaceOrientationMask(rawValue: freeBits)
    static var freeBits: UInt { OrientationAsk<UIInterfaceOrientationMask>.maskBits(Bundle.main.object(forInfoDictionaryKey: "UISupportedInterfaceOrientations") as? [String] ?? []) }
    static func free() { request(freeMask) }
    // Held the way it is now (the viewer's Auto-rotate off).
    static func lockAsNow() { request(WindowShape.isWide(size) ? .landscape : .portrait) }
    // The window's size as it is now: the full Deck waits on it to turn before drawing its tiles.
    static var size: CGSize { scene?.keyWindow?.bounds.size ?? scene?.coordinateSpace.bounds.size ?? .zero }
    // The window's pixels, for a policy that asks the computer to stream at this device's size:
    // its points times its display scale, then the scene's own screen. No scene: zero.
    static var pixels: CGSize {
        guard let s = scene else { return .zero }
        if let w = s.keyWindow { return CGSize(width: w.bounds.width * w.traitCollection.displayScale,
                                              height: w.bounds.height * w.traitCollection.displayScale) }
        return s.screen.nativeBounds.size
    }
    // The app's allowed orientations (AppDelegate): what was last asked for. A window that refused
    // a turn puts this back, so it is never an orientation the window did not take.
    static var mask: UIInterfaceOrientationMask { ask.mask }
    // How many turns a window has refused: a page waiting on one stops when this moves.
    static var refusals: Int { ask.refusals }
    // The explicit generic is required: a shorthand member alone left it uninferable (build 173).
    private static var ask = OrientationAsk<UIInterfaceOrientationMask>(mask: freeMask)
    static func toggle() {
        let land = WindowShape.isWide(size)
        request(land ? .portrait : .landscape)
    }

    // The allowed orientations change first (AppDelegate reads `mask`, every controller up the
    // chain, the full-screen Deck's included, is told), then the window turns and is laid out again
    // at its new size: with Portrait Orientation Lock on, a turn alone left the page drawn at the old
    // size, scaled, or cut in half.
    private static func request(_ want: UIInterfaceOrientationMask) {
        guard let s = scene else { _ = ask.begin(want); return }
        _ = ask.begin(want)
        for w in s.windows { controllers(w).forEach { $0.setNeedsUpdateOfSupportedInterfaceOrientations() } }
        // Only a mask that leaves out where the window is asks it to turn; otherwise this is
        // just what a later rotation may do.
        let now: UIInterfaceOrientationMask = WindowShape.isWide(size) ? .landscape : .portrait
        if !want.contains(now) {
            s.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { _ in
                // The window has not turned yet: its size still reads as it did before the ask.
                let now: UIInterfaceOrientationMask = WindowShape.isWide(size) ? .landscape : .portrait
                // A newer ask owns the answer, and a window that turned anyway stands.
                guard ask.mask == want, !want.contains(now) else { return }
                // Stage Manager and Split View can refuse the turn. Allow where the window is,
                // and count it so a page waiting on the turn stops instead of holding for 1.5 s.
                guard ask.finish(refused: true, showing: now) != nil else { return }
                for w in s.windows { controllers(w).forEach { $0.setNeedsUpdateOfSupportedInterfaceOrientations() } }
                relayout()
            }
        }
        relayout()
    }

    // Back in the app (Portrait Orientation Lock may have turned it upright meanwhile): as asked again.
    static func reapply() {
        if mask != freeMask { request(mask) } else { relayout() }
    }

    private static func controllers(_ w: UIWindow) -> [UIViewController] {
        var out: [UIViewController] = [], vc = w.rootViewController
        while let v = vc { out.append(v); out.append(contentsOf: v.children); vc = v.presentedViewController }
        return out
    }

    // The window and each page on it sized to the scene as it is now, during and after the turn.
    private static func relayout() {
        for delay in [0.05, 0.35, 0.8] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard let s = scene else { return }
                let b = s.coordinateSpace.bounds
                for w in s.windows where !w.isHidden {
                    if w.frame.size != b.size { w.frame = b }
                    for vc in controllers(w) where vc.presentingViewController != nil || vc === w.rootViewController {
                        if let v = vc.view, vc.modalPresentationStyle == .fullScreen || vc.modalPresentationStyle == .overFullScreen || vc === w.rootViewController,
                           v.frame.size != w.bounds.size { v.frame = w.bounds }
                        vc.view?.setNeedsLayout()
                    }
                    w.layoutIfNeeded()
                }
            }
        }
    }
}

// ---- Notifications ----

struct NotificationsView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Notifications")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "bell.badge.fill", color: Page.notifications.color, title: tr("The computer’s notifications"),
                               detail: core.notifs.shown > 0 ? tr("{shown} shown this session", ["shown": core.notifs.shown]) : nil)
                    ToggleRow(title: tr("Show notifications"), detail: tr("Messages, mail and reminders from {name}, while connected", ["name": core.host?.name ?? tr("the computer")]),
                              on: Binding(get: { _ = core.tick; return core.sync.get("notifs", "in") }, set: { core.sync.set("notifs", "in", $0) }))
                    if core.connected {
                        ToggleRow(title: tr("Task alerts"), detail: tr("Receive completion alerts for tasks you start on {name}.", ["name": core.host?.name ?? tr("the computer")]),
                                  on: Binding(get: { _ = core.tick; return core.taskAlerts.enabled(core.link.host) }, set: { core.taskAlerts.setEnabled($0) }))
                    }
                    if core.laptopPower.canOffer(core.host) {
                        // The row is bound to the pair and route it shows, so a host switch behind
                        // the page cannot make this toggle write another Mac's consent.
                        let shown = core.host
                        let shownRoute = core.link.fileRoute()
                        // Available now: connected to this Mac and it advertised the battery. A
                        // saved choice can still be revoked when only the consent is left.
                        let live = core.connected && core.link.host?.id == shown?.id && core.laptopPower.supported
                        let moduleOn = Modules.isOn(.notifications, core.store)
                        ToggleRow(title: tr("Low laptop battery"),
                                  detail: !moduleOn ? tr("Notifications are off. The saved choice stays until you turn it off here.")
                                      : live ? tr("Alerts once at 20% or below while connected to {name}. It arms again at 25%.", ["name": shown?.name ?? tr("the computer")])
                                      : tr("Saved for {name}. Alerts only while connected.", ["name": shown?.name ?? tr("the computer")]),
                                  on: Binding(get: { _ = core.tick; return core.laptopPower.savedChoice(shown) },
                                              set: { core.laptopPower.setEnabled($0, host: shown, route: shownRoute) }))
                        Text(tr("Needs a live connection: iOS may delay it on an idle link, and it can’t arrive while TwinDesk is suspended."))
                            .font(.caption).foregroundStyle(.secondary)
                        if core.laptopPower.permissionChecked && !core.laptopPower.osAllowed {
                            Text(tr("Allow notifications for TwinDesk in Settings to get this alert."))
                                .font(.caption).foregroundStyle(TDColor.warn)
                        } else if core.laptopPower.permissionChecked && !core.laptopPower.osSound {
                            Text(tr("TwinDesk may show this alert without sound: allow Sounds in Settings to hear it too."))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Button(tr("Notification Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                        .secondaryButton()
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 10) {
                    CardHeader(symbol: "iphone", color: Color(white: 0.45), title: tr("This {device}’s notifications", ["device": Device.word]))
                    Text(tr("iOS lets no app read other apps’ notifications, so they can’t go to the computer from TwinDesk."))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
                // History (HistoryView.swift), and the computer's notifications shown here.
                SectionTitle(text: tr("History"))
                HistoryCard(what: "notifs")
                RecentNotifs()
            }
        }
        .onAppear { core.laptopPower.refresh() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in core.laptopPower.refresh() }
    }
}

// ---- Audio ----

struct AudioView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Audio")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "speaker.wave.2.fill", color: Page.audio.color, title: tr("The computer’s sound here"),
                               detail: core.sound.playing ? tr("Playing") : nil)
                    ToggleRow(title: tr("Play {name}’s sound on this {device}", ["name": core.host?.name ?? tr("the computer"), "device": Device.word]), detail: tr("Turns on Send this computer’s sound on the computer too"),
                              on: Binding(get: { _ = core.tick; return core.sound.on }, set: { core.sound.set($0) }))
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayaudio", color: Page.airplay.color, title: tr("This {device}’s sound on the computer", ["device": Device.word]),
                               detail: tr("Via AirPlay: TwinDesk on the computer acts as an AirPlay receiver"))
                    HStack {
                        RoutePicker().frame(width: 44, height: 44)
                        Text(tr("Select {name} here, in Control Center or from any app’s AirPlay button.", ["name": core.host?.name ?? tr("the computer")])).font(.caption).foregroundStyle(.secondary)
                    }
                    Text(tr("While Share Screen is on, app audio is included with the screen.")).font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "mic.fill", color: Page.audio.color, title: tr("Microphone"),
                               detail: core.mic.running ? tr("Live on {name}", ["name": core.host?.name ?? tr("the computer")]) : nil)
                    ToggleRow(title: tr("Use this {device}’s microphone on {name}", ["device": Device.word, "name": core.host?.name ?? tr("the computer")]),
                              detail: micDetail,
                              on: Binding(get: { _ = core.tick; return core.sync.get("mic", "out") }, set: { core.sync.set("mic", "out", $0) }))
                        .disabled(!core.connected)
                }
                .glassCard()
            }
        }
    }
}

extension AudioView {
    private var micDetail: String {
        if core.mic.running { return tr("Calls and recordings on {name} hear this {device}. TwinDesk keeps it on in the background (the orange dot)", ["name": core.host?.name ?? tr("the computer"), "device": Device.word]) }
        switch core.host?.os {
        case "linux": return tr("Apps there pick “TwinDesk Microphone”")
        default: return tr("Apps there pick it through a virtual audio cable (BlackHole on a Mac, VB-CABLE on Windows)")
        }
    }
}

// iOS's AirPlay button.
struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        // The card behind it is light in light appearance and dark in dark: the glyph follows the
        // label color, so a fixed white would vanish on the light card (issue #209).
        v.tintColor = UIColor(TDColor.text)
        v.activeTintColor = UIColor(TDColor.accent)
        v.prioritizesVideoDevices = false
        return v
    }
    func updateUIView(_ v: AVRoutePickerView, context: Context) {}
}

// ---- Media ----

struct MediaView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        PageScroll(title: tr("Media")) {
            if !core.connected { NeedsComputer(what: tr("its media")) }
            Columns {
                VStack(spacing: 16) {
                    Artwork(image: core.media.art, size: core.media.art == nil ? 96 : 180)
                    VStack(spacing: 4) {
                        Text(core.media.now?.title ?? tr("Nothing playing")).font(.title3.bold()).multilineTextAlignment(.center)
                        Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    HStack(spacing: 44) {
                        Button { core.media.ctl("prev") } label: { Image(systemName: "backward.fill").font(.title).frame(minWidth: 44, minHeight: 44) }
                            .accessibilityLabel(tr("Previous"))
                        Button { core.media.ctl("toggle") } label: { Image(systemName: core.media.now?.playing == true ? "pause.fill" : "play.fill").font(.system(size: 44)).frame(minWidth: 44, minHeight: 44) }
                            .accessibilityLabel(tr(core.media.now?.playing == true ? "Pause" : "Play"))
                        Button { core.media.ctl("next") } label: { Image(systemName: "forward.fill").font(.title).frame(minWidth: 44, minHeight: 44) }
                            .accessibilityLabel(tr("Next track"))
                    }
                    .buttonStyle(.plain)
                    .disabled(!core.connected)
                    if core.dev.can.contains(.volume) {
                        HStack(spacing: 10) {
                            Image(systemName: "speaker.fill").foregroundStyle(.secondary).accessibilityHidden(true)
                            Slider(value: Binding(get: { core.dev.volume ?? 0.5 }, set: { core.dev.setVolume($0) }), in: 0...1)
                                .accessibilityLabel(tr("Sound"))
                            Image(systemName: "speaker.wave.3.fill").foregroundStyle(.secondary).accessibilityHidden(true)
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    ToggleRow(title: tr("On the Lock Screen"), detail: tr("Media playing on the computer, with controls in Control Center and on the Lock Screen. This {device}’s own audio pauses while it’s shown, as iOS shows one app at a time.", ["device": Device.word]),
                              on: Binding(get: { _ = core.tick; return core.media.lockScreen }, set: { core.media.setLockScreen($0) }))
                    Text(tr("On a Mac: any app in its Now Playing, YouTube in a browser too. Windows: any app in its media controls. Linux: any MPRIS player.")).font(.caption).foregroundStyle(.secondary)
                }
                .glassCard()
            }
        }
        .onAppear { core.media.page(true) }
        .onDisappear { core.media.page(false) }
    }

    private var subtitle: String {
        guard let n = core.media.now else { return tr("On {name}", ["name": core.host?.name ?? tr("the computer")]) }
        return [n.artist, n.album, n.app].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

// ---- AirPlay & SMB ----

struct AirPlayView: View {
    @EnvironmentObject var core: Core
    @State private var copied = false

    var body: some View {
        PageScroll(title: tr("AirPlay & SMB")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "airplayvideo", color: Page.airplay.color, title: tr("AirPlay to the computer"),
                               detail: tr("TwinDesk on the computer acts as an AirPlay receiver. No extra app is required"))
                    step(1, tr("Turn on AirPlay in TwinDesk’s AirPlay & SMB page on {name}.", ["name": core.host?.name ?? tr("the computer")]))
                    step(2, tr("To mirror this screen, open Control Center, tap Screen Mirroring and select {name}.", ["name": core.host?.name ?? tr("the computer")]))
                    step(3, tr("For a video or audio only, tap AirPlay in the app (Photos, Safari, Music, YouTube) and select the computer."))
                    HStack {
                        RoutePicker().frame(width: 44, height: 44)
                        Text(tr("Audio only")).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .glassCard()
            } right: {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "externaldrive.connected.to.line.below.fill", color: TDColor.accent, title: tr("The computer’s folder in Files"),
                               detail: core.smb.offer != nil ? tr("Shared over SMB") : tr("Not shared"))
                    if let o = core.smb.offer {
                        info(tr("Server"), core.smb.url?.absoluteString ?? "smb://\(o.address)/\(o.share)")
                        info(tr("Name"), o.user)
                        HStack {
                            info(tr("Password"), String(repeating: "•", count: min(12, o.password.count)))
                            Spacer()
                            Button(copied ? tr("Copied") : tr("Copy")) { core.clip.write(o.password); copied = true }.secondaryButton().controlSize(.small)
                        }
                        Button { core.smb.connectInFiles() } label: { Label(tr("Connect in Files"), systemImage: "folder.badge.plus").frame(maxWidth: .infinity) }
                            .primaryButton()
                        Text(tr("Files opens Connect to Server with the address filled in. Choose Connect, then Registered User, enter the name above and paste the password. The folder then appears under Shared in Files and in every app’s file picker."))
                            .font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text(tr("Turn on Share a folder in the AirPlay & SMB page of TwinDesk on {name}. Its address, user name and password then appear here.", ["name": core.host?.name ?? tr("the computer")]))
                            .font(.caption).foregroundStyle(.secondary)
                        Text(tr("Other SMB shares can be added the same way: Files › ··· › Connect to Server.")).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .glassCard()
            }
        }
    }

    private func step(_ n: Int, _ t: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text("\(n)").font(.caption.bold()).frame(width: 22, height: 22).background(Page.airplay.color.opacity(0.3), in: Circle())
            Text(t).font(.subheadline)
        }
    }

    private func info(_ k: String, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(k).font(.caption2).foregroundStyle(.secondary)
            Text(v).font(.subheadline.monospaced()).textSelection(.enabled)
        }
    }
}

// ---- Shortcuts ----

struct ShortcutsView: View {
    var body: some View {
        PageScroll(title: tr("Shortcuts")) {
            Columns {
                VStack(alignment: .leading, spacing: 12) {
                    CardHeader(symbol: "square.stack.3d.up.fill", color: Page.shortcuts.color, title: tr("TwinDesk’s actions"),
                               detail: tr("In the Shortcuts app, and for Siri, Back Tap and the Action button"))
                    ForEach(Self.actions.indices, id: \.self) { i in
                        let a = Self.actions[i]
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: a.2).frame(width: 24).foregroundStyle(Page.shortcuts.color).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(a.0).font(.subheadline.weight(.semibold))
                                Text(a.1).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button(tr("Open Shortcuts")) { if let u = URL(string: "shortcuts://") { UIApplication.shared.open(u) } }.secondaryButton()
                }
                .glassCard()
            } right: {
                if Device.supportsBackTap { BackTapCard() }
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("Share sheet")).font(.headline)
                    Text(tr("Send to Computer is available in the Share sheet of every app, for photos, files, links and text."))
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }

    static let actions: [(String, String, String)] = [
        (tr("Send Clipboard to Computer"), tr("Copies this {device}’s clipboard to the computer", ["device": Device.word]), "doc.on.clipboard"),
        (tr("Send Clipboard in Background"), tr("The same without opening TwinDesk, after Get Clipboard in a shortcut"), "doc.on.clipboard.fill"),
        (tr("Send Files to Computer"), tr("Sends photos or files to the computer’s Downloads folder"), "square.and.arrow.up"),
        (tr("Save Files Copied on Computer"), tr("Saves files copied on the computer (⌃⌥C) to Files › TwinDesk"), "square.and.arrow.down"),
        (tr("Show Computer’s Screen"), tr("Opens the computer’s screen in full screen"), "display"),
        (tr("Play or Pause on Computer"), tr("Toggles media playback on the computer"), "playpause"),
        (tr("Lock Computer"), tr("Locks the computer’s screen"), "lock"),
        (tr("Connect to Computer"), tr("Connects to the last computer"), "link"),
    ]
}

// iOS doesn't expose the Back Tap setting. Show the shortcut result after copying a test line.
struct BackTapCard: View {
    @EnvironmentObject var core: Core
    @State private var testedAt: Date?

    var body: some View {
        let _ = core.tick
        let run = ClipRun.last.flatMap { r in testedAt.map { r.at >= $0 } == true ? r : nil }
        VStack(alignment: .leading, spacing: 12) {
            CardHeader(symbol: "hand.tap.fill", color: Page.shortcuts.color, title: tr("Back Tap"),
                       detail: tr("Copy, double-tap the back of the {device}, and it’s on the computer", ["device": Device.word]))
            Text(tr("Settings › Accessibility › Touch › Back Tap › Double Tap › Send Clipboard to Computer. Copy something, then double-tap the back of the {device} to send it.", ["device": Device.word]))
                .font(.caption).foregroundStyle(.secondary)
            Text(tr("To send without opening TwinDesk: in Shortcuts, make a shortcut with Get Clipboard, then Send Clipboard in Background, and choose that one under Double Tap."))
                .font(.caption).foregroundStyle(.secondary)
            if let r = run {
                Label(r.said, systemImage: r.ok ? "checkmark.circle.fill" : "exclamationmark.circle")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
            } else if testedAt != nil {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(tr("Now double-tap the back, near the camera")).font(.subheadline)
                }
            }
            Button(tr("Copy a test line")) {
                UIPasteboard.general.string = tr("Sent with a double-tap from my {device}", ["device": Device.word])
                testedAt = Date()
            }
            .secondaryButton()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard()
    }
}

// ---- About ----

struct AboutView: View {
    @EnvironmentObject var core: Core
    @Environment(\.openURL) private var openURL
    @State private var copied = false

    private static let portfolio = URL(string: "https://inukaasith.vercel.app")!
    // Source, releases and issues name this fork; the credited portfolio and the upstream
    // licence stay the author's, as on the Mac and TV About.
    private static let github = URL(string: "https://github.com/alexfoxtm/TwinDesk")!
    private static let releases = URL(string: "https://github.com/alexfoxtm/TwinDesk/releases")!
    private static let issues = URL(string: "https://github.com/alexfoxtm/TwinDesk/issues")!
    private static let licence = URL(string: "https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE")!

    private var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    private var build: String {
        let value = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
        guard let number = Int(value) else { return value }
        return String(format: "%03d", number)
    }

    var body: some View {
        PageScroll(title: tr("About")) {
            Columns {
                hero
                DenseCard(title: tr("Made by")) {
                    DenseRow(symbol: "person.crop.circle", title: "Inuka Asith", hint: tr("Designed and built TwinDesk · inukaasith.vercel.app"), divider: false) {
                        Button(tr("Portfolio")) { openURL(Self.portfolio) }.secondaryButton()
                    }
                    DenseRow(symbol: "chevron.left.forwardslash.chevron.right", title: tr("Source code"), hint: "github.com/alexfoxtm/TwinDesk") {
                        Button("GitHub") { openURL(Self.github) }.secondaryButton()
                    }
                    DenseRow(symbol: "arrow.down.circle", title: tr("All releases"), hint: tr("Downloads for this fork")) {
                        Button(tr("Releases")) { openURL(Self.releases) }.secondaryButton()
                    }
                    DenseRow(symbol: "ladybug", title: tr("Report a problem"), hint: tr("Issues on GitHub")) {
                        Button(tr("Report")) { openURL(Self.issues) }.secondaryButton()
                    }
                }
            } right: {
                DenseCard(title: tr("This {device}", ["device": Device.word])) {
                    fact("iphone", tr("Name"), UIDevice.current.name, first: true)
                    fact("cpu", tr("Model"), Self.model)
                    fact("gearshape", tr("System"), tr("{systemName} {systemVersion}", ["systemName": UIDevice.current.systemName, "systemVersion": UIDevice.current.systemVersion]))
                    DenseRow(symbol: "number", title: tr("TwinDesk ID"), hint: String(core.store.deviceId.prefix(16))) {
                        Button(copied ? tr("Copied") : tr("Copy")) { core.clip.write(core.store.deviceId); copied = true }.secondaryButton()
                    }
                }
                DenseCard(title: tr("Updates")) {
                    let u = core.updates
                    DenseRow(symbol: "arrow.triangle.2.circlepath", title: "TwinDesk", hint: updateHint, divider: false) {
                        HStack(spacing: 8) {
                            // Installed by a computer's TwinDesk: it installs the new version over this one.
                            let s = core.signer
                            if s.mine && !s.newer.isEmpty {
                                if s.running { ProgressView() }
                                else { Button(tr("Install now")) { s.update() }.primaryButton().disabled(!s.canUpdate) }
                            }
                            if u.available { Button(u.canDownload ? tr("Download") : tr("Releases")) { u.open() }.secondaryButton() }
                            if u.checking { ProgressView() } else { Button(tr("Check now")) { u.checkNow() }.secondaryButton() }
                        }
                    }
                    if core.signer.mine && !core.signer.newer.isEmpty {
                        Text(core.signer.canUpdate ? tr("Install now: {computer} signs TwinDesk {version} and installs it over this one. The app closes for a moment; your data stays.", ["computer": core.host?.name ?? tr("the computer"), "version": core.signer.newer])
                             : tr("Install now needs App refresh on and this {device} connected to the computer that installed TwinDesk.", ["device": Device.word]))
                            .font(.footnote).foregroundStyle(.secondary).padding(.vertical, 6)
                    }
                    Divider().overlay(TDColor.line)
                    ToggleRow(title: tr("Check automatically"), detail: tr("Looks for new releases on GitHub every few hours"),
                              on: Binding(get: { _ = core.tick; return core.updates.auto }, set: { core.updates.auto = $0 }))
                        .font(.subheadline).padding(.vertical, 9)
                }
                DenseCard(title: tr("This app")) {
                    fact("app.badge", tr("Version"), version, first: true)
                    fact("hammer", tr("Build"), build)
                    if let h = core.host, core.connected { fact(osSymbol(h.os), tr("Connected to"), "\(h.name) · \(osName(h.os))") }
                }
                DenseCard(title: tr("Licence")) {
                    DenseRow(symbol: "doc.text", title: tr("GNU General Public License v3"), hint: tr("Free and open source. Copyright © 2026 inukaasith"), divider: false) {
                        Button(tr("Read")) { openURL(Self.licence) }.secondaryButton()
                    }
                    DenseRow(symbol: "heart", title: tr("Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰")) { EmptyView() }
                }
            }
        }
    }

    private var updateHint: String {
        _ = core.tick
        let u = core.updates
        if u.checking { return tr("Checking…") }
        if !u.error.isEmpty { return tr("Couldn’t check: {error}", ["error": u.error]) }
        if u.available { return tr("{latest} is available. You have {current}. ", ["latest": u.latest, "current": u.current]) + (u.download != nil ? tr("Download {name}", ["name": u.download!.lastPathComponent]) : tr("Opens the release page")) }
        if u.noReleases { return tr("Version {current}. No releases are available yet.", ["current": u.current]) }
        if let at = u.checkedAt { return tr("Up to date · checked {time}", ["time": DateFormatter.localizedString(from: at, dateStyle: .none, timeStyle: .short)]) }
        return tr("Version {current}", ["current": u.current])
    }

    private var hero: some View {
        VStack(spacing: 10) {
            Image("Mark").resizable().frame(width: 104, height: 104).clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .shadow(color: TDColor.accent.opacity(0.35), radius: 18, y: 6)
            Text("TwinDesk").font(.largeTitle.bold())
            Text(tr("Version {version} ({build})", ["version": version, "build": build])).font(.subheadline).foregroundStyle(.secondary)
            Text(tr("Use your {device} and computers together: clipboard, files, screens, remote control and audio.", ["device": Device.word]))
                .font(.subheadline).multilineTextAlignment(.center).foregroundStyle(.secondary)
            Text(tr("by Inuka Asith")).font(.footnote.weight(.semibold)).foregroundStyle(TDColor.accent)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .glassCard(tint: TDColor.accent)
    }

    private func fact(_ symbol: String, _ title: String, _ value: String, first: Bool = false) -> some View {
        DenseRow(symbol: symbol, title: title, divider: !first) {
            Text(value).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).textSelection(.enabled)
        }
    }

    private func osName(_ os: String) -> String { os == "mac" ? "macOS" : os == "linux" ? "Linux" : "Windows" }

    // The hardware's own name (iPad14,3), as Settings › General › About lists it.
    private static let model: String = {
        var u = utsname()
        uname(&u)
        let id = withUnsafeBytes(of: &u.machine) { raw in String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self) }
        return tr("{model} · {id}", ["model": Store.models[id] ?? UIDevice.current.model, "id": id])
    }()
}
