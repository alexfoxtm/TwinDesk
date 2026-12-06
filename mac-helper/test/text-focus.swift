// TwinDesk — GPL-3.0, see LICENSE.
// Whether an iPhone's tap landed in a text field (TextFocus.swift tapField), from what Accessibility gave.
// Run from mac-helper/: swiftc -o /tmp/text-focus Sources/macshare-helper/TextFocus.swift test/text-focus.swift && /tmp/text-focus
import CoreGraphics

@main
struct TapFieldTest {
  static func main() {
    let field = (text: true, secure: false), password = (text: true, secure: true), list = (text: false, secure: false)
    let frame = CGRect(x: 100, y: 100, width: 300, height: 24)
    let inField = CGPoint(x: 150, y: 110), blank = CGPoint(x: 150, y: 400)
    let text = TapElement(isFocus: false, text: true, secure: false)
    let focusedText = TapElement(isFocus: true, text: true, secure: false)
    let group = TapElement(isFocus: false, text: false, secure: false)
    let focusedList = TapElement(isFocus: true, text: false, secure: false)
    func same(_ a: (text: Bool, secure: Bool)?, _ b: (text: Bool, secure: Bool)?) -> Bool {
      a?.text == b?.text && a?.secure == b?.secure && (a == nil) == (b == nil)
    }

    // In a field: the focused one (its runs and groups first), one taking focus a moment later, or the focused
    // field's frame when the app hit-tests only to a container.
    precondition(same(tapField(focus: field, chain: [group, focusedText], area: frame, at: inField), (true, false)),
                 "a run inside the focused field")
    precondition(same(tapField(focus: password, chain: [focusedText], area: frame, at: inField), (true, true)),
                 "the focused password field stays secure")
    precondition(same(tapField(focus: field, chain: [text], area: frame, at: blank), (true, false)),
                 "a field not yet focused")
    precondition(same(tapField(focus: list, chain: [TapElement(isFocus: false, text: true, secure: true)], area: nil, at: blank),
                      (true, true)), "a password field not yet focused is secure")
    precondition(same(tapField(focus: field, chain: [group], area: frame, at: inField), (true, false)),
                 "a container hit inside the focused field's frame")
    precondition(same(tapField(focus: field, chain: nil, area: frame, at: inField), (true, false)),
                 "no hit test, inside the focused field's frame")
    // A code editor typing through a hidden input: the area is its editor's (TextFocus.swift axFocusArea).
    precondition(same(tapField(focus: field, chain: [group, group], area: CGRect(x: 0, y: 0, width: 800, height: 600),
                               at: blank), (true, false)), "inside the editor around a hidden input")

    // A miss: blank space or a button while the app keeps its last field focused (that field's secure goes
    // with it, as keys typed by hand still go there), or a tap inside a focused element that is not a field.
    precondition(same(tapField(focus: field, chain: [group, group], area: frame, at: blank), (false, false)),
                  "blank space while a field keeps focus")
    precondition(same(tapField(focus: password, chain: [group], area: frame, at: blank), (false, true)),
                  "blank space while a password field keeps focus: secure")
    precondition(same(tapField(focus: list, chain: [group, focusedList], area: nil, at: blank), (false, false)),
                  "inside a focused list")
    precondition(same(tapField(focus: list, chain: [group, focusedList, text], area: nil, at: blank), (false, false)),
                  "a field above the focused element is not under the tap")
    precondition(same(tapField(focus: (false, false), chain: [group], area: nil, at: blank), (false, false)),
                  "no focused element at all")

    // Unknown: nothing is said, so the phone keeps its keyboard.
    precondition(tapField(focus: nil, chain: [group], area: frame, at: blank) == nil, "the focused element unreadable")
    precondition(tapField(focus: field, chain: nil, area: frame, at: blank) == nil, "no hit test, outside the frame")
    precondition(tapField(focus: field, chain: [group], area: nil, at: blank) == nil, "the focused field's frame unreadable")
    precondition(tapField(focus: list, chain: nil, area: nil, at: blank) == nil, "no hit test")
    print("helper text-focus: ok")
  }
}
