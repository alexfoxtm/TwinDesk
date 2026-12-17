// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's wire fields for a save (shared/deck.js reads them, shared/protocol.js DECK_SAVE):
//   deck.layout {layout, rev, ...}  the computer's layout, with the revision it is.
//   deck.save {layout, base}       edited here, from the layout with revision base. The computer
//                                  applies only this phone's changes on top of its own layout.
// An older computer ignores base and takes the whole layout, as before; an older phone sends
// none. Foundation only, so the wire fixture can run it.
import Foundation

enum DeckWire {
    // The revision of a deck.layout, '' when an older computer sends none.
    static func rev(_ m: JSON) -> String { m.str("rev", max: 40) }

    static func save(_ layout: JSON, base: String) -> JSON {
        var f: JSON = ["layout": layout]
        if !base.isEmpty { f["base"] = base }
        return msg("deck.save", f)
    }
}
