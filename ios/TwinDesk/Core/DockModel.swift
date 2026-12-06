// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock (Pages.swift DockOverlay draws it): what it lists and when it shows. Pure, as
// android/.../DockModel.kt; ios/test/dock-model.swift runs it.
// Items: with several displays, one tile per display first (every display the Mac lists: its picker list is
// already bounded, and the Dock scrolls), then a divider; then one tile per desktop of the display this
// viewer shows, the current one marked. Per-app window tiles come last, after
// another divider, only for a viewer that shows single app windows; none does yet, so the viewer passes
// no windows and the Dock lists displays and desktops only.
// Visibility: hidden by default; the handle shows it (a tap, or an upward swipe that starts on it); it
// hides 3 s after the last touch on it, right after a pick, or on a tap outside it.
import Foundation

/// One of the Mac's displays in screen.state desktops (Screen.Display).
struct DeskDisplay: Identifiable, Equatable {
    let id: String
    let name: String
    let slot: Int?
    let primary: Bool
    let selectable: Bool
    let current: Int
    let count: Int
    let spaces: [String]

    var selectionId: String { slot.map { "slot:\($0)" } ?? id }
    var starting: Bool { slot.map { id == "slot:\($0)" } ?? false }
}

enum DockModel {
    static let maxDesktops = 64
    static let hideAfter: TimeInterval = 3
    /// An upward swipe that starts on the handle opens the Dock once it has moved this far (points).
    static let swipePoints: Double = 12

    struct DisplayTile: Equatable {
        let selectionId: String
        let id: String
        let number: Int
        let name: String
        let current: Bool
        let switching: Bool
        let enabled: Bool
        let starting: Bool
        let virtual: Bool
        let primary: Bool
    }

    struct DesktopTile: Equatable {
        let displayId: String
        let spaceId: String
        let index: Int
        let current: Bool
        let enabled: Bool
        var number: Int { index + 1 }
    }

    struct AppWindow: Equatable {
        let wid: Int
        let title: String
        let focused: Bool
    }

    enum Item: Equatable {
        case display(DisplayTile)
        case divider
        case desktop(DesktopTile)
        case window(AppWindow)
        /// The Mac has more desktops on this display than the catalog lists.
        case more
    }

    /// The display whose desktops the Dock lists: the one this viewer shows, else the only one.
    static func viewed(_ displays: [DeskDisplay], viewing: String) -> DeskDisplay? {
        displays.first { $0.id == viewing } ?? (displays.count == 1 ? displays[0] : nil)
    }

    static func items(displays: [DeskDisplay], viewing: String, switchingTo: String = "", sharing: Bool,
                      canSwitchDesktop: (DeskDisplay) -> Bool, windows: [AppWindow] = []) -> [Item] {
        var out: [Item] = []
        let shown = viewed(displays, viewing: viewing)
        if displays.count > 1 {
            for (index, d) in displays.enumerated() {
                let current = d.id == viewing
                let switching = !current && !switchingTo.isEmpty && (d.id == switchingTo || d.selectionId == switchingTo)
                out.append(.display(DisplayTile(selectionId: d.selectionId, id: d.id, number: index + 1, name: d.name,
                                                current: current, switching: switching,
                                                enabled: sharing && d.selectable && !current && !switching,
                                                starting: d.starting && d.selectable, virtual: d.slot != nil, primary: d.primary)))
            }
            if let shown, !shown.spaces.isEmpty { out.append(.divider) }
        }
        if let shown {
            let switchable = canSwitchDesktop(shown)
            for (index, space) in shown.spaces.prefix(maxDesktops).enumerated() {
                let current = index == shown.current
                out.append(.desktop(DesktopTile(displayId: shown.id, spaceId: space, index: index, current: current,
                                                enabled: switchable && !current)))
            }
            if shown.count > min(shown.spaces.count, maxDesktops) { out.append(.more) }
        }
        if !windows.isEmpty {
            if !out.isEmpty { out.append(.divider) }
            out += windows.map { .window($0) }
        }
        return out
    }

    /// Hidden by default. lastTouch: the last touch on the Dock (or when it opened), in seconds.
    struct Visibility: Equatable {
        var shown = false
        var lastTouch: TimeInterval = 0

        func open(_ now: TimeInterval) -> Visibility { Visibility(shown: true, lastTouch: now) }
        func touch(_ now: TimeInterval) -> Visibility { shown ? Visibility(shown: true, lastTouch: now) : self }
        func picked() -> Visibility { Visibility() }
        func outside() -> Visibility { Visibility() }
        func toggle(_ now: TimeInterval) -> Visibility { shown ? Visibility() : open(now) }
        /// Whether the Dock should hide at now.
        func due(_ now: TimeInterval) -> Bool { shown && now - lastTouch >= DockModel.hideAfter }
        /// How long until it hides (0: now; nil: hidden).
        func left(_ now: TimeInterval) -> TimeInterval? { shown ? max(0, DockModel.hideAfter - (now - lastTouch)) : nil }
    }

    /// An upward swipe that started on the handle (dy < 0 is up, in points) opens the Dock.
    static func swipeOpens(startedOnHandle: Bool, dy: Double) -> Bool { startedOnHandle && dy <= -swipePoints }
}
