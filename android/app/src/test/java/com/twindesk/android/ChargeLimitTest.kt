// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChargeLimitTest {
    @Test
    fun notifiesOncePerUpwardCrossingWhileCharging() {
        assertTrue(shouldNotifyChargeLimit(79, 80, true, 80))
        assertFalse(shouldNotifyChargeLimit(80, 80, true, 80))
        assertFalse(shouldNotifyChargeLimit(80, 81, true, 80))
        assertFalse(shouldNotifyChargeLimit(81, 79, true, 80))
        assertTrue(shouldNotifyChargeLimit(79, 81, true, 80))
        assertTrue(shouldNotifyChargeLimit(99, 100, true, 100))
    }

    @Test
    fun ignoresOffNotChargingAndUnknownLevels() {
        assertFalse(shouldNotifyChargeLimit(79, 80, true, 0))
        assertFalse(shouldNotifyChargeLimit(79, 80, false, 80))
        assertFalse(shouldNotifyChargeLimit(null, 80, true, 80))
        assertFalse(shouldNotifyChargeLimit(79, null, true, 80))
    }

    @Test
    fun chargeNotificationIdIsNotReserved() {
        val id = Notify.ID_CHARGE_LIMIT
        val reserved = id in 1..22 || id in setOf(30, 31, 50) || id >= 900
        assertFalse("Charge notification ID $id is reserved", reserved)
    }
}
