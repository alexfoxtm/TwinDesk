package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PhoneAppsRecoveryTest {
    @Test fun requestedProfilesUseAnIndependentFullSnapshot() {
        val personal = listOf(PhoneAppRow("fixture.chat", "Personal Chat"))
        val catalog = listOf(
            ProfileRow("12", "clone", "ready", listOf(ProfileAppRow("fixture.chat", "Clone Chat", "fixture.chat/.Main"))),
            ProfileRow("15", "managed", "locked", emptyList()),
        )
        val legacy = phoneAppsResponse("version", "version", "request", rows = { personal })
        assertFalse(legacy.has("profiles"))
        assertFalse(legacy.has("profileRevision"))
        assertFalse(legacy.has("apps"))

        val revision = "1".repeat(32)
        val response = phoneAppsResponse("version", "version", "request", rows = { personal },
            profiles = ProfileAppsInventory(revision, profileAppsPayload(catalog)))
        assertEquals(revision, response.getString("profileRevision"))
        val profiles = response.getJSONArray("profiles")
        assertEquals("fixture.chat/.Main", profiles.getJSONObject(0).getJSONArray("apps").getJSONObject(0).getString("comp"))
        assertFalse(profiles.getJSONObject(1).has("apps"))
        assertEquals("Personal Chat", response.getJSONArray("apps").getJSONObject(0).getString("name"))
        assertEquals(0, profileAppsPayload(catalog, budget = 2).length())
    }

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

    @Test fun profileAccessAcceptsOnlyCanonicalUniqueEntries() {
        fun entry(key: String, kind: String) = JSONObject().put("key", key).put("kind", kind)
        fun filter(vararg entries: JSONObject) = profileAccessFilter(JSONArray().apply { entries.forEach(::put) })

        assertEquals(mapOf("12" to "managed", "95" to "clone"), filter(entry("12", "managed"), entry("95", "clone")))
        assertTrue(profileAccessFilter(null).isEmpty())
        assertTrue(profileAccessFilter(JSONArray()).isEmpty())
        assertTrue(filter(entry("012", "managed")).isEmpty())
        assertTrue(filter(entry("0", "managed")).isEmpty())
        assertTrue(filter(entry("-1", "managed")).isEmpty())
        assertTrue(filter(entry("12", "private")).isEmpty())
        assertTrue("a duplicate authorizes neither kind", filter(entry("12", "managed"), entry("12", "clone")).isEmpty())
        assertTrue("a malformed duplicate rejects the valid entry in either order",
            filter(entry("12", "managed"), entry("12", "private")).isEmpty())
        assertTrue("a malformed duplicate rejects the valid entry in either order",
            filter(entry("12", "private"), entry("12", "managed")).isEmpty())
        assertTrue("a missing kind still counts as the same key",
            filter(entry("12", "managed"), JSONObject().put("key", "12")).isEmpty())
        assertEquals(mapOf("12" to "managed"), filter(entry("12", "managed")))
        assertTrue("more than eight entries authorize nothing",
            filter(*Array(9) { entry("${it + 1}", "managed") }).isEmpty())
    }

    @Test fun unstableProfileReadsAreRepeatedThenWithheld() {
        val rows = listOf(ProfileRow("12", "managed", "ready", emptyList()))
        var generation = 0L
        var reads = 0
        assertEquals(rows, stableProfileSample(read = { reads++; rows }, generation = { generation }))
        assertEquals(1, reads)

        reads = 0
        assertNull(stableProfileSample(read = { reads++; generation++; rows }, generation = { generation }))
        assertEquals(3, reads)

        // A retired grant stops the retries before the next read, not after it.
        reads = 0
        assertNull(stableProfileSample(read = { reads++; rows }, generation = { generation },
            authorized = { false }))
        assertEquals(0, reads)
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
