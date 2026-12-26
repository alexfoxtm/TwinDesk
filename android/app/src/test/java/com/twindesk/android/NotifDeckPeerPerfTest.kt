// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class NotifDeckPeerPerfTest {
    @Test fun wireHexKeepsLeadingZerosAndUnsignedLowercaseBytes() {
        for (bytes in listOf(byteArrayOf(), ByteArray(256) { it.toByte() }, ByteArray(32) { (it * 17).toByte() })) {
            assertEquals(bytes.joinToString("") { "%02x".format(it) }, bytes.hex())
        }
    }

    @Test fun deckKeepsFirstMatchesAndIgnoresUnknownOrMalformedEntries() {
        for (entry in DeckCatalog.ENTRIES) {
            val action = entry.action()
            assertSame(entry.id, DeckCatalog.entry(action), deckEntry(action))
            action.put("what", "unknown")
            assertSame(entry.id, DeckCatalog.entry(action), deckEntry(action))
        }
        assertNull(deckEntry(null))
        assertNull(deckEntry(JSONObject().put("k", "unknown")))

        val first = JSONObject().put("name", "Music")
        val mix = JSONArray().put(JSONObject.NULL).put("bad").put(first).put(JSONObject().put("name", "Music"))
        assertSame(first, mix.firstDeckObject { it.optString("name") == "Music" })
        assertNull(mix.firstDeckObject { it.optString("name") == "missing" })
        assertNull((null as JSONArray?).firstDeckObject { true })
    }
}
