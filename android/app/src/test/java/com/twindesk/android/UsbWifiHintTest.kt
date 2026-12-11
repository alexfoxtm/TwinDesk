// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// When Connection says a USB computer is not on Wi-Fi yet.
class UsbWifiHintTest {
    @Test fun wiredAndPresentHidesTheHint() {
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("mac-1")))
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other", "mac-1")))
    }

    @Test fun wiredAndAbsentShowsTheHint() {
        assertTrue(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = emptyList()))
        assertTrue(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other")))
    }

    @Test fun notWiredHidesTheHint() {
        assertFalse(showUsbWifiHint(false, discoveryRunning = true, hostId = "mac-1", nearbyIds = emptyList()))
        assertFalse(showUsbWifiHint(false, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other")))
    }

    @Test fun discoveryNotRunningHidesTheHint() {
        assertFalse(showUsbWifiHint(true, discoveryRunning = false, hostId = "mac-1", nearbyIds = emptyList()))
        assertFalse(showUsbWifiHint(true, discoveryRunning = false, hostId = "mac-1", nearbyIds = listOf("other")))
    }
}
