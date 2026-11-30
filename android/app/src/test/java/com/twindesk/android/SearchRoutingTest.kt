// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test

class SearchRoutingTest {
    @Test
    fun doctorAndWirelessDebuggingOpenConnection() {
        val items = Search.items(Tab.entries.map { it.name to it.title })

        for (label in listOf("Connection Doctor", "Wireless debugging")) {
            val result = Search.match(label, items).firstOrNull()
            assertEquals(label, result?.en)
            assertEquals(label, Tab.Connection.name, result?.page)
        }
    }
}
