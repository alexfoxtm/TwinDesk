// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// The viewer's start mode and size hold for a Mac's screen (pure, as ios/test/screen-start.swift).
class ExtendShapeTest {
    private val both = listOf("mirror", "extend")

    @Test fun aMacThatReshapesInPlaceStartsInExtend() {
        assertEquals("extend", ExtendShape.startMode(both, "", extendFill = true))
    }

    @Test fun theViewersOwnSavedChoiceWins() {
        assertEquals("mirror", ExtendShape.startMode(both, "mirror", extendFill = true))
        assertEquals("extend", ExtendShape.startMode(both, "extend", extendFill = true))
    }

    // An older Mac (no extendFill) starts as build 118 did, whatever this viewer saved with a newer Mac.
    @Test fun anOlderMacStartsInMirrorAsBefore() {
        assertEquals("mirror", ExtendShape.startMode(both, "", extendFill = false))
        assertEquals("mirror", ExtendShape.startMode(both, "extend", extendFill = false))
        assertEquals("extend", ExtendShape.startMode(listOf("extend"), "", extendFill = false))
        assertEquals(ExtendShape.Start(mode = "mirror"), ExtendShape.start(both, "extend", false, "", false))
        assertEquals(ExtendShape.Start(displayId = "1"), ExtendShape.start(both, "extend", false, "1", true))
    }

    // A real display picked earlier (in this viewer or on the Mac) is sent back on reopen, as build 118 did;
    // the main display alone is Mirror's default, not a pick, so Extend stays the default there.
    @Test fun anExplicitDisplayPickSurvivesAReopen() {
        assertEquals(ExtendShape.Start(displayId = "2"), ExtendShape.start(both, "", true, "2", false))
        assertEquals(ExtendShape.Start(displayId = "2"), ExtendShape.start(both, "extend", true, "2", false))
        assertEquals(ExtendShape.Start(mode = "extend"), ExtendShape.start(both, "", true, "1", true))
        assertEquals(ExtendShape.Start(displayId = "1"), ExtendShape.start(both, "mirror", true, "1", true))
        assertEquals(ExtendShape.Start(mode = "extend"), ExtendShape.start(both, "", true, "", false))
        assertEquals(ExtendShape.Start(mode = "mirror"), ExtendShape.start(both, "mirror", true, "", false))
    }

    @Test fun extendNotOfferedStartsInMirror() {
        assertEquals("mirror", ExtendShape.startMode(listOf("mirror"), "", extendFill = true))
        assertEquals("mirror", ExtendShape.startMode(listOf("mirror"), "extend", extendFill = true))
        assertEquals("mirror", ExtendShape.startMode(emptyList(), "", extendFill = true))
        assertEquals("extend", ExtendShape.startMode(both, "custom", extendFill = true))
    }

    // The Screen page marks the mode in use even while the Mac is not sharing, so the choice is
    // visible before it starts. A real display pick reads as Mirror, and one segment is always marked.
    @Test fun theScreenPageMarksOneMode() {
        assertEquals("extend", ExtendShape.shownMode("extend", "", both))
        assertEquals("mirror", ExtendShape.shownMode("mirror", "", both))
        assertEquals("mirror", ExtendShape.shownMode("custom", "2", both))
        assertEquals("mirror", ExtendShape.shownMode("custom", "", both))
        assertEquals("mirror", ExtendShape.shownMode("", "", both))
        assertEquals("mirror", ExtendShape.shownMode("extend", "", listOf("mirror")))
        assertEquals("extend", ExtendShape.shownMode("mirror", "", listOf("extend")))
        assertEquals("mirror", ExtendShape.shownMode("", "", emptyList()))
    }

    @Test fun mirrorFillsByDefaultAndASavedScaleWins() {
        assertEquals("fill", ExtendShape.viewScale(""))
        assertEquals("fit", ExtendShape.viewScale("fit"))
        assertEquals("actual", ExtendShape.viewScale("actual"))
        assertEquals("fill", ExtendShape.viewScale("custom"))
    }

    @Test fun aPaneChangeWaitsOnlyForAnOlderMacWhileSharing() {
        assertTrue(ExtendShape.holdsSize(sharing = true, paneChange = true, extendFill = false))
        assertFalse(ExtendShape.holdsSize(sharing = true, paneChange = true, extendFill = true))
        assertFalse(ExtendShape.holdsSize(sharing = true, paneChange = false, extendFill = false))
        assertFalse(ExtendShape.holdsSize(sharing = false, paneChange = true, extendFill = false))
    }
}
