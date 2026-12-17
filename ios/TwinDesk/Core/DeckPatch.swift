// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which fields of an object an editor changed since it opened: an editor saves only those, onto
// the live object, so a field the computer changed meanwhile is kept. Foundation only, so the
// fixture can run it. (android/…/DeckPatch.kt is the same rule.)
import Foundation

enum DeckPatch {
    // JSON values that are the same: key order never matters.
    static func same(_ a: Any?, _ b: Any?) -> Bool {
        switch (a, b) {
        case (nil, nil): return true
        case let (x?, y?): return (x as? NSObject)?.isEqual(y) ?? false
        default: return false
        }
    }

    // The fields of `now` that differ from `base`, as an object to write onto the live one. A
    // field missing from `now` is left out (nothing is deleted by an editor's Save).
    static func changed(_ base: JSON, _ now: JSON, _ fields: [String]) -> JSON {
        var out: JSON = [:]
        for k in fields {
            guard !same(base[k], now[k]), let v = now[k] else { continue }
            out[k] = v
        }
        return out
    }
}
