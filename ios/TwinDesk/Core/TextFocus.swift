// TwinDesk — GPL-3.0, see LICENSE.
// The iPhone keyboard after a tap in a Mac text field. The viewer's touches go to the Mac as in.*
// (Screen.sendViewerInput); when one ends a tap, this numbers it (`focus` on that in.mu). After injecting
// the tap the Mac checks whether a text field is focused, by its role only (mac/input.js textFocus,
// mac-helper TextFocus.swift), and answers screen.textFocus {focus, secure}. An answer opens the
// keyboard only for the latest tap, on the same link, computer and input grant, within a few seconds,
// and once. Any later press, scroll or key, another grant or display, Stop or leaving the viewer
// drops the tap it waits on. Screen.swift decides who may ask (an iPhone without a hardware keyboard
// that may control this Mac); an iPad never numbers a tap, so its viewer is unchanged.
// ios/test/text-focus.swift calls this.
import Foundation

struct TextFocusScope: Equatable {
    let link: UUID // the link session the tap went out on
    let computer: String
    let session: Int? // the Mac's input grant (stream.input session and inputEpoch); nil without epochs
    let inputEpoch: Int?
}

struct TextFocusProbe {
    static let tapSeconds = 0.6 // a press released this soon...
    static let tapSlop = 0.02 // ...this close (of the picture's width or height) is a tap
    static let answerSeconds = 2.5 // the Mac waits 150 ms, then asks its helper (up to 1 s)

    private var down: (x: Double, y: Double, at: Double, scope: TextFocusScope)?
    private var pending: (token: Int, scope: TextFocusScope, at: Double)?
    private var last = 0

    var waiting: Bool { pending != nil }

    /// A message on its way to the Mac. Returns the number to send as its `focus` when it ends a tap with
    /// the primary button and `allowed`; nil otherwise. A new press, scroll, touch set or key drops the
    /// tap waited on: the person moved on.
    mutating func outgoing(_ m: [String: Any], scope: TextFocusScope?, now: Double, allowed: Bool) -> Int? {
        let t = m["t"] as? String ?? ""
        let b = Self.int(m["b"]) ?? 0
        switch t {
        case "in.md":
            pending = nil
            down = nil
            if b == 0, let scope, let x = Self.number(m["x"]), let y = Self.number(m["y"]) { down = (x, y, now, scope) }
            return nil
        case "in.mu":
            guard b == 0 else { return nil }
            let press = down
            down = nil
            guard allowed, let press, let scope, press.scope == scope, now >= press.at, now - press.at <= Self.tapSeconds,
                  let x = Self.number(m["x"]), let y = Self.number(m["y"]),
                  abs(x - press.x) <= Self.tapSlop, abs(y - press.y) <= Self.tapSlop else { return nil }
            last = last % 0x7fffffff + 1
            pending = (last, scope, now)
            return last
        case "in.wh", "in.tc", "in.kd":
            pending = nil
            down = nil
            return nil
        default:
            return nil // a move (the cursor, or a drag after its press) or a key's release changes nothing
        }
    }

    /// The Mac's answer for tap `token`: true opens the keyboard (once).
    mutating func accept(_ token: Int, scope: TextFocusScope?, now: Double, allowed: Bool) -> Bool {
        guard let p = pending, p.token == token else { return false }
        pending = nil
        guard allowed, let scope, p.scope == scope, now >= p.at, now - p.at <= Self.answerSeconds else { return false }
        return true
    }

    mutating func reset() {
        down = nil
        pending = nil
    }

    private static func number(_ v: Any?) -> Double? {
        guard let n = (v as? NSNumber)?.doubleValue, n.isFinite else { return nil }
        return n
    }

    private static func int(_ v: Any?) -> Int? {
        guard let n = number(v), n == n.rounded(), abs(n) < 1e9 else { return nil }
        return Int(n)
    }
}
