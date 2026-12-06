// TwinDesk — GPL-3.0, see LICENSE.
// The Dock's items from the Mac's desktop catalog, and when it shows (as android/.../DockModelTest.kt).
// Run: swiftc -o /tmp/dock-model ios/TwinDesk/Core/DockModel.swift ios/test/dock-model.swift && /tmp/dock-model
import Foundation

@main
struct DockModelTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        func display(_ id: String, _ count: Int, current: Int = 0, slot: Int? = nil, selectable: Bool = true,
                     primary: Bool = false, listed: Int? = nil) -> DeskDisplay {
            DeskDisplay(id: id, name: "", slot: slot, primary: primary, selectable: selectable, current: current,
                        count: count, spaces: (0..<(listed ?? count)).map { "\(id)0\($0)" })
        }
        func desks(_ items: [DockModel.Item]) -> [DockModel.DesktopTile] {
            items.compactMap { if case .desktop(let d) = $0 { return d } else { return nil } }
        }
        func tiles(_ items: [DockModel.Item]) -> [DockModel.DisplayTile] {
            items.compactMap { if case .display(let d) = $0 { return d } else { return nil } }
        }
        let yes: (DeskDisplay) -> Bool = { _ in true }

        // Full screen: one tile per desktop of the viewed display, the current one marked and not a pick.
        let one = DockModel.items(displays: [display("1", 4, current: 2, primary: true)], viewing: "1", sharing: true, canSwitchDesktop: yes)
        check(one.count == 4, "four desktop tiles")
        check(desks(one).map(\.number) == [1, 2, 3, 4], "numbered")
        check(desks(one).map(\.current) == [false, false, true, false], "the current one is marked")
        check(desks(one).map(\.enabled) == [true, true, false, true], "the current one is not a pick")

        // Several displays: display tiles first, then a divider, then the viewed display's desktops.
        let two = DockModel.items(displays: [display("1", 3, primary: true), display("2", 2, current: 1)], viewing: "2",
                                  sharing: true, canSwitchDesktop: yes)
        check(tiles(two).map(\.number) == [1, 2], "display tiles")
        check(tiles(two).map(\.current) == [false, true], "the viewed display is marked")
        check(tiles(two).map(\.enabled) == [true, false], "the viewed display is not a pick")
        check(two[2] == .divider, "a divider after the displays")
        check(desks(two).allSatisfy { $0.displayId == "2" } && desks(two).count == 2, "the viewed display's desktops")

        // 8 displays and 64 desktops.
        let eight = (1...8).map { display("\($0)", $0 == 3 ? 64 : 2, current: $0 == 3 ? 63 : 0) }
        let many = DockModel.items(displays: eight, viewing: "3", sharing: true, canSwitchDesktop: yes)
        check(tiles(many).count == 8, "8 displays")
        check(desks(many).count == 64, "64 desktops")
        check(desks(many).first { $0.current }?.number == 64, "the 64th is current")
        check(many.count == 8 + 1 + 64, "displays, divider, desktops")
        // Multi-device: five monitors and the four offered app-display slots make nine picker entries, and the
        // Mac adds the viewed slot 0 after them. Every one gets a tile (the Dock scrolls), and the viewed
        // tenth display still shows its desktops.
        let pickerList = (1...5).map { display("\($0)", 2, primary: $0 == 1) }
            + (1...4).map { (n: Int) in DeskDisplay(id: "slot:\(n)", name: "", slot: n, primary: false, selectable: true, current: -1, count: 0, spaces: []) }
            + [display("90", 2, current: 1)]
        let full = DockModel.items(displays: pickerList, viewing: "90", sharing: true, canSwitchDesktop: yes)
        check(tiles(full).count == 10, "every picker display has a tile")
        check(tiles(full).map(\.selectionId) == ["1", "2", "3", "4", "5", "slot:1", "slot:2", "slot:3", "slot:4", "90"], "in the Mac's order")
        check(tiles(full).last?.current == true, "the viewed slot 0 is marked")
        check(full.count > 10 && full[10] == .divider, "a divider after the ten displays")
        check(desks(full).map(\.displayId) == ["90", "90"] && desks(full).map(\.current) == [false, true], "the viewed tenth display's desktops")
        // A ninth display being viewed keeps its tile and desktops too.
        let nine = DockModel.items(displays: (1...9).map { display("\($0)", 2) }, viewing: "9", sharing: true, canSwitchDesktop: yes)
        check(tiles(nine).count == 9 && desks(nine).count == 2 && desks(nine).allSatisfy { $0.displayId == "9" }, "a viewed ninth display")
        // 1 and 16 desktops.
        check(DockModel.items(displays: [display("1", 1)], viewing: "1", sharing: true, canSwitchDesktop: yes).count == 1, "1 desktop")
        check(DockModel.items(displays: [display("1", 16)], viewing: "1", sharing: true, canSwitchDesktop: yes).count == 16, "16 desktops")

        // More desktops on the Mac than listed.
        let cut = DockModel.items(displays: [display("1", 70, listed: 64)], viewing: "1", sharing: true, canSwitchDesktop: yes)
        check(cut.last == .more, "ends with more")

        // An unstarted slot, a display being switched to, and no switching without sharing or input.
        let slot = DeskDisplay(id: "slot:1", name: "", slot: 1, primary: false, selectable: true, current: -1, count: 0, spaces: [])
        let picker = tiles(DockModel.items(displays: [display("1", 2), slot], viewing: "1", switchingTo: "slot:1",
                                           sharing: true, canSwitchDesktop: yes))
        check(picker[1].starting && picker[1].virtual && picker[1].switching && !picker[1].enabled, "an unstarted slot being switched to")
        check(!tiles(DockModel.items(displays: [display("1", 2), display("2", 2)], viewing: "1", sharing: false,
                                     canSwitchDesktop: yes))[1].enabled, "no display pick without sharing")
        check(desks(DockModel.items(displays: [display("1", 3)], viewing: "1", sharing: true, canSwitchDesktop: { _ in false }))
            .allSatisfy { !$0.enabled }, "no desktop pick without input")

        // A desktop changed on the Mac moves the mark.
        check(desks(DockModel.items(displays: [display("1", 3, current: 2)], viewing: "1", sharing: true, canSwitchDesktop: yes))
            .first { $0.current }?.number == 3, "the mark follows the Mac")

        // No per-app view: no window tiles. The model supports them for a viewer that has one.
        check(!one.contains { if case .window = $0 { return true } else { return false } }, "no window tiles")
        let withWindows = DockModel.items(displays: [display("1", 2)], viewing: "1", sharing: true, canSwitchDesktop: yes,
                                          windows: [DockModel.AppWindow(wid: 9, title: "Notes", focused: true)])
        check(withWindows[2] == .divider && withWindows[3] == .window(DockModel.AppWindow(wid: 9, title: "Notes", focused: true)), "window tiles last")
        check(DockModel.items(displays: [], viewing: "", sharing: true, canSwitchDesktop: yes).isEmpty, "nothing listed")

        // Visibility: hidden by default; 3 s after the last touch; a pick, an outside tap or the button hide it.
        var v = DockModel.Visibility()
        check(!v.shown && v.left(0) == nil, "hidden by default")
        v = v.open(1)
        check(!v.due(3.9) && v.due(4), "hides 3 s after opening")
        v = v.touch(3.5)
        check(!v.due(4) && v.due(6.5), "a touch restarts the 3 s")
        check(!DockModel.Visibility().touch(5).shown, "a touch does not open it")
        check(!v.picked().shown && !v.outside().shown && !v.toggle(7).shown && DockModel.Visibility().toggle(1).shown, "pick, outside, toggle")
        check(DockModel.swipeOpens(startedOnHandle: true, dy: -20) && !DockModel.swipeOpens(startedOnHandle: true, dy: -4)
              && !DockModel.swipeOpens(startedOnHandle: true, dy: 30) && !DockModel.swipeOpens(startedOnHandle: false, dy: -40),
              "only an upward swipe from the handle")

        if failures != 0 {
            FileHandle.standardError.write(Data("dock-model: \(failures) failed\n".utf8))
            exit(1)
        }
        print("dock-model: displays, divider, desktops; hidden by default, 3 s after the last touch.")
    }
}
