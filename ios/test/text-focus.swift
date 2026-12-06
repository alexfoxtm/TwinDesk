// TwinDesk — GPL-3.0, see LICENSE.
// The viewer's keyboard for a Mac's screen (NativeKeyboard) and an iPhone's tap in a Mac text field
// (TextFocusProbe): which taps are numbered, which answers open it, when it is secure, where it may type.
// Run: swiftc -o /tmp/text-focus ios/TwinDesk/Core/TextFocus.swift ios/test/text-focus.swift && /tmp/text-focus
import Foundation

@main
struct TextFocusTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        // As the page sends them through the bridge (Web.swift decodes the page's JSON).
        func page(_ json: String) -> [String: Any] {
            (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
        }
        let link = UUID()
        let scope = TextFocusScope(link: link, computer: "mac-1", session: 4, inputEpoch: 9, capture: 3)
        let down = page(#"{"t":"in.md","x":0.5,"y":0.25,"b":0,"session":4,"inputEpoch":9}"#)
        let up = page(#"{"t":"in.mu","x":0.5,"y":0.25,"b":0,"tap":true,"session":4,"inputEpoch":9}"#)
        let downPw = page(#"{"t":"in.md","x":0.5,"y":0.45,"b":0}"#)
        let upPw = page(#"{"t":"in.mu","x":0.5,"y":0.45,"b":0,"tap":true}"#)
        let keyDown = page(#"{"t":"in.kd","code":"KeyB"}"#)
        let keyUp = page(#"{"t":"in.ku","code":"KeyB"}"#)

        // ---- TextFocusProbe: which releases are numbered ----
        func tapped(_ p: inout TextFocusProbe, at t: Double = 10, allowed: Bool = true, scope s: TextFocusScope? = nil) -> Int? {
            _ = p.outgoing(down, scope: s ?? scope, now: t, allowed: allowed)
            return p.outgoing(up, scope: s ?? scope, now: t + 0.08, allowed: allowed)
        }
        var p = TextFocusProbe()
        check(tapped(&p) == 1, "a marked tap is numbered")
        check(p.accept(1, scope: scope, now: 10.4, allowed: true), "its answer counts")
        check(!p.accept(1, scope: scope, now: 10.5, allowed: true), "only once")
        check(tapped(&p, at: 20) == 2, "the next tap gets the next number")

        p = TextFocusProbe()
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.5,"y":0.25,"b":0}"#), scope: scope, now: 10.05, allowed: true) == nil,
              "a release the page did not mark (Android's page, an older page) is not numbered")
        // The release viewer.js sends when a drag is cancelled, as captured from the shipping page: press,
        // a move 6 % away, a move back, release. No mark, and a move came between: never a tap.
        p = TextFocusProbe()
        for m in [page(#"{"t":"in.mm","x":0.5,"y":0.5}"#), page(#"{"t":"in.md","x":0.5,"y":0.5,"b":0}"#),
                  page(#"{"t":"in.mm","x":0.56328125,"y":0.5}"#), page(#"{"t":"in.mm","x":0.500703125,"y":0.5}"#)] {
            _ = p.outgoing(m, scope: scope, now: 10, allowed: true)
        }
        check(p.outgoing(page(#"{"t":"in.mu","x":0.500703125,"y":0.5,"b":0}"#), scope: scope, now: 10.1, allowed: true) == nil,
              "a cancelled drag's release")
        _ = p.outgoing(page(#"{"t":"in.md","x":0.5,"y":0.5,"b":0}"#), scope: scope, now: 11, allowed: true)
        _ = p.outgoing(page(#"{"t":"in.mm","x":0.5,"y":0.5}"#), scope: scope, now: 11.05, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.5,"y":0.5,"b":0,"tap":true}"#), scope: scope, now: 11.1, allowed: true) == nil,
              "even a marked release after a move")
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(up, scope: scope, now: 10.9, allowed: true) == nil, "a long press")
        _ = p.outgoing(page(#"{"t":"in.md","x":0.5,"y":0.25,"b":2}"#), scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.5,"y":0.25,"b":2,"tap":true}"#), scope: scope, now: 10.05, allowed: true) == nil, "a secondary click")
        check(p.outgoing(up, scope: scope, now: 11, allowed: true) == nil, "a release with no press")
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.6,"y":0.25,"b":0,"tap":true}"#), scope: scope, now: 10.05, allowed: true) == nil, "far from its press")
        check(tapped(&p, allowed: false) == nil, "not allowed: not numbered")
        let others = [TextFocusScope(link: UUID(), computer: "mac-1", session: 4, inputEpoch: 9, capture: 3),
                      TextFocusScope(link: link, computer: "mac-2", session: 4, inputEpoch: 9, capture: 3),
                      TextFocusScope(link: link, computer: "mac-1", session: 5, inputEpoch: 9, capture: 3),
                      TextFocusScope(link: link, computer: "mac-1", session: 4, inputEpoch: 10, capture: 3),
                      TextFocusScope(link: link, computer: "mac-1", session: 4, inputEpoch: 9, capture: 4), nil]
        for (i, other) in others.enumerated() {
            p = TextFocusProbe()
            let n = tapped(&p) ?? -1
            check(!p.accept(n, scope: other, now: 10.3, allowed: true), "an answer in another scope \(i)")
        }
        p = TextFocusProbe()
        let late = tapped(&p) ?? -1
        check(!p.accept(late, scope: scope, now: 13, allowed: true), "too late")
        p = TextFocusProbe()
        let first = tapped(&p, at: 10) ?? -1
        let second = tapped(&p, at: 10.2) ?? -1
        check(!p.accept(first, scope: scope, now: 10.4, allowed: true), "an older tap's answer")
        check(p.accept(second, scope: scope, now: 10.45, allowed: true), "the latest tap's answer")

        // ---- NativeKeyboard ----
        func tap(_ k: inout NativeKeyboard, _ d: [String: Any] = down, _ u: [String: Any] = up, at t: Double, allowed: Bool = true) -> Int {
            _ = k.outgoing(d, scope: scope, now: t, allowed: allowed)
            return k.outgoing(u, scope: scope, now: t + 0.05, allowed: allowed) ?? -1
        }

        // A tap in an ordinary field: the answer opens it at once, ordinary, for this scope only.
        var k = NativeKeyboard()
        var n = tap(&k, at: 10)
        check(k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true), "the answer opens the keyboard")
        check(k.typing(in: scope, now: 10.3) && !k.secure, "ordinary, typing in its scope")
        k.shown()
        for other in others { check(!k.typing(in: other, now: 10.4), "it types in no other scope") }

        // (2) Ordinary keyboard open, tap a password field, type before the Mac answers: secure at the press,
        // keys keep the check, and the answer keeps it secure.
        _ = k.outgoing(downPw, scope: scope, now: 20, allowed: true)
        check(k.secure, "secure from the press on, before the Mac answers")
        n = k.outgoing(upPw, scope: scope, now: 20.05, allowed: true) ?? -1
        check(n > 0, "the password tap is numbered")
        _ = k.outgoing(keyDown, scope: scope, now: 20.1, allowed: true)
        _ = k.outgoing(keyUp, scope: scope, now: 20.12, allowed: true)
        check(k.secure && k.typing(in: scope, now: 20.12), "keys typed meanwhile go through the secure keyboard")
        check(k.answer(n, secure: true, scope: scope, now: 20.4, allowed: true), "the answer after those keys still counts")
        check(k.secure, "and the keyboard stays secure")
        // Back to the ordinary field: secure until the Mac confirms it, then ordinary.
        n = tap(&k, at: 30)
        _ = k.outgoing(keyDown, scope: scope, now: 30.1, allowed: true)
        check(k.secure, "still secure while the new field is unknown")
        check(k.answer(n, secure: false, scope: scope, now: 30.3, allowed: true) && !k.secure, "ordinary once confirmed")
        // No answer (a plain area, an older Mac, too late): it stays secure.
        n = tap(&k, at: 40)
        check(!k.answer(n, secure: false, scope: scope, now: 43, allowed: true) && k.secure, "a late answer leaves it secure")
        n = tap(&k, at: 50)
        n = tap(&k, at: 50.2) // another tap before the first's answer
        check(k.secure, "secure while the latest tap's field is unknown")
        check(!k.answer(n - 1, secure: false, scope: scope, now: 50.4, allowed: true) && k.secure,
              "an older tap's ordinary answer does not make it ordinary")
        check(k.answer(n, secure: false, scope: scope, now: 50.45, allowed: true) && !k.secure, "the latest tap's does")
        _ = k.outgoing(down, scope: scope, now: 60, allowed: true)
        check(!k.answer(n, secure: false, scope: scope, now: 60.1, allowed: true) && k.secure,
              "an answer replayed after a newer press")

        // (4) An answer accepted but not yet on screen: a newer press drops it, and so does its deadline.
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        check(k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true), "accepted")
        _ = k.outgoing(down, scope: scope, now: 10.35, allowed: true)
        check(k.open == nil && !k.typing(in: scope, now: 10.35), "a newer press before it was shown drops it")
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        _ = k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true)
        check(!k.typing(in: scope, now: 12.6), "not shown before its deadline: not open")
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        _ = k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true)
        k.shown()
        _ = k.outgoing(down, scope: scope, now: 10.35, allowed: true)
        check(k.typing(in: scope, now: 10.35) && k.secure, "once shown, a press keeps it open (secure until checked)")
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        k.dropPending() // the app went to the background
        check(!k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true) && k.open == nil, "background drops the tap")

        // (1) Stop, a lost picture, input off or a new grant: the scope ends, nothing types.
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        _ = k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true)
        k.shown()
        check(!k.typing(in: nil, now: 10.4), "no picture showing (Stop, lost frames, input off): no typing")
        k.retire(unless: nil)
        check(k.open == nil && !k.typing(in: scope, now: 10.5), "and it closes, also if the same picture returns")
        // The picture lost and back (the same capture) before a tap's answer: the answer opens nothing, a new tap does.
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        k.retire(unless: nil)
        k.retire(unless: scope)
        check(!k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true) && k.open == nil,
              "a tap from before a lost picture is not answered after it plays again")
        n = tap(&k, at: 11)
        check(k.answer(n, secure: false, scope: scope, now: 11.3, allowed: true) && !k.secure, "a new tap opens it, ordinary")
        k = NativeKeyboard()
        _ = k.openByHand(scope: scope)
        k.shown()
        k.retire(unless: others[3])
        check(k.open == nil, "a new grant closes the keyboard opened by hand")
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        k.close() // Stop in the toolbar
        check(!k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true) && k.open == nil, "Stop drops the tap too")

        // The Keyboard button: only with a picture; secure while a tap's field is unknown or a password field.
        k = NativeKeyboard()
        check(!k.openByHand(scope: nil) && k.open == nil, "no picture: the button opens nothing")
        check(k.openByHand(scope: scope) && !k.secure && k.typing(in: scope, now: 99), "ordinary by default, no deadline")
        k.close()
        n = tap(&k, at: 20)
        check(k.openByHand(scope: scope) && k.secure, "secure while the tap's field is unknown")
        k.close()
        check(!k.answer(n, secure: true, scope: scope, now: 20.3, allowed: true) && k.open == nil,
              "hiding the keyboard cancels a field reply already in flight")
        n = tap(&k, at: 21)
        check(k.answer(n, secure: true, scope: scope, now: 21.3, allowed: true) && k.secure,
              "a fresh password field tap after dismissal opens the secure keyboard")
        k.close()
        check(k.openByHand(scope: scope) && k.secure, "reopened by hand on that field: secure")
        k.close()
        n = tap(&k, at: 30)
        _ = k.answer(n, secure: false, scope: scope, now: 30.3, allowed: true)
        k.close()
        check(k.openByHand(scope: scope) && !k.secure, "on an ordinary field: ordinary")
        // A tap never answered (a password field on an older Mac, a lost answer): hidden, its deadline passed,
        // Stop, reopened by hand: still secure, also against a late answer, until the latest tap's says ordinary.
        k.close()
        n = tap(&k, at: 40)
        k.close()
        check(k.openByHand(scope: scope) && k.secure, "an unanswered tap's field stays secure when reopened by hand")
        check(!k.answer(n, secure: false, scope: scope, now: 43, allowed: true) && k.secure, "a late ordinary answer leaves it secure")
        n = tap(&k, at: 50)
        check(k.answer(n, secure: false, scope: scope, now: 50.3, allowed: true) && !k.secure, "a fresh ordinary answer makes it ordinary")

        // A miss (the tap was not in a text field): it closes the keyboard the Mac opened, once; one opened by
        // hand stays. A drag, a late, older or out-of-scope miss, or none, never closes it.
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        _ = k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true)
        k.shown()
        n = tap(&k, at: 20) // the next editor: a press keeps it up (secure until answered)
        check(k.answer(n, secure: false, scope: scope, now: 20.3, allowed: true) && k.typing(in: scope, now: 20.3) && !k.secure,
              "editor to editor: no dip")
        _ = k.outgoing(down, scope: scope, now: 25, allowed: true)
        _ = k.outgoing(page(#"{"t":"in.mm","x":0.7,"y":0.4}"#), scope: scope, now: 25.1, allowed: true)
        check(k.outgoing(page(#"{"t":"in.mu","x":0.7,"y":0.4,"b":0,"tap":true}"#), scope: scope, now: 25.2, allowed: true) == nil &&
              k.typing(in: scope, now: 25.3), "a drag asks nothing and keeps it")
        n = tap(&k, at: 30)
        check(!k.answer(n, editable: false, secure: false, scope: scope, now: 33, allowed: true) && k.typing(in: scope, now: 33),
              "a miss too late keeps it")
        let outside = tap(&k, at: 40)
        let retap = tap(&k, at: 40.2) // back in the editor before the outside tap's answer
        check(!k.answer(outside, editable: false, secure: false, scope: scope, now: 40.4, allowed: true) && k.typing(in: scope, now: 40.4),
              "an older tap's miss keeps it")
        check(k.answer(retap, secure: false, scope: scope, now: 40.5, allowed: true) && k.typing(in: scope, now: 40.5), "the retap's field keeps it")
        n = tap(&k, at: 50)
        check(!k.answer(n, editable: false, secure: false, scope: others[2], now: 50.3, allowed: true) && k.typing(in: scope, now: 50.3),
              "a miss for another grant keeps it")
        n = tap(&k, at: 60)
        check(!k.answer(n, editable: false, secure: false, scope: scope, now: 60.3, allowed: false) && k.typing(in: scope, now: 60.3),
              "a miss when no longer allowed keeps it")
        n = tap(&k, at: 70) // blank space while the Mac keeps a password field focused
        check(k.answer(n, editable: false, secure: true, scope: scope, now: 70.3, allowed: true) && k.open == nil,
              "a miss closes the keyboard the Mac opened")
        check(!k.answer(n, editable: false, secure: false, scope: scope, now: 70.4, allowed: true), "once")
        check(k.openByHand(scope: scope) && k.secure, "reopened by hand: secure, as the field still focused there")
        k.shown()
        n = tap(&k, at: 80)
        check(k.answer(n, editable: false, secure: false, scope: scope, now: 80.3, allowed: true) && k.typing(in: scope, now: 80.3) && !k.secure,
              "opened by hand: a miss keeps it, settled ordinary")
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        check(k.answer(n, editable: false, secure: false, scope: scope, now: 10.3, allowed: true) && k.open == nil,
              "a miss never opens it")
        // The next touch began (viewer.touch; a touch tap's press comes only at the lift): an earlier tap's miss
        // that arrives before that lift keeps the keyboard, and the next tap's own answer still counts.
        k = NativeKeyboard()
        n = tap(&k, at: 10)
        _ = k.answer(n, secure: false, scope: scope, now: 10.3, allowed: true)
        k.shown()
        n = tap(&k, at: 20) // blank space
        k.touchBegan() // finger down on the next field
        check(!k.answer(n, editable: false, secure: false, scope: scope, now: 20.3, allowed: true) && k.typing(in: scope, now: 20.3),
              "a miss during the next touch keeps it")
        n = tap(&k, at: 20.4)
        check(k.answer(n, secure: false, scope: scope, now: 20.6, allowed: true) && k.typing(in: scope, now: 20.6),
              "the next field's answer counts")
        k.touchBegan()
        check(k.typing(in: scope, now: 21) && !k.secure, "a touch alone changes nothing else")

        // An iPad (or a hardware keyboard): never asks, and a press never makes its keyboard secure.
        k = NativeKeyboard()
        _ = k.openByHand(scope: scope)
        k.shown()
        check(tap(&k, at: 11, allowed: false) == -1 && !k.secure && k.typing(in: scope, now: 11.1),
              "not allowed: no number, the keyboard stays as it is")

        // A held key's release goes only to the link and grant its press went to (also after Stop).
        var held = HeldKeys()
        let grant9 = HeldKeys.Owner(link: link, session: 7, inputEpoch: 9)
        held.press("KeyB", to: grant9)
        check(!held.release("KeyB", to: HeldKeys.Owner(link: link, session: 7, inputEpoch: 10)), "not to a new grant")
        check(!held.release("KeyB", to: grant9), "and it is gone")
        held.press("KeyB", to: grant9)
        check(!held.release("KeyB", to: HeldKeys.Owner(link: UUID(), session: 7, inputEpoch: 9)), "not on a new link")
        held.press("KeyB", to: grant9)
        check(held.release("KeyB", to: grant9) && !held.release("KeyB", to: grant9), "to its own grant, once")
        let direct = HeldKeys.Owner(link: link, session: nil, inputEpoch: nil)
        held.press("ShiftLeft", to: direct)
        check(held.release("ShiftLeft", to: direct) && !held.release("KeyX", to: direct), "Direct, and only a key pressed")

        if failures > 0 { exit(1) }
        print("text-focus: ok")
    }
}
