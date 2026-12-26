// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TvHotPathPerfTest {
    @Test fun discoveryKeepsInvitePriorityAndStableLowercaseOrder() {
        val discovery = Discovery(RuntimeEnvironment.getApplication(), { "tv" to "TV" }, {}, {})
        val names = listOf("Studio", "Den", "İstanbul", "Åbo", "Bedroom", "DEN", "Office", "MacBook",
            "Kitchen", "Zürich", "Desk", "Library", "Lab", "Patio", "Garage", "Basement")
        names.forEachIndexed { i, name ->
            val id = "host-$i"
            discovery.found[id] = Found(id, name, "mac", "", 1, "", 0, i % 4 == 0)
        }
        fun reference() = discovery.found.values.sortedWith(
            compareByDescending<Found> { it.invited }.thenBy { it.name.lowercase() })
        val expected = reference().toMutableList()
        allocations("100 discovery lists with one refreshed host per read") {
            repeat(100) {
                val i = it % expected.size
                val refreshed = expected[i].copy(lastSeen = it.toLong())
                discovery.found[refreshed.id] = refreshed
                expected[i] = refreshed
                assertEquals(expected, discovery.list())
            }
        }
        discovery.clearInvite("host-0")
        discovery.found["host-1"] = discovery.found.getValue("host-1").copy(name = "Attic")
        assertEquals(reference(), discovery.list())
    }

    @Test fun pairedNamesFollowStoredGuestsEvenAfterInvalidData() {
        val app = RuntimeEnvironment.getApplication()
        val phones = Tv.get(app).phones
        val prefs = app.getSharedPreferences("phones", 0)
        val expected = List(4) { "phone-$it" to "Phone $it" }
        val guests = JSONObject()
        for ((id, name) in expected) guests.put(id, JSONObject().put("name", name))
        prefs.edit().putString("guests", guests.toString()).commit()
        allocations("100 paired phone lists") {
            repeat(100) { assertEquals(expected, phones.paired()) }
        }
        val previous = phones.paired()
        phones.forget("phone-0")
        assertEquals(expected.drop(1), phones.paired())
        assertEquals(expected, previous)
        prefs.edit().putString("guests", "broken").commit()
        assertTrue(phones.paired().isEmpty())
        prefs.edit().putString("guests", """{"a":{"name":"Den"},"b":false}""").commit()
        assertEquals(listOf("a" to "Den", "b" to "Phone"), phones.paired())
        prefs.edit().clear().commit()
        assertTrue(phones.paired().isEmpty())
    }
}
