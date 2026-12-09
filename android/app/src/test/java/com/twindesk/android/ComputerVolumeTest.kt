// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerVolumeTest {
    @Test fun stepsByFivePercentAndClampsAtTheEnds() {
        assertEquals(0.55, nextComputerVolume(0.50, 1))
        assertEquals(0.45, nextComputerVolume(0.50, -1))
        assertEquals(0.55, nextComputerVolume(0.504, 1))
        assertEquals(1.0, nextComputerVolume(0.98, 1))
        assertEquals(0.0, nextComputerVolume(0.02, -1))
        assertEquals(1.0, nextComputerVolume(1.0, 1))
        assertEquals(0.0, nextComputerVolume(0.0, -1))
    }

    @Test fun rejectsInvalidLevelsAndDirections() {
        assertNull(nextComputerVolume(-0.01, 1))
        assertNull(nextComputerVolume(Double.NaN, 1))
        assertNull(nextComputerVolume(Double.POSITIVE_INFINITY, 1))
        assertNull(nextComputerVolume(1.01, 1))
        assertNull(nextComputerVolume(0.50, 0))
    }

    @Test fun rapidPressesSendTheLatestTargetAtTheNextWindow() {
        val volume = ComputerVolume()
        assertTrue(volume.keyDown(1, 0L, false, 0.50, 0L))
        assertEquals(0.55, volume.target)
        assertEquals(0.55, volume.takeSend(0L))
        assertTrue(volume.keyUp(1, 0L))
        assertNull(volume.pendingSendAt)

        assertTrue(volume.keyDown(1, 50L, false, 0.50, 50L))
        assertEquals(0.60, volume.target)
        assertNull(volume.takeSend(50L))
        assertEquals(150L, volume.pendingSendAt)
        assertTrue(volume.keyUp(1, 50L))
        assertNull(volume.takeSend(149L))
        assertEquals(0.60, volume.takeSend(150L))
        assertNull(volume.takeSend(150L))

        volume.report(0.604)
        assertNull(volume.target)
    }

    @Test fun holdingAtEitherLimitKeepsTheTargetWithoutSending() {
        for ((level, direction) in listOf(1.0 to 1, 0.0 to -1)) {
            val volume = ComputerVolume()
            assertTrue(volume.keyDown(direction, 0L, false, level, 0L))
            assertEquals(level, volume.target)
            assertNull(volume.takeSend(0L))

            for (now in listOf(350L, 700L)) {
                volume.report(level)
                assertNull(volume.target)
                assertTrue(volume.keyDown(direction, 0L, true, level, now))
                assertEquals(level, volume.target)
                assertNull(volume.takeSend(now))
            }
        }

        val volume = ComputerVolume()
        assertTrue(volume.keyDown(1, 0L, false, 0.98, 0L))
        assertEquals(1.0, volume.takeSend(0L))
        assertNull(volume.takeSend(150L))
        volume.report(1.0)
        assertTrue(volume.keyDown(1, 0L, true, 1.0, 350L))
        assertEquals(1.0, volume.target)
        assertNull(volume.takeSend(350L))
    }

    @Test fun onlyAnOwnedKeyDownConsumesItsRelease() {
        val volume = ComputerVolume()
        val unavailable = listOf(
            reportedComputerVolume(false, 0.50, true),
            reportedComputerVolume(true, null, null),
            reportedComputerVolume(true, 0.50, false),
            reportedComputerVolume(true, -1.0, true),
        )
        for (level in unavailable) {
            assertFalse(volume.keyDown(1, 0L, false, level, 0L))
            assertFalse(volume.keyDown(1, 0L, true, 0.50, 50L))
            assertFalse(volume.keyUp(1, 0L))
            assertNull(volume.takeSend(150L))
        }

        assertTrue(volume.keyDown(-1, 200L, false, 0.50, 200L))
        assertEquals(0.45, volume.takeSend(200L))
        volume.report(null)
        assertTrue(volume.keyUp(-1, 200L))
        assertNull(volume.takeSend(350L))
    }
}
