// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileAppsTest {
    private data class Entry(
        val serial: Long,
        val type: String = "android.os.usertype.profile.MANAGED",
        val infoSerial: Long = serial,
        val quiet: Boolean = false,
        val unlocked: Boolean = true,
        val running: Boolean = true,
        val hasInfo: Boolean = true,
    )

    private class Source(private val entries: Map<String, Entry>) : ProfileSource<String> {
        val readApps = mutableListOf<String>()
        var foreground = true
        var authorized = true
        override fun me() = "own"
        override fun profiles() = entries.keys.toList()
        override fun serial(handle: String) = entries.getValue(handle).serial
        override fun info(handle: String): Pair<String?, Long>? {
            if (handle == "throws") throw SecurityException("synthetic access denied")
            return entries.getValue(handle).takeIf { it.hasInfo }?.let { it.type to it.infoSerial }
        }
        override fun quiet(handle: String) = entries.getValue(handle).quiet
        override fun unlocked(handle: String) = entries.getValue(handle).unlocked
        override fun running(handle: String) = entries.getValue(handle).running
        override fun foreground() = foreground
        override fun authorized() = authorized
        override fun apps(handle: String): List<ProfileAppRow> {
            readApps.add(handle)
            val secondLauncher = ProfileAppRow("com.app1", "Second launcher", "com.app1/.Other")
            val singleLaunchers = (1..2001).map { ProfileAppRow("com.app$it", "App $it", "com.app$it/.Main") }
            // Exercise both orders, including a second launcher listed beyond the row cap.
            val launchers = if (handle == "clone") listOf(secondLauncher) + singleLaunchers else singleLaunchers + secondLauncher
            return listOf(
                ProfileAppRow("com.twindesk.android", "TwinDesk", "com.twindesk.android/.Main"),
                ProfileAppRow("com.other", "Wrong component", "com.app/.Main"),
            ) + launchers
        }
    }

    @Test fun keepsOnlyVisibleManagedAndCloneProfilesAndReadyApps() {
        val source = Source(linkedMapOf(
            "own" to Entry(1),
            "work" to Entry(12),
            "clone" to Entry(95, "android.os.usertype.profile.CLONE"),
            "quiet" to Entry(22, quiet = true, unlocked = false),
            "locked" to Entry(23, unlocked = false),
        ) + (100L..109L).associate { "work$it" to Entry(it, quiet = true) })
        val rows = profileEntries(source, 35, true, "com.twindesk.android",
            mapOf("12" to "managed", "95" to "clone"))
        assertEquals(listOf("12", "95", "22", "23", "100", "101", "102", "103"), rows.map { it.key })
        assertEquals(listOf("managed", "clone"), rows.take(2).map { it.kind })
        assertEquals(listOf("ready", "ready", "paused", "locked"), rows.take(4).map { it.state })
        assertEquals(listOf("work", "clone"), source.readApps)
        assertTrue(rows.take(2).all { row -> row.apps.size == 2000 && row.apps.first().id == "com.app2" })
        assertTrue(rows.take(2).none { row -> row.apps.any { it.id == "com.app1" } })
        assertTrue(rows.drop(2).all { it.apps.isEmpty() })
        assertEquals("12", notifProfile(rows, 12))
        assertNull(notifProfile(rows, 22))
        assertNull(notifProfile(rows, 23))
    }

    @Test fun catalogChangesOnlyWhenAnAppOrProfileMoves() {
        val base = listOf(
            ProfileRow("12", "managed", "ready", listOf(ProfileAppRow("app.one", "One", "app.one/.Main"))),
            ProfileRow("95", "clone", "locked", emptyList()),
        )
        assertFalse(profileCatalogChanged(base, base.reversed()))
        assertFalse(profileCatalogChanged(base, listOf(base[0].copy(apps = listOf(base[0].apps[0].copy(name = "Renamed"))), base[1])))
        assertTrue(profileCatalogChanged(base, listOf(base[0].copy(state = "paused"), base[1])))
        assertTrue(profileCatalogChanged(base, listOf(base[0].copy(apps = listOf(ProfileAppRow("app.one", "One", "app.one/.Other"))), base[1])))
        assertTrue(profileCatalogChanged(base, listOf(base[0])))
        assertTrue(profileCatalogChanged(base, emptyList()))
    }

    @Test fun appDetailsRequireTheMacVerifiedFilterAndARunningUser() {
        val source = Source(linkedMapOf(
            "work" to Entry(12),
            "unverified" to Entry(22),
            "notRunning" to Entry(23, running = false),
            "clone" to Entry(95, "android.os.usertype.profile.CLONE"),
        ))
        // A missing or empty filter never grants app metadata, even when storage is unlocked.
        val empty = profileEntries(source, 35, true, "com.twindesk.android")
        assertEquals(listOf("locked", "locked", "locked", "locked"), empty.map { it.state })
        assertTrue(empty.all { it.apps.isEmpty() })
        assertTrue(source.readApps.isEmpty())

        val rows = profileEntries(source, 35, true, "com.twindesk.android",
            mapOf("12" to "managed", "95" to "clone", "22" to "clone", "23" to "managed"))
        assertEquals(listOf("12", "22", "23", "95"), rows.map { it.key })
        // 22 is visible and unlocked but its kind does not match the verified entry; 23 is verified
        // but not running, so the stopped-user check (not the filter) keeps it locked.
        assertEquals(listOf("ready", "locked", "locked", "ready"), rows.map { it.state })
        assertEquals(listOf("work", "clone"), source.readApps)
    }

    @Test fun parentForegroundAndLiveAuthorityGateAppDetails() {
        val source = Source(linkedMapOf("work" to Entry(12)))
        source.foreground = false
        assertTrue("a user switch away omits the catalog", profileEntries(source, 35, true,
            "com.twindesk.android", mapOf("12" to "managed")).isEmpty())
        assertTrue(source.readApps.isEmpty())

        source.foreground = true
        source.authorized = false
        val retired = profileEntries(source, 35, true, "com.twindesk.android", mapOf("12" to "managed"))
        assertEquals(listOf("locked"), retired.map { it.state })
        assertTrue(retired.all { it.apps.isEmpty() })
        assertTrue("no launcher read for a retired grant", source.readApps.isEmpty())
    }

    @Test fun refusesUnavailableAmbiguousAndExcludedProfiles() {
        val source = Source(linkedMapOf(
            "private" to Entry(13, "android.os.usertype.profile.PRIVATE"),
            "vendor" to Entry(14, "vendor.profile.CLONE"),
            "noInfo" to Entry(15, hasInfo = false),
            "mismatch" to Entry(16, infoSerial = 17),
            "invalid" to Entry(-1),
            "throws" to Entry(18),
            "ambiguous" to Entry(19, quiet = true),
            "duplicate" to Entry(19, quiet = true),
            "work" to Entry(12),
        ))
        assertTrue(profileEntries(source, 35, false, "com.twindesk.android").isEmpty())
        assertTrue(profileEntries(source, 34, true, "com.twindesk.android").isEmpty())
        assertTrue(source.readApps.isEmpty())
        val rows = profileEntries(source, 35, true, "com.twindesk.android", mapOf("12" to "managed"))
        assertEquals(listOf("12"), rows.map { it.key })
        assertEquals(listOf("work"), source.readApps)
        assertNull(notifProfile(rows, 13))
        assertNull(notifProfile(rows, 17))

        val manifest = File("src/main/AndroidManifest.xml").readText()
        for (token in listOf("ACCESS_HIDDEN_PROFILES", "INTERACT_ACROSS_PROFILES", "INTERACT_ACROSS_USERS",
            "MANAGE_USERS", "MODIFY_QUIET_MODE", "ROLE_HOME", "android.intent.category.HOME")) {
            assertFalse(token, manifest.contains(token))
        }
    }
}
