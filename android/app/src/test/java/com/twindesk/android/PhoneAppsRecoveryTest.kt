package com.twindesk.android

import org.junit.Assert.*
import org.junit.Test

class PhoneAppsRecoveryTest {
    @Test fun unchangedMetadataSkipsIconsAndUpdatesChangeTheDigest() {
        val config = listOf("en-US", "night", "icons")
        val first = listOf("fixture.a", "Launcher", "updated-at-1", "label-1", "icon-1")
        val other = listOf("fixture.b", "Launcher", "updated-at-1", "label-1", "icon-2")
        val version = phoneAppsVersion(config, listOf(first, other))
        assertEquals(version, phoneAppsVersion(config, listOf(other, first)))
        assertNotEquals(version, phoneAppsVersion(config, listOf(other)))
        assertNotEquals(version, phoneAppsVersion(config, listOf(first.dropLast(1) + "icon-3", other)))
        assertNotEquals(version, phoneAppsVersion(config, listOf(first.toMutableList().apply { set(2, "updated-at-2") }, other)))
        assertNotEquals(version, phoneAppsVersion(listOf("fr", "night", "icons"), listOf(first, other)))

        var builds = 0
        fun rows(): List<PhoneAppRow> {
            builds++
            return listOf(PhoneAppRow("fixture.a", "Fixture"))
        }
        val unchanged = phoneAppsResponse(version, version, "fixture-request", rows = ::rows)
        assertEquals(version, unchanged.getString("version"))
        assertEquals("fixture-request", unchanged.getString("requestId"))
        assertFalse(unchanged.has("apps"))
        assertEquals(0, builds)
        assertEquals(1, phoneAppsResponse(version, null, rows = ::rows).getJSONArray("apps").length())
        assertEquals(1, phoneAppsResponse(version, "old-version", rows = ::rows).getJSONArray("apps").length())
        assertEquals(2, builds)
    }

    @Test fun serializedBudgetKeepsAllLabelsAndOnlyFitsOptionalIcons() {
        val rows = List(249) { PhoneAppRow("fixture.app$it", "앱 \"quoted\" \\ 📱 $it") }
        val icon = "data:image/png;base64," + "a/+=".repeat(32)
        val normal = phoneAppsResponse("version", null, rows = { rows }, icon = { _, _ -> icon })
        val normalApps = normal.getJSONArray("apps")
        assertEquals(rows.size, normalApps.length())
        assertEquals(icon, normalApps.getJSONObject(rows.lastIndex).getString("icon"))
        assertFalse(normal.has("requestId"))

        val oversized = "data:image/png;base64," + "a/+=".repeat(13_000)
        val limited = phoneAppsResponse("version", null, "request", rows = { rows },
            icon = { index, _ -> if (index == 0) oversized.repeat(2) else oversized })
        val limitedApps = limited.getJSONArray("apps")
        assertTrue(limited.toString().toByteArray(Charsets.UTF_8).size <= Proto.MAX_PAYLOAD / 4)
        assertEquals(rows.size, limitedApps.length())
        assertFalse(limitedApps.getJSONObject(0).has("icon"))
        assertTrue((1 until rows.size).any { limitedApps.getJSONObject(it).has("icon") })
        assertTrue((1 until rows.size).any { !limitedApps.getJSONObject(it).has("icon") })
        rows.forEachIndexed { index, row ->
            assertEquals(row.id, limitedApps.getJSONObject(index).getString("id"))
            assertEquals(row.name, limitedApps.getJSONObject(index).getString("name"))
        }

        val namesOnly = phoneAppsResponse("version", null, rows = { rows })
        assertFalse(namesOnly.getJSONArray("apps").getJSONObject(0).has("icon"))
        val empty = phoneAppsResponse("version", null, rows = { emptyList() })
        assertEquals(0, empty.getJSONArray("apps").length())
    }

    @Test fun viewerRetriesAreBoundedAndCannotSurviveRevocationOrReplacement() {
        var now = 0L
        var active = true
        var reoffers = 0
        val tasks = mutableListOf<Pair<Long, () -> Unit>>()
        val retry = ViewerRetry { now }
        fun arm() = retry.schedule({ delay, task -> tasks.add(delay to task) }, { active }) { reoffers++ }
        arm()
        assertEquals(listOf(4_500L, 9_000L), tasks.map { it.first })
        now = 4_500L
        tasks[0].second()
        assertEquals(1, reoffers)
        active = false
        tasks[1].second()
        assertEquals(1, reoffers)
        active = true
        retry.cancel()
        tasks[1].second()
        assertEquals(1, reoffers)
        arm()
        now = 17_000L
        tasks.last().second()
        assertEquals(1, reoffers)
    }
}
