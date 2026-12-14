// TwinDesk — GPL-3.0, see LICENSE.
// The soft keyboard's character policy (SoftKeys): a US key where one types the character, and text
// as it is for everything else (Cyrillic, CJK, accented Latin, emoji), batched under the Mac's limit.
// Run: swiftc -o /tmp/soft-keys ios/TwinDesk/Core/SoftKeys.swift ios/test/soft-keys.swift && /tmp/soft-keys
import Foundation

@main
struct SoftKeysTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        func text(_ events: [SoftKeys.Event]) -> String {
            events.compactMap { if case .text(let t) = $0 { return t } else { return nil } }.joined()
        }
        func keys(_ events: [SoftKeys.Event]) -> [(code: String, shift: Bool)] {
            events.compactMap { if case .key(let code, let shift) = $0 { return (code, shift) } else { return nil } }
        }
        func keyCodes(_ events: [SoftKeys.Event]) -> [String] { keys(events).map(\.code) }
        func keyShifts(_ events: [SoftKeys.Event]) -> [Bool] { keys(events).map(\.shift) }

        // ASCII stays on the key path, as before.
        check(keyCodes(SoftKeys.events("a")) == ["KeyA"] && !keyShifts(SoftKeys.events("a"))[0] &&
              text(SoftKeys.events("a")).isEmpty, "a is KeyA")
        check(keyCodes(SoftKeys.events("A")) == ["KeyA"] && keyShifts(SoftKeys.events("A")) == [true], "A is Shift+KeyA")
        check(keyCodes(SoftKeys.events(" ")) == ["Space"], "space")
        check(keyCodes(SoftKeys.events("1!")) == ["Digit1", "Digit1"] && keyShifts(SoftKeys.events("1!")) == [false, true],
              "digit and its shift")

        // Cyrillic, CJK, accented Latin and an emoji go as text, exactly as typed, and press no key.
        for s in ["Привет", "中文", "日本語", "é", "ñ", "한국어", "😀", "e\u{301}"] {
            let events = SoftKeys.events(s)
            check(text(events) == s, "\(s) survives as text")
            check(keys(events).isEmpty, "\(s) presses no US key")
        }

        // Mixed: keys and text in order, the text untouched.
        let mixed = SoftKeys.events("café 中文")
        check(keyCodes(mixed) == ["KeyC", "KeyA", "KeyF", "Space"], "mixed keys in order")
        check(text(mixed) == "é中文", "mixed text in order and intact: \(text(mixed))")

        // Long text is batched under the Mac's limit, and the batches join back to the input.
        let long = String(repeating: "中", count: 200)
        let batches = SoftKeys.events(long).compactMap { if case .text(let t) = $0 { return t } else { return nil } }
        check(batches.count == 4, "200 CJK characters in 4 batches: \(batches.count)")
        check(batches.allSatisfy { $0.utf16.count <= SoftKeys.maxText }, "every batch within the limit")
        check(batches.joined() == long, "the batches join back")

        // A control character with no key is dropped, as typeText dropped it before.
        check(keyCodes(SoftKeys.events("a\u{7}b")) == ["KeyA", "KeyB"], "control dropped")

        if failures > 0 { exit(1) }
        print("soft-keys: ok")
    }
}
