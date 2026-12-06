// TwinDesk — GPL-3.0, see LICENSE.
// The viewer's start mode and pane updates for a Mac's screen.
// Run: swiftc -o /tmp/screen-start ios/TwinDesk/Core/ScreenStart.swift ios/test/screen-start.swift && /tmp/screen-start
import Foundation

@main
struct ScreenStartTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        let both = ["extend", "mirror"]

        // A Mac that reshapes in place: Extend by default.
        check(ScreenStart.mode(offered: both, saved: "", extendFill: true) == "extend", "default is Extend")
        // The viewer's own saved choice wins.
        check(ScreenStart.mode(offered: both, saved: "mirror", extendFill: true) == "mirror", "a saved Mirror wins")
        check(ScreenStart.mode(offered: both, saved: "extend", extendFill: true) == "extend", "a saved Extend wins")
        // An older Mac: Mirror, as before, even with an Extend saved with a newer Mac.
        check(ScreenStart.mode(offered: both, saved: "", extendFill: false) == "mirror", "an older Mac starts in Mirror")
        check(ScreenStart.mode(offered: both, saved: "extend", extendFill: false) == "mirror", "an older Mac ignores a saved Extend")
        check(ScreenStart.mode(offered: ["extend"], saved: "mirror", extendFill: false) == "extend", "an older Mac offering only Extend")
        // Extend not offered (no virtual display): Mirror.
        check(ScreenStart.mode(offered: ["mirror"], saved: "", extendFill: true) == "mirror", "no Extend offered")
        check(ScreenStart.mode(offered: ["mirror"], saved: "extend", extendFill: true) == "mirror", "a saved Extend not offered")
        check(ScreenStart.mode(offered: [], saved: "", extendFill: true) == "mirror", "nothing offered")
        check(ScreenStart.mode(offered: both, saved: "custom", extendFill: true) == "extend", "an unknown saved value is ignored")

        // Pane updates: before sharing always; while sharing only in Extend on a Mac that reshapes in place.
        check(ScreenStart.publishesPane(sharing: false, mode: "", extendFill: false), "before sharing")
        check(ScreenStart.publishesPane(sharing: true, mode: "extend", extendFill: true), "extending on a new Mac")
        check(!ScreenStart.publishesPane(sharing: true, mode: "extend", extendFill: false), "an older Mac keeps the size while sharing")
        check(!ScreenStart.publishesPane(sharing: true, mode: "mirror", extendFill: true), "Mirror does not reshape")

        // The measured pane: a fold-aware viewer, or any viewer on a Mac that reshapes in place (iPad).
        check(ScreenStart.measuresPane(foldAware: false, extendFill: true), "iPad on a new Mac sends its pane")
        check(ScreenStart.measuresPane(foldAware: true, extendFill: false), "Duo sends its pane as before")
        check(!ScreenStart.measuresPane(foldAware: false, extendFill: false), "iPad on an older Mac sends the screen size")

        // Mirror's scale: Fill by default; the viewer's own saved choice wins.
        check(ScreenStart.viewScale(saved: "") == "fill", "Fill by default")
        check(ScreenStart.viewScale(saved: "fit") == "fit", "a saved Fit wins")
        check(ScreenStart.viewScale(saved: "actual") == "actual", "a saved Actual wins")
        check(ScreenStart.viewScale(saved: "custom") == "fill", "a pinch is not a saved choice")

        if failures != 0 {
            FileHandle.standardError.write(Data("screen-start: \(failures) failed\n".utf8))
            exit(1)
        }
        print("screen-start: Extend by default on a Mac that reshapes in place, Fill in Mirror; saved choices win.")
    }
}
