// TwinDesk — GPL-3.0, see LICENSE.
// The viewer's own keyboard (KeyProxy) for a Mac's screen, and its opening after a tap or primary click in a
// Mac text field. Screen.swift keeps one NativeKeyboard per viewer; ios/test/text-focus.swift calls this.
//
// Scope: the keyboard types only into the picture it was opened for, on the same link, computer, input
// grant and capture (the one whose frames are showing). Stop, a lost picture, a new grant or link closes
// it and drops the tap waited on (also when the same picture plays again), and a key press outside its scope
// is not sent. A key still held is released only to the link and grant its press went to (HeldKeys).
//
// A tap in a field: the viewer page marks a deliberate tap's release (`tap`, viewer.js), never a drag's or
// a cancelled touch's; the viewer numbers that release (`focus`). After injecting it the Mac checks whether
// a text field is focused, by its role only (mac/input.js textFocus, mac-helper TextFocus.swift), and
// answers screen.textFocus {focus, secure}. Only the latest tap's answer, on the same scope, within 2.5 s,
// opens the keyboard, once, and right away: an answer not yet on screen when a newer press comes is dropped.
//
// A miss: the numbered release also says `focusMiss`, and a Mac that knows it answers `editable: false` when
// the tap landed outside any text field, also on blank space while the app keeps its last field focused
// (mac-helper TextFocus.swift hit-tests the tap). That answer, under the same rules, closes a keyboard the
// Mac's answer opened, once; one opened by hand stays. No answer (an older Mac, Accessibility could not
// tell, a drag, a scroll) and an older or out-of-scope one change nothing, nor does one that comes once the next
// touch began (viewer.js says `viewer.touch` at the touch; its press comes only at the lift). Android and older
// iPhones never ask, so a Mac still sends them a hint only for a field.
//
// Secure: any press may move the Mac's focus, so the keyboard turns secure (no suggestions, nothing learned,
// no third-party keyboard), now or when next opened by hand, and turns back only when the Mac confirms the
// latest tap's field is not a password field. Keys typed meanwhile keep that check, and hiding the keyboard,
// Stop or the answer's deadline passing keep it secure. Screen.swift decides
// who may ask (`allowed`: an iPhone or iPad without a hardware keyboard, in front).
import Foundation

struct TextFocusScope: Equatable {
    let link: UUID // the link session
    let computer: String
    let session: Int? // the Mac's input grant (stream.input session and inputEpoch); nil without epochs
    let inputEpoch: Int?
    let capture: Int // the capture whose frames are showing
}

struct TextFocusProbe {
    static let tapSeconds = 0.6 // a marked tap's release this soon after its press...
    static let tapSlop = 0.02 // ...this close (of the picture's width or height)
    static let answerSeconds = 2.5 // the Mac waits 150 ms, then asks its helper (up to 1 s)

    private var down: (x: Double, y: Double, at: Double, scope: TextFocusScope)?
    private var pending: (token: Int, scope: TextFocusScope, at: Double)?
    private var last = 0

    var deadline: Double? { pending.map { $0.at + Self.answerSeconds } }

    /// A message on its way to the Mac. Returns the number to send as its `focus` when it is the release of
    /// a tap the page marked, right after its press, and `allowed`; nil otherwise. A new press, scroll or
    /// touch set drops the tap waited on; a move means the next release is a drag's; keys change nothing.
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
            guard allowed, (m["tap"] as? NSNumber)?.boolValue == true, let press, let scope, press.scope == scope,
                  now >= press.at, now - press.at <= Self.tapSeconds,
                  let x = Self.number(m["x"]), let y = Self.number(m["y"]),
                  abs(x - press.x) <= Self.tapSlop, abs(y - press.y) <= Self.tapSlop else { return nil }
            last = last % 0x7fffffff + 1
            pending = (last, scope, now)
            return last
        case "in.mm":
            down = nil
            return nil
        case "in.wh", "in.tc":
            pending = nil
            down = nil
            return nil
        default:
            return nil // keys: typing after a tap keeps its check
        }
    }

    /// A new touch on the picture began (the page says so at once; its press and release come at the lift for a
    /// touch tap and the touchpad): the tap waited on no longer counts.
    mutating func touchBegan() { pending = nil }

    /// The Mac's answer for tap `token`: true when it counts (once).
    mutating func accept(_ token: Int, scope: TextFocusScope?, now: Double, allowed: Bool) -> Bool {
        guard let p = pending, p.token == token else { return false }
        pending = nil
        guard allowed, let scope, p.scope == scope, now >= p.at, now - p.at <= Self.answerSeconds else { return false }
        return true
    }

    /// The scope changed (or ended): a press or tap in another one no longer counts, also when it comes back.
    mutating func retire(unless scope: TextFocusScope?) {
        if let d = down, d.scope != scope { down = nil }
        if let p = pending, p.scope != scope { pending = nil }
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

struct NativeKeyboard {
    struct Open: Equatable {
        let scope: TextFocusScope
        var secure: Bool
        let auto: Bool // opened by the Mac's answer, not by the Keyboard button
        var shown: Bool // KeyProxy took the keyboard
        let deadline: Double // an answer's keyboard not shown by then is dropped
    }

    private(set) var open: Open?
    private var probe = TextFocusProbe()
    // The Mac's field may be a password field: since a press (or another display or desktop) until the latest
    // tap's answer says it is not, or that answer said it is. Closing, Stop and a missed answer keep it.
    private var fieldSecure = false

    var secure: Bool { open?.secure ?? false }

    /// Keys go to the Mac only while the keyboard is open for this very scope.
    func typing(in scope: TextFocusScope?, now: Double) -> Bool {
        guard let o = open, let scope, o.scope == scope else { return false }
        return o.shown || now <= o.deadline
    }

    /// A message on its way to the Mac (Screen.sendViewerInput). Returns the tap number for it, if any.
    mutating func outgoing(_ m: [String: Any], scope: TextFocusScope?, now: Double, allowed: Bool) -> Int? {
        if m["t"] as? String == "in.md" { focusMayChange(allowed: allowed) }
        return probe.outgoing(m, scope: scope, now: now, allowed: allowed)
    }

    /// A press, or another display or desktop: the Mac's focus may move. An answer not yet on screen is
    /// dropped, and an open keyboard is secure until the Mac says what the new field is.
    mutating func focusMayChange(allowed: Bool) {
        if let o = open, o.auto, !o.shown { open = nil }
        guard allowed else { return }
        fieldSecure = true
        if open != nil { open?.secure = true }
    }

    /// The Mac's answer for tap `token`: true when the keyboard opened, closed or its secure state was settled.
    /// `editable` false: a miss (the tap was not in a text field); `secure` is then the focused field's.
    mutating func answer(_ token: Int, editable: Bool = true, secure: Bool, scope: TextFocusScope?, now: Double,
                         allowed: Bool) -> Bool {
        let deadline = probe.deadline
        guard probe.accept(token, scope: scope, now: now, allowed: allowed), let scope, let deadline else { return false }
        fieldSecure = secure
        if !editable {
            if let o = open, o.scope == scope { if o.auto { open = nil } else { open?.secure = secure } }
            return true
        }
        if open?.scope == scope { open?.secure = secure }
        else { open = Open(scope: scope, secure: secure, auto: true, shown: false, deadline: deadline) }
        return true
    }

    /// The Keyboard button: open for this scope, secure while the Mac's field is unknown or a password field.
    mutating func openByHand(scope: TextFocusScope?) -> Bool {
        guard let scope else { return false }
        open = Open(scope: scope, secure: fieldSecure, auto: false, shown: false, deadline: .infinity)
        return true
    }

    /// A new touch on the picture: an older tap's answer, a miss above all, no longer counts.
    mutating func touchBegan() { probe.touchBegan() }

    mutating func shown() { if open != nil { open?.shown = true } }

    /// A dismissal also ends the tap that could otherwise reopen the keyboard when its reply arrives.
    mutating func close() {
        probe.reset()
        open = nil
    }

    /// The scope changed (or ended): an open keyboard, and the tap waited on, for another one end.
    mutating func retire(unless scope: TextFocusScope?) {
        if let o = open, o.scope != scope { open = nil }
        probe.retire(unless: scope)
    }

    /// The tap waited on, and an answer's keyboard not yet shown, no longer count (the app went away).
    mutating func dropPending() {
        probe.reset()
        if let o = open, o.auto, !o.shown { open = nil }
    }
}

/// Native key presses sent and not yet released, each with the input owner it went to. A release goes only
/// to that owner while it is still the current one (also after Stop); after a new grant or link it is
/// dropped, never sent to the new owner, which may hold the same key (the Mac releases the keys of a replaced
/// grant or a closed peer itself: mac/mesh/streams.js _syncScreenInput, mac/input.js releaseAll).
struct HeldKeys {
    struct Owner: Equatable {
        let link: UUID // the link session
        let session: Int? // the Mac's input grant (stream.input session and inputEpoch); nil without epochs
        let inputEpoch: Int?
    }

    // The modifier kind (Keys.mods' bits) each modifier code is.
    private static let modifiers: [String: Int] = ["ShiftLeft": 1, "ShiftRight": 1, "ControlLeft": 2, "ControlRight": 2,
                                                   "AltLeft": 4, "AltRight": 4, "MetaLeft": 8, "MetaRight": 8]

    private var owners: [String: Owner] = [:]

    /// The modifiers held where the keys are typed (1 Shift, 2 Control, 4 Option, 8 Command), read from the
    /// presses still held: the soft keyboard has no event of its own to read them from, and a cancel that
    /// forgets the keys forgets these with them.
    var mods: Int { owners.keys.reduce(0) { $0 | (Self.modifiers[$1] ?? 0) } }

    /// The mods a soft key carries: every held modifier stays claimed (the Mac must not settle away one
    /// the person still holds), Shift is added for a shifted character, and pressed around it only when
    /// it is not held already.
    func softMods(shift: Bool) -> (pressShift: Bool, mods: Int) {
        let held = mods
        return (shift && held & 1 == 0, held | (shift ? 1 : 0))
    }

    mutating func press(_ code: String, to owner: Owner) { owners[code] = owner }

    /// True when `code`'s release goes to `current`: its press went there.
    mutating func release(_ code: String, to current: Owner?) -> Bool {
        guard let owner = owners.removeValue(forKey: code) else { return false }
        return owner == current
    }

    /// The input owner changed (a new grant, epoch or link, or none): a press held for another one is let
    /// go. The session that types now never saw it, so it must not be claimed as held there; the Mac
    /// releases a replaced grant's keys itself (mac/mesh/streams.js _syncScreenInput, mac/input.js
    /// releaseAll), and a late release of the old one goes nowhere.
    mutating func retire(unless owner: Owner?) {
        owners = owners.filter { $0.value == owner }
    }

    mutating func removeAll() { owners.removeAll() }
}
