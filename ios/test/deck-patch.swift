// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The fields an editor changed since it opened (DeckPatch). Foundation only.
// Run: swiftc -o /tmp/deck-patch ios/TwinDesk/Core/Proto.swift ios/TwinDesk/Core/DeckPatch.swift ios/test/deck-patch.swift && /tmp/deck-patch
import Foundation

@main
struct DeckPatchTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        let base: JSON = ["id": "t", "x": 0, "label": "A", "action": ["k": "volume", "what": "up"]]
        var now = base
        now["label"] = "B"
        let one = DeckPatch.changed(base, now, ["label", "x", "action"])
        check(Set(one.keys) == ["label"] && one.str("label") == "B", "only the changed field")

        check(DeckPatch.changed(base, base, ["label", "x", "action"]).isEmpty, "nothing changed, nothing to write")

        now = base
        now["action"] = ["k": "media", "what": "next"]
        let a = DeckPatch.changed(base, now, ["label", "action"])
        check(Set(a.keys) == ["action"] && a.obj("action")?.str("k") == "media", "a changed action is one field")

        now = base
        now["x"] = 2
        now["label"] = "A"
        check(Set(DeckPatch.changed(base, now, ["label", "x"]).keys) == ["x"], "an unchanged field is not written")

        // Key order does not make a field changed.
        let reordered: JSON = ["action": ["what": "up", "k": "volume"], "label": "A", "x": 0, "id": "t"]
        check(DeckPatch.changed(base, reordered, ["label", "x", "action"]).isEmpty, "key order is not a change")

        if failures > 0 { exit(1) }
        print("deck-patch: ok")
    }
}
