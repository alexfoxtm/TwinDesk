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
        assertEquals("extend", ExtendShape.startMode(both, "extend", extendFill = false))
    }

    @Test fun anOlderMacStartsInMirrorAsBefore() {
        assertEquals("mirror", ExtendShape.startMode(both, "", extendFill = false))
    }

    @Test fun extendNotOfferedStartsInMirror() {
        assertEquals("mirror", ExtendShape.startMode(listOf("mirror"), "", extendFill = true))
        assertEquals("mirror", ExtendShape.startMode(listOf("mirror"), "extend", extendFill = true))
        assertEquals("mirror", ExtendShape.startMode(emptyList(), "", extendFill = true))
        assertEquals("extend", ExtendShape.startMode(both, "custom", extendFill = true))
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
