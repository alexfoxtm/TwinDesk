// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock: rounded tiles on a translucent bar along the bottom, a dot under the current
// item, like the macOS Dock. It switches displays and desktops (DockModel lists them). It is an overlay:
// it never takes room from the picture, never letterboxes it and never changes the viewport the Mac
// gets. Hidden by default; a small handle at the bottom shows it (a tap, or an upward swipe that starts
// on the handle). It hides 3 s after the last touch on it, right after a pick, or on a tap outside it
// (ViewerScreen); touches on it never reach the Mac.
import SwiftUI

struct MacDock: View {
    @Binding var dock: DockModel.Visibility
    let items: [DockModel.Item]
    let note: String
    let onDisplay: (DockModel.DisplayTile) -> Void
    let onDesktop: (DockModel.DesktopTile) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

    var body: some View {
        VStack(spacing: 6) {
            if dock.shown {
                if !note.isEmpty {
                    Text(note).font(.caption).foregroundStyle(.white)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.ultraThinMaterial, in: Capsule())
                }
                bar.transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            } else {
                handle
            }
        }
        .padding(.bottom, dock.shown ? 10 : 0)
        .environment(\.colorScheme, .dark)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: dock.shown)
        .task(id: dock) {
            guard let left = dock.left(now()) else { return }
            try? await Task.sleep(nanoseconds: UInt64(left * 1_000_000_000))
            if !Task.isCancelled, dock.due(now()) { dock = DockModel.Visibility() }
        }
    }

    private var handle: some View {
        Capsule().fill(Color.white.opacity(0.6)).frame(width: 40, height: 5)
            .padding(.bottom, 9).frame(width: 72, height: 44, alignment: .bottom)
            .contentShape(Rectangle())
            .onTapGesture { dock = dock.open(now()) }
            .gesture(DragGesture(minimumDistance: 4).onChanged { value in
                if DockModel.swipeOpens(startedOnHandle: true, dy: Double(value.translation.height)) { dock = dock.open(now()) }
            })
            .accessibilityElement()
            .accessibilityLabel(tr("Show Dock"))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { dock = dock.open(now()) }
    }

    private var bar: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 8) {
                    ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                        tile(item).id(index)
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 8)
            }
            .onAppear {
                if let at = items.firstIndex(where: { if case .desktop(let d) = $0 { return d.current } else { return false } }) {
                    reader.scrollTo(at, anchor: .center)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Color.white.opacity(0.2), lineWidth: 1))
        .frame(maxWidth: 720)
        .padding(.horizontal, 12)
        // Every touch on the Dock counts as the last touch.
        .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in dock = dock.touch(now()) })
    }

    @ViewBuilder private func tile(_ item: DockModel.Item) -> some View {
        switch item {
        case .display(let d):
            let name = d.name.isEmpty ? tr("This screen") : d.name
            let kind = d.starting ? tr("Start virtual display") : d.virtual ? tr("Virtual display")
                : d.primary ? tr("Main display") : tr("Display {n}", ["n": d.number])
            let status = d.current ? tr("Viewing") : d.switching ? tr("Switching") : ""
            square(current: d.current, enabled: d.enabled, highlight: d.switching,
                   label: [name, kind, status].filter { !$0.isEmpty }.joined(separator: ", ")) {
                VStack(spacing: 1) {
                    Image(systemName: "display").font(.system(size: 17))
                    Text("\(d.number)").font(.caption2.weight(.semibold))
                }
            } action: { onDisplay(d); dock = dock.picked() }
        case .desktop(let d):
            let label = tr("Desktop {n}", ["n": d.number])
            square(current: d.current, enabled: d.enabled, highlight: false,
                   label: d.current ? label + ", " + tr("Current") : label) {
                Text("\(d.number)").font(.system(size: 20, weight: d.current ? .bold : .medium))
            } action: { onDesktop(d); dock = dock.picked() }
        case .window(let w):
            square(current: w.focused, enabled: false, highlight: false, label: w.title) {
                Text(String(w.title.prefix(2))).font(.subheadline)
            } action: {}
        case .divider:
            Rectangle().fill(Color.white.opacity(0.25)).frame(width: 1, height: 44).padding(.horizontal, 2).padding(.top, 4)
        case .more:
            Text("…").font(.title3).foregroundStyle(.white).padding(.horizontal, 6).padding(.top, 12)
                .accessibilityLabel(tr("More desktops are on this Mac than this list shows"))
        }
    }

    private func square<Content: View>(current: Bool, enabled: Bool, highlight: Bool, label: String,
                                        @ViewBuilder content: () -> Content, action: @escaping () -> Void) -> some View {
        VStack(spacing: 4) {
            Button(action: action) {
                content()
                    .foregroundStyle(.white)
                    .frame(width: 52, height: 52)
                    .background(highlight ? TDColor.accent.opacity(0.75) : Color.white.opacity(enabled || current ? 0.22 : 0.1),
                                in: RoundedRectangle(cornerRadius: 13, style: .continuous))
            }
            .buttonStyle(.plain)
            .disabled(!enabled)
            .accessibilityLabel(label)
            .accessibilityAddTraits(current ? .isSelected : [])
            // The dot under the current item.
            Circle().fill(current ? Color.white.opacity(0.9) : Color.clear).frame(width: 5, height: 5)
        }
    }
}
