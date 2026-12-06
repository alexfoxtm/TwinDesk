// TwinDesk — GPL-3.0, see LICENSE.
// How the viewer starts a Mac's screen and sizes its Extend display. A Mac that sends screen.state
// extendFill shapes Extend's display like this pane and reshapes it in place, so the viewer starts in
// Extend (the Mac's own screens stay as they are) and sends its new pane while extending (rotation, a
// fold, Split View). An older Mac keeps today's start in Mirror and its landscape screen size.
// Pure, as android/.../ExtendShape.kt: ios/test/screen-start.swift runs it.
import Foundation

enum ScreenStart {
    /// The mode the viewer asks for when it starts sharing. saved is this viewer's own last
    /// Mirror or Extend choice ("" when it never made one). An older Mac (no extendFill) starts as
    /// build 118 did, whatever was saved with a newer Mac.
    static func mode(offered: [String], saved: String, extendFill: Bool) -> String {
        if extendFill && offered.contains(saved) { return saved }
        if extendFill && offered.contains("extend") { return "extend" }
        return offered.contains("mirror") ? "mirror" : (offered.first ?? "mirror")
    }

    /// Whether a new pane goes to the computer now: before sharing, and while extending on a Mac that
    /// reshapes in place.
    static func publishesPane(sharing: Bool, mode: String, extendFill: Bool) -> Bool {
        !sharing || (extendFill && mode == "extend")
    }

    /// Whether the computer gets the measured pane rather than the screen's landscape size.
    static func measuresPane(foldAware: Bool, extendFill: Bool) -> Bool { foldAware || extendFill }

    /// How the picture sits when the Mac's display is not this pane's shape (Mirror of the real screen,
    /// or slot 0 shaped by another device): Fill (no bars, pan to see the rest) unless the viewer's own
    /// saved Fit or Actual. viewer.js keeps Fit for an app that sends no viewScale.
    static let scalePresets = ["fill", "fit", "actual"]
    static func viewScale(saved: String) -> String { scalePresets.contains(saved) ? saved : "fill" }
}
