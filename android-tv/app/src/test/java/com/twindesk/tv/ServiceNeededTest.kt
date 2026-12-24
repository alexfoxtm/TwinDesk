// TwinDesk — GPL-3.0, see LICENSE.
// The TV's foreground service stays for a computer's session, for one being made, and for a phone
// that is the only one connected; with none of them it stops.
package com.twindesk.tv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceNeededTest {
    @Test
    fun aPhoneAloneKeepsIt() = assertTrue(serviceNeeded(linkConnected = false, linkState = "idle", phoneConnected = true))

    @Test
    fun aComputerKeepsIt() {
        assertTrue(serviceNeeded(linkConnected = true, linkState = "connected", phoneConnected = false))
        assertTrue(serviceNeeded(linkConnected = false, linkState = "connecting", phoneConnected = false))
    }

    @Test
    fun nothingConnectedStopsIt() {
        assertFalse(serviceNeeded(linkConnected = false, linkState = "idle", phoneConnected = false))
        assertFalse(serviceNeeded(linkConnected = false, linkState = "failed", phoneConnected = false))
    }
}
