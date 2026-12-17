// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which fields of an object an editor changed since it opened: an editor saves only those, onto
// the live object, so a field the computer changed meanwhile is kept. The same rule as
// ios/TwinDesk/Core/DeckPatch.swift.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject

object DeckPatch {
    // JSON values that are the same: key order never matters.
    fun same(a: Any?, b: Any?): Boolean {
        val an = a == null || a === JSONObject.NULL
        val bn = b == null || b === JSONObject.NULL
        if (an || bn) return an && bn
        if (a is JSONObject && b is JSONObject) {
            val ak = a.keys().asSequence().toSet()
            return ak == b.keys().asSequence().toSet() && ak.all { same(a.opt(it), b.opt(it)) }
        }
        if (a is JSONArray && b is JSONArray) {
            if (a.length() != b.length()) return false
            return (0 until a.length()).all { same(a.opt(it), b.opt(it)) }
        }
        if (a is Number && b is Number) return a.toDouble() == b.toDouble()
        return a == b
    }

    // The fields of `now` that differ from `base`, as an object to write onto the live one. A
    // field missing from `now` is left out (nothing is deleted by an editor's Save).
    fun changed(base: JSONObject, now: JSONObject, fields: List<String>): JSONObject {
        val out = JSONObject()
        for (k in fields) {
            val v = now.opt(k) ?: continue
            if (!same(base.opt(k), v)) out.put(k, v)
        }
        return out
    }
}
