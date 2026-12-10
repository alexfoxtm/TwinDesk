// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// The charging limit alert's decision (PhoneInfo.chargeLimitReached), without a device.
class ChargeLimitTest {
    @Test
    fun alertsOncePerUpwardCrossingWhilePlugged() {
        assertTrue(chargeLimitReached(79, 80, true, 80))
        assertTrue(chargeLimitReached(79, 85, true, 80))
        assertTrue(chargeLimitReached(99, 100, true, 100))
        assertFalse("at the limit is not a new crossing", chargeLimitReached(80, 80, true, 80))
        assertFalse("above it is not a new crossing", chargeLimitReached(80, 81, true, 80))
        assertFalse("dropping is not a crossing", chargeLimitReached(81, 79, true, 80))
        // Dropping below arms it again: the next upward crossing alerts.
        assertTrue(chargeLimitReached(79, 80, true, 80))
    }

    @Test
    fun staysQuietWithoutALimit() {
        assertFalse(chargeLimitReached(79, 80, true, 0))
        assertFalse(chargeLimitReached(79, 80, true, -1))
        assertFalse(chargeLimitReached(79, 80, true, 101))
    }

    @Test
    fun staysQuietWhenUnplugged() {
        assertFalse(chargeLimitReached(79, 80, false, 80))
    }

    @Test
    fun ignoresMissingOrImpossibleReadings() {
        assertFalse("the first reading only sets the baseline", chargeLimitReached(null, 80, true, 80))
        assertFalse(chargeLimitReached(79, null, true, 80))
        assertFalse(chargeLimitReached(-1, 80, true, 80))
        assertFalse(chargeLimitReached(79, 101, true, 80))
        assertFalse("a limit of 79 is already reached at 79", chargeLimitReached(79, 80, true, 79))
    }
}
