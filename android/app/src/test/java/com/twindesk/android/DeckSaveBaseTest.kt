// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Galaxy sends for a Deck save (Deck.kt, shared/deck.js reads it): the revision of the
// last deck.layout as base, so the computer applies only this phone's changes. The same JSON
// fixture as the JS and iOS tests (shared/test/fixtures/deck-save.json).
package com.twindesk.android

import android.os.Looper
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DeckSaveBaseTest {
    private fun fixture(): JSONObject {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        while (dir != null && !File(dir, "shared/test/fixtures/deck-save.json").exists()) dir = dir.parentFile
        val file = File(requireNotNull(dir) { "shared/test/fixtures/deck-save.json not found from ${System.getProperty("user.dir")}" }, "shared/test/fixtures/deck-save.json")
        return JSONObject(file.readText())
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        core.link.write("ws", socket)
        core.link.write("host", Host("fixture", "Fixture", "mac", "192.0.2.1", 47800, "fixture-pin", "fixture-token", 0))
        core.link.write("state", "connected")
    }

    private fun saves(socket: RecordingSocket) = socket.frames.map { JSONObject(it) }.filter { it.optString("t") == Proto.T.DECK_SAVE }

    @Test fun saveCarriesTheBaseRevision() {
        val f = fixture()
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        val push = JSONObject()
            .put("t", Proto.T.DECK_LAYOUT)
            .put("rev", f.getString("rev"))
            .put("layout", f.getJSONObject("base"))
        core.deck.onMessage(Proto.T.DECK_LAYOUT, push)
        shadowOf(Looper.getMainLooper()).idle()
        core.deck.save(f.getJSONObject("edited"))
        val sent = saves(socket).single()
        assertEquals("the revision it was made from is the base", f.getString("rev"), sent.optString("base"))
        assertEquals("the edited layout is sent as it is", f.getJSONObject("edited").toString(), sent.getJSONObject("layout").toString())
    }

    @Test fun anOlderComputerSendsNoRevision() {
        val f = fixture()
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject().put("t", Proto.T.DECK_LAYOUT).put("layout", f.getJSONObject("base")))
        shadowOf(Looper.getMainLooper()).idle()
        core.deck.save(f.getJSONObject("edited"))
        assertFalse("with no revision, no base", saves(socket).single().has("base"))
    }

    @Test fun anEditThatWritesNothingSavesNothing() {
        val f = fixture()
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject().put("t", Proto.T.DECK_LAYOUT).put("rev", f.getString("rev")).put("layout", f.getJSONObject("base")))
        shadowOf(Looper.getMainLooper()).idle()
        core.deck.edit { } // a tile that is gone writes nothing
        assertTrue(saves(socket).isEmpty())
    }

    @Test fun theNewestRevisionIsTheBase() {
        val f = fixture()
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject().put("t", Proto.T.DECK_LAYOUT).put("rev", "r1").put("layout", f.getJSONObject("base")))
        shadowOf(Looper.getMainLooper()).idle()
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject().put("t", Proto.T.DECK_LAYOUT).put("rev", f.getString("rev")).put("layout", f.getJSONObject("base")))
        shadowOf(Looper.getMainLooper()).idle()
        core.deck.save(f.getJSONObject("edited"))
        assertEquals(f.getString("rev"), saves(socket).single().optString("base"))
    }
}
