// TwinDesk — GPL-3.0, see LICENSE.
// The iPhone keyboard after a tap in a Mac text field: which taps are numbered, which answers open it.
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
        let scope = TextFocusScope(link: link, computer: "mac-1", session: 4, inputEpoch: 9)
        let down = page(#"{"t":"in.md","x":0.5,"y":0.25,"b":0,"session":4,"inputEpoch":9}"#)
        let up = page(#"{"t":"in.mu","x":0.5,"y":0.25,"b":0,"session":4,"inputEpoch":9}"#)
        func tapped(_ p: inout TextFocusProbe, at t: Double = 10, allowed: Bool = true, scope s: TextFocusScope? = nil) -> Int? {
            _ = p.outgoing(down, scope: s ?? scope, now: t, allowed: allowed)
            return p.outgoing(up, scope: s ?? scope, now: t + 0.08, allowed: allowed)
        }

        // A tap in a field: numbered; the Mac's answer for it opens the keyboard once.
        var p = TextFocusProbe()
        let token = tapped(&p)
        check(token == 1, "a tap is numbered")
        check(p.accept(1, scope: scope, now: 10.4, allowed: true), "its answer opens the keyboard")
        check(!p.accept(1, scope: scope, now: 10.5, allowed: true), "only once")
        check(tapped(&p, at: 20) == 2, "the next tap gets the next number")

        // Not a tap: nothing is numbered.
        p = TextFocusProbe()
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.6,"y":0.25,"b":0}"#), scope: scope, now: 10.2, allowed: true) == nil, "a drag")
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(up, scope: scope, now: 10.9, allowed: true) == nil, "a long press")
        _ = p.outgoing(page(#"{"t":"in.md","x":0.5,"y":0.25,"b":2}"#), scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":0.5,"y":0.25,"b":2}"#), scope: scope, now: 10.05, allowed: true) == nil, "a secondary click")
        check(p.outgoing(up, scope: scope, now: 11, allowed: true) == nil, "a release with no press (a cancelled touch)")
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mm","x":0.505,"y":0.25}"#), scope: scope, now: 10.03, allowed: true) == nil, "a move")
        check(p.outgoing(page(#"{"t":"in.mu","x":0.505,"y":0.25,"b":0}"#), scope: scope, now: 10.06, allowed: true) == 1,
              "a touchpad tap that slid a hair is still a tap")
        let edge = TextFocusScope(link: link, computer: "mac-1", session: nil, inputEpoch: nil)
        _ = p.outgoing(page(#"{"t":"in.md","x":1,"y":0,"b":0}"#), scope: edge, now: 30, allowed: true)
        check(p.outgoing(page(#"{"t":"in.mu","x":1,"y":0,"b":0}"#), scope: edge, now: 30.05, allowed: true) == 2,
              "a tap at the picture's edge, on a Mac without input epochs")

        // Not allowed (an iPad, a hardware keyboard, input off, view only, not in front): never numbered,
        // and an answer that comes after it stopped being allowed opens nothing.
        p = TextFocusProbe()
        check(tapped(&p, allowed: false) == nil, "not allowed: not numbered")
        check(!p.accept(1, scope: scope, now: 10.3, allowed: true), "an answer for a number never sent")
        check(tapped(&p) == 1, "allowed again")
        check(!p.accept(1, scope: scope, now: 10.3, allowed: false), "allowed no more when it answers")
        check(!p.accept(1, scope: scope, now: 10.35, allowed: true), "and that tap is forgotten")

        // Stale: an answer for another link, computer, grant or display, too late, or for an older tap.
        let others = [TextFocusScope(link: UUID(), computer: "mac-1", session: 4, inputEpoch: 9),
                      TextFocusScope(link: link, computer: "mac-2", session: 4, inputEpoch: 9),
                      TextFocusScope(link: link, computer: "mac-1", session: 5, inputEpoch: 9),
                      TextFocusScope(link: link, computer: "mac-1", session: 4, inputEpoch: 10), nil]
        for (i, other) in others.enumerated() {
            p = TextFocusProbe()
            let n = tapped(&p) ?? -1
            check(!p.accept(n, scope: other, now: 10.3, allowed: true), "another scope \(i)")
        }
        p = TextFocusProbe()
        _ = p.outgoing(down, scope: scope, now: 10, allowed: true)
        check(p.outgoing(up, scope: others[3], now: 10.05, allowed: true) == nil, "the grant changed during the press")
        p = TextFocusProbe()
        let late = tapped(&p) ?? -1
        check(!p.accept(late, scope: scope, now: 13, allowed: true), "too late")
        p = TextFocusProbe()
        let first = tapped(&p, at: 10) ?? -1
        let second = tapped(&p, at: 10.2) ?? -1
        check(!p.accept(first, scope: scope, now: 10.4, allowed: true), "an older tap's answer")
        check(p.accept(second, scope: scope, now: 10.45, allowed: true), "the latest tap's answer")
        for (name, json) in [("a press", #"{"t":"in.md","x":0.1,"y":0.1,"b":0}"#), ("a scroll", #"{"t":"in.wh","dx":0,"dy":4}"#),
                             ("touches", #"{"t":"in.tc","p":[]}"#), ("a key", #"{"t":"in.kd","code":"KeyA"}"#)] {
            p = TextFocusProbe()
            let n = tapped(&p) ?? -1
            _ = p.outgoing(page(json), scope: scope, now: 10.15, allowed: true)
            check(!p.accept(n, scope: scope, now: 10.3, allowed: true), "\(name) after the tap drops it")
        }
        p = TextFocusProbe()
        let kept = tapped(&p) ?? -1
        _ = p.outgoing(page(#"{"t":"in.mm","x":0.7,"y":0.7}"#), scope: scope, now: 10.15, allowed: true)
        _ = p.outgoing(page(#"{"t":"in.ku","code":"KeyA"}"#), scope: scope, now: 10.16, allowed: true)
        check(p.accept(kept, scope: scope, now: 10.3, allowed: true), "a cursor move or a key's release keeps it")
        p = TextFocusProbe()
        let dropped = tapped(&p) ?? -1
        p.reset() // Stop, another display or desktop, a new grant, leaving the viewer, the app going away
        check(!p.waiting && !p.accept(dropped, scope: scope, now: 10.3, allowed: true), "reset drops it")

        if failures > 0 { exit(1) }
        print("text-focus: ok")
    }
}
