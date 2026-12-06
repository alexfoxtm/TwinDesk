// TwinDesk — GPL-3.0, see LICENSE.
// Whether an iPhone's tap landed in a text field (TextFocus.swift tapField), from what Accessibility gave, and
// which release a check may answer for (TapRelease).
// Run from mac-helper/: swiftc -o /tmp/text-focus Sources/macshare-helper/TextFocus.swift test/text-focus.swift && /tmp/text-focus
import CoreGraphics
import Foundation

@main
struct TapFieldTest {
  static func main() {
    let field = TapElement(text: true, secure: false, control: false)
    let password = TapElement(text: true, secure: true, control: false)
    let unreadSubrole = TapElement(text: true, secure: nil, control: false) // its subrole read failed
    let list = TapElement(text: false, secure: false, control: false)
    let frame = CGRect(x: 100, y: 100, width: 300, height: 100)
    let inField = CGPoint(x: 150, y: 155), blank = CGPoint(x: 500, y: 125)
    func same(_ a: (text: Bool, secure: Bool)?, _ b: (text: Bool, secure: Bool)?) -> Bool {
      a?.text == b?.text && a?.secure == b?.secure && (a == nil) == (b == nil)
    }

    // In a field: the focused one, one taking focus a moment later, or (only containers and static text under
    // the tap) the focused field's frame, as when an app hit-tests only to a container or an editor types
    // through a hidden input.
    precondition(same(tapField(focus: field, path: .field(focused: true, secure: false), area: frame, at: inField), (true, false)),
                 "in the focused field")
    precondition(same(tapField(focus: password, path: .field(focused: true, secure: true), area: frame, at: inField), (true, true)),
                 "in the focused password field")
    precondition(same(tapField(focus: field, path: .field(focused: false, secure: false), area: frame, at: blank), (true, false)),
                 "in a field not yet focused")
    precondition(same(tapField(focus: list, path: .field(focused: false, secure: true), area: nil, at: blank), (true, true)),
                 "in a password field not yet focused")
    precondition(same(tapField(focus: field, path: .plain, area: frame, at: inField), (true, false)),
                 "a container or static text inside the focused field's frame")

    // A miss: a control or blank space while the app keeps its last field focused (that field's secure goes
    // with it, as keys typed by hand still go there), inside a focused element that is not a field, or no
    // focus at all. A control wins over the focused field's frame (a button laid over an editor).
    precondition(same(tapField(focus: field, path: .plain, area: frame, at: blank), (false, false)), "blank space")
    precondition(same(tapField(focus: field, path: .control, area: frame, at: blank), (false, false)), "a button")
    precondition(same(tapField(focus: field, path: .control, area: frame, at: inField), (false, false)),
                 "a button over the focused editor")
    precondition(same(tapField(focus: field, path: .outside, area: frame, at: inField), (false, false)),
                 "another window over the editor is not the field")
    precondition(same(tapField(focus: password, path: .outside, area: frame, at: inField), (false, true)),
                 "another window over a password field stays secure")
    precondition(same(tapField(focus: password, path: .plain, area: frame, at: blank), (false, true)),
                 "blank space while a password field keeps focus: secure")
    precondition(same(tapField(focus: list, path: .inFocus, area: nil, at: blank), (false, false)), "inside a focused list")
    precondition(same(tapField(focus: TapElement(text: false, secure: false, control: false), path: .plain, area: nil, at: blank),
                      (false, false)), "no focused element at all")

    // A subrole that could not be read: secure until known, also on a miss.
    precondition(same(tapField(focus: unreadSubrole, path: .control, area: frame, at: blank), (false, true)),
                 "a miss while a field whose subrole is unreadable keeps focus stays secure")
    precondition(same(tapField(focus: unreadSubrole, path: .field(focused: true, secure: nil), area: frame, at: inField), (true, true)),
                 "in that field: secure")
    precondition(same(tapField(focus: field, path: .field(focused: false, secure: nil), area: frame, at: blank), (true, true)),
                 "in a field not yet focused whose subrole is unreadable: secure")

    // Unknown: nothing is said, so the phone keeps its keyboard. A failed hit test or a failed read on the way
    // up (tapPath nil) is unknown even inside the focused field's frame.
    precondition(tapField(focus: nil, path: .plain, area: frame, at: blank) == nil, "the focused element unreadable")
    precondition(tapField(focus: field, path: nil, area: frame, at: inField) == nil, "hit unavailable inside the frame")
    precondition(tapField(focus: field, path: nil, area: frame, at: blank) == nil, "hit unavailable outside it")
    precondition(tapField(focus: field, path: .plain, area: nil, at: blank) == nil, "the focused field's frame unreadable")

    // Only the release the injector posted is answered.
    var release = TapRelease()
    let up: [String: Any] = ["t": "in.mu", "x": 0.5, "y": 0.5, "b": 0, "probe": 41]
    release.injected(up, posted: true)
    precondition(release.answers(["probe": 41]), "the posted release")
    precondition(!release.answers(["probe": 40]) && !release.answers([:]), "another, or none")
    release.injected(["t": "in.mu", "b": 0, "probe": 42], posted: false)
    precondition(!release.answers(["probe": 42]) && !release.answers(["probe": 41]), "a dropped release, and the one before it")
    release.injected(["t": "in.md", "b": 0, "probe": 43], posted: true)
    release.injected(["t": "in.mu", "b": 0], posted: true)
    precondition(release.posted == nil, "a press, or a release without a number, changes nothing")
    precondition(!release.answers(["probe": 44]), "a release never sent to the injector (Mission Control's overview)")
    print("helper text-focus: ok")
  }
}
