// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// When Connection says a USB computer is not on Wi-Fi yet.
class UsbWifiHintTest {
    @Test fun wiredAndPresentHidesTheHint() {
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("mac-1"), lanBlocked = false))
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other", "mac-1"), lanBlocked = false))
    }

    @Test fun wiredAndAbsentShowsTheHint() {
        assertTrue(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = emptyList(), lanBlocked = false))
        assertTrue(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other"), lanBlocked = false))
    }

    @Test fun notWiredHidesTheHint() {
        assertFalse(showUsbWifiHint(false, discoveryRunning = true, hostId = "mac-1", nearbyIds = emptyList(), lanBlocked = false))
        assertFalse(showUsbWifiHint(false, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other"), lanBlocked = false))
    }

    @Test fun discoveryNotRunningHidesTheHint() {
        assertFalse(showUsbWifiHint(true, discoveryRunning = false, hostId = "mac-1", nearbyIds = emptyList(), lanBlocked = false))
        assertFalse(showUsbWifiHint(true, discoveryRunning = false, hostId = "mac-1", nearbyIds = listOf("other"), lanBlocked = false))
    }

    @Test fun lanBlockedHidesTheHint() {
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = emptyList(), lanBlocked = true))
        assertFalse(showUsbWifiHint(true, discoveryRunning = true, hostId = "mac-1", nearbyIds = listOf("other"), lanBlocked = true))
    }
}
