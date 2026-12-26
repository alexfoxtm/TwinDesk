// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// DeckPatch: only the fields an editor changed since it opened are written (DeckPatch.kt).
package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LazyApplication(LazyApplication.LazyLoad.ON)
class DeckPatchTest {
    private val fields = listOf("label", "x", "action")

    @Test fun onlyTheChangedField() {
        val base = JSONObject("""{"id":"t","x":0,"label":"A","action":{"k":"volume","what":"up"}}""")
        val now = JSONObject(base.toString()).put("label", "B")
        val patch = DeckPatch.changed(base, now, fields)
        assertEquals(setOf("label"), patch.keys().asSequence().toSet())
        assertEquals("B", patch.getString("label"))
    }

    @Test fun nothingChangedNothingToWrite() {
        val base = JSONObject("""{"id":"t","x":0,"label":"A","action":{"k":"volume","what":"up"}}""")
        assertTrue(DeckPatch.changed(base, JSONObject(base.toString()), fields).length() == 0)
    }

    @Test fun aChangedActionIsOneField() {
        val base = JSONObject("""{"label":"A","x":0,"action":{"k":"volume","what":"up"}}""")
        val now = JSONObject(base.toString()).put("action", JSONObject("""{"k":"media","what":"next"}"""))
        val patch = DeckPatch.changed(base, now, fields)
        assertEquals(setOf("action"), patch.keys().asSequence().toSet())
        assertEquals("media", patch.getJSONObject("action").getString("k"))
    }

    @Test fun keyOrderIsNotAChange() {
        val base = JSONObject("""{"label":"A","x":0,"action":{"k":"volume","what":"up"}}""")
        val reordered = JSONObject("""{"action":{"what":"up","k":"volume"},"x":0,"label":"A"}""")
        assertTrue(DeckPatch.changed(base, reordered, fields).length() == 0)
        assertFalse(DeckPatch.same(JSONObject("""{"a":1}"""), JSONObject("""{"a":2}""")))
    }
}
