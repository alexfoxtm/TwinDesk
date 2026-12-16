// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the iPhone sends for a Deck save (DeckWire, shared/deck.js reads it): the revision of the
// last deck.layout as base, so the computer applies only this phone's changes. The same JSON
// fixture as the JS and Android tests.
// Run: swiftc -o /tmp/deck-save ios/TwinDesk/Core/Proto.swift ios/TwinDesk/Core/DeckWire.swift ios/test/deck-save.swift && /tmp/deck-save [shared/test/fixtures/deck-save.json]
import Foundation

@main
struct DeckSaveTest {
    static func main() {
        let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "shared/test/fixtures/deck-save.json"
        guard let data = FileManager.default.contents(atPath: path),
              let fixture = (try? JSONSerialization.jsonObject(with: data)) as? JSON else {
            FileHandle.standardError.write(Data("no fixture at \(path)\n".utf8))
            exit(1)
        }
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        let rev = fixture.str("rev")
        let layout = fixture.obj("layout")
        let edited = fixture.obj("edited") ?? [:]
        let push: JSON = ["t": "deck.layout", "rev": rev, "layout": layout ?? [:]]
        check(!rev.isEmpty && DeckWire.rev(push) == rev, "the layout's revision is read")
        check(DeckWire.rev(["t": "deck.layout"]) == "", "an older computer sends none")
        let sent = DeckWire.save(edited, base: rev)
        check(sent.str("t") == "deck.save", "it is a deck.save")
        check(sent.str("base") == rev, "the revision it was made from is the base")
        check(NSDictionary(dictionary: sent.obj("layout") ?? [:]).isEqual(to: edited), "the edited layout is sent as it is")
        let older = DeckWire.save(edited, base: "")
        check(!older.has("base"), "with no revision, no base (an older phone's message)")
        if failures > 0 { exit(1) }
        print("deck-save: ok")
    }
}
