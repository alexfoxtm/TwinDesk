// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The focus after a rebuilt page: the same control by identity, else the nearest one, else the
// selected rail tab. Never nothing, and never the rail's first tab.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FocusKeeperTest {
    @Test
    fun theSameControlKeepsTheFocus() {
        assertEquals("send", FocusKeeper.next("send", 1, listOf("a", "send", "b"), "tab:files", take = false))
    }

    @Test
    fun aGoneControlGoesToItsNeighbour() {
        // Middle gone: the control now at its old index.
        assertEquals("c", FocusKeeper.next("b", 1, listOf("a", "c"), "tab:files", false))
        // Past the end: the last one.
        assertEquals("c", FocusKeeper.next("d", 3, listOf("a", "c"), "tab:files", false))
        // First gone: the new first.
        assertEquals("x", FocusKeeper.next("a", 0, listOf("x", "y"), "tab:files", false))
    }

    @Test
    fun anEmptyPageFallsBackToTheSelectedTab() {
        assertEquals("tab:about", FocusKeeper.next("send", 2, emptyList(), "tab:about", false))
    }

    @Test
    fun aPageWithNoControlAndNoTakenFocusLeavesTheRailAlone() {
        assertNull(FocusKeeper.next(null, 0, listOf("a"), "tab:about", false))
        assertNull(FocusKeeper.next(null, 0, emptyList(), "tab:about", false))
    }

    @Test
    fun aPairingCodeTakesTheFirstControl() {
        assertEquals("match", FocusKeeper.next(null, 0, listOf("match", "cancel"), "tab:connection", true))
        assertEquals("tab:connection", FocusKeeper.next(null, 0, emptyList(), "tab:connection", true))
    }
}
