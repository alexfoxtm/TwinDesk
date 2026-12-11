// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class SearchRoutingTest {
    @Test
    fun doctorAndWirelessDebuggingOpenConnection() {
        val items = Search.items(Tab.entries.map { it.name to it.title }, unlockAvailable = false)

        for (label in listOf("Connection Doctor", "Wireless debugging")) {
            val result = Search.match(label, items).firstOrNull()
            assertEquals(label, result?.en)
            assertEquals(label, Tab.Connection.name, result?.page)
        }
    }

    @Test
    fun biometricUnlockRequiresTheGeneralSectionToBeAvailable() {
        val pages = listOf(Tab.General.name to Tab.General.title)
        val visible = Search.match("biometric unlock", Search.items(pages, unlockAvailable = true))
        assertEquals("Biometric unlock", visible.firstOrNull()?.en)
        assertEquals(Tab.General.name, visible.firstOrNull()?.page)

        val hidden = Search.match("biometric unlock", Search.items(pages, unlockAvailable = false))
        assertFalse(hidden.any { it.en == "Biometric unlock" })
    }
}
