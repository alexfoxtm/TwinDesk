// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the soft keyboard types: a US key where one types the character, or the text itself (another
// alphabet, an accent, CJK, an emoji), which the Mac types as it is (in.text, mac-helper Inject.type).
// Screen.typeText sends these; ios/test/soft-keys.swift checks the policy.

enum SoftKeys {
    enum Event: Equatable {
        case key(code: String, shift: Bool)
        case text(String)
    }

    // The Mac helper types at most 64 characters of one message (Inject.type), and mac/input.js
    // accepts at most this many UTF-16 units of text.
    static let maxText = 64

    // Keep letters ASCII-only (e.g. K compares equal to K). Symbols use Character equality.
    private static let letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".map { "Key\($0)" }
    private static let symbols: [Character: (code: String, shift: Bool)] = {
        let plain = Array("`1234567890-=[]\\;',./")
        let shifted = Array("~!@#$%^&*()_+{}|:\"<>?")
        let codes = ["Backquote", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0",
                     "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Comma", "Period", "Slash"]
        var keys: [Character: (String, Bool)] = [" ": ("Space", false), "\n": ("Enter", false), "\r": ("Enter", false), "\t": ("Tab", false)]
        for i in codes.indices {
            keys[plain[i]] = (codes[i], false)
            keys[shifted[i]] = (codes[i], true)
        }
        return keys
    }()

    // A character as the key that types it on a US layout (what in.kd/in.ku carry), or nil when no
    // US key types it: it goes as text instead.
    static func forChar(_ ch: Character) -> (code: String, shift: Bool)? {
        if let byte = ch.asciiValue {
            if (65...90).contains(byte) { return (letters[Int(byte - 65)], true) }
            if (97...122).contains(byte) { return (letters[Int(byte - 97)], false) }
        }
        return symbols[ch]
    }

    // One typed string as the events that send it, in order: a key for what a US key types, and the
    // rest batched as text (at most maxText UTF-16 units per message, so the Mac types every
    // character). A control character with no key is dropped, as typeText dropped it before.
    static func events(_ typed: String) -> [Event] {
        var out: [Event] = []
        var pending = ""
        func flush() {
            if pending.isEmpty { return }
            out.append(.text(pending))
            pending = ""
        }
        for ch in typed {
            if let key = forChar(ch) {
                flush()
                out.append(.key(code: key.code, shift: key.shift))
            } else if ch.unicodeScalars.allSatisfy({ $0.properties.generalCategory != .control }) {
                let text = String(ch)
                if pending.utf16.count + text.utf16.count > maxText { flush() }
                pending += text
            }
        }
        flush()
        return out
    }
}
