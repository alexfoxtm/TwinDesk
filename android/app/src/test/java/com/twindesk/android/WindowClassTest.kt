// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The window size class and the navigation it picks. The breakpoints are WindowSizeClass's,
// so a Fold's inner screen follows its actual window, not the device model.
package com.twindesk.android

import androidx.compose.ui.unit.IntRect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WindowClassTest {
    @Test
    fun theWidthBreakpointsAreCompactMediumAndExpanded() {
        assertEquals(WidthClass.Compact, windowClass(599, 800).width)
        assertEquals(WidthClass.Medium, windowClass(600, 800).width)
        assertEquals(WidthClass.Medium, windowClass(839, 800).width)
        assertEquals(WidthClass.Expanded, windowClass(840, 800).width)
        assertEquals(WidthClass.Expanded, windowClass(1200, 800).width)
    }

    @Test
    fun theHeightBreakpointIsCompact() {
        assertTrue(windowClass(800, 479).compactHeight)
        assertFalse(windowClass(800, 480).compactHeight)
    }

    @Test
    fun theShellNavigationTable() {
        fun nav(width: Int, height: Int, hinge: WindowHinge? = null) = shellNav(windowClass(width, height), hinge)
        // Width alone: compact keeps the bottom bar, medium and expanded get the sidebar.
        assertEquals(ShellNav.Bottom, nav(411, 891))
        assertEquals(ShellNav.Sidebar, nav(700, 891))
        assertEquals(ShellNav.Sidebar, nav(1000, 891))
        // A phone in landscape: wide, but too short for the sidebar.
        assertEquals(ShellNav.Bottom, nav(891, 411))
        // The hinge wins over the width: a book fold uses the hinge side, a tabletop the lower pane.
        val book = WindowHinge(IntRect(0, 0, 0, 0), true, true, true, true)
        val tabletop = WindowHinge(IntRect(0, 400, 400, 420), false, true, true, true)
        assertEquals(ShellNav.Sidebar, nav(411, 891, book))
        assertEquals(ShellNav.Bottom, nav(1000, 891, tabletop))
        // A half-open hinge that does not split the window is not a fold for this choice.
        assertEquals(ShellNav.Bottom, nav(411, 891, tabletop.copy(halfOpen = false)))
    }
}
