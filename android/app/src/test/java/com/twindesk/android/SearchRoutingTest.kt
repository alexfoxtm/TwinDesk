// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class SearchRoutingTest {
    @Test
    fun doctorAndWirelessDebuggingOpenConnection() {
        val items = Search.items(Tab.entries.map { it.name to it.title }, unlockAvailable = false, profileAvailable = true)

        for (label in listOf("Connection Doctor", "Wireless debugging")) {
            val result = Search.match(label, items).firstOrNull()
            assertEquals(label, result?.en)
            assertEquals(label, Tab.Connection.name, result?.page)
        }
    }

    @Test
    fun biometricUnlockRequiresTheGeneralSectionToBeAvailable() {
        val pages = listOf(Tab.General.name to Tab.General.title)
        val visible = Search.match("biometric unlock", Search.items(pages, unlockAvailable = true, profileAvailable = true))
        assertEquals("Biometric unlock", visible.firstOrNull()?.en)
        assertEquals(Tab.General.name, visible.firstOrNull()?.page)

        val hidden = Search.match("biometric unlock", Search.items(pages, unlockAvailable = false, profileAvailable = true))
        assertFalse(hidden.any { it.en == "Biometric unlock" })
    }

    @Test
    fun profileAppsSearchEntryFollowsTheSameAvailabilityAsItsControl() {
        val pages = Tab.entries.map { it.name to it.title }
        val shown = Search.match("apps from work and clone profiles", Search.items(pages, unlockAvailable = true, profileAvailable = true))
        assertEquals("Apps from work and clone profiles", shown.firstOrNull()?.en)
        val hidden = Search.match("apps from work and clone profiles", Search.items(pages, unlockAvailable = true, profileAvailable = false))
        assertFalse(hidden.any { it.en == "Apps from work and clone profiles" })
    }
}
