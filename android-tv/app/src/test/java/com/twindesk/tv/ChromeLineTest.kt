// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The header's lines and dot: a ping moves only the link line, a pairing or an error is announced,
// and the connecting line names a computer even before its name is known.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChromeLineTest {
    private fun line(
        pairingName: String? = null, phonePairName: String? = null, connected: Boolean = false,
        phoneConnected: Boolean = false, connecting: Boolean = false, message: String = "",
        discoveryError: String = "", hostName: String? = null, rttMs: Long? = null, phoneName: String = "",
    ) = ChromeLine.of(pairingName, phonePairName, connected, phoneConnected, connecting, message, discoveryError, hostName, rttMs, phoneName)

    @Test
    fun aPingMovesOnlyTheLinkLine() {
        val a = line(connected = true, hostName = "Mac", rttMs = 12)
        val b = line(connected = true, hostName = "Mac", rttMs = 34)
        assertEquals(a.status, b.status)
        assertEquals(a.dot, b.dot)
        assertEquals(a.dotState, b.dotState)
        assertEquals(a.live, b.live)
        assertNotEquals(a.link, b.link)
        assertEquals("Mac, 12 ms", a.link)
        assertEquals("Mac, 34 ms", b.link)
        assertEquals("Mac", line(connected = true, hostName = "Mac").link)
        assertFalse("the ping line is never announced", a.live)
    }

    @Test
    fun connectedIsAGreenDot() {
        val l = line(connected = true, hostName = "Mac", rttMs = 12)
        assertEquals(ChromeLine.GREEN, l.dot)
        assertEquals("Connected", l.dotState)
        assertEquals("", l.status)
        assertEquals("Connected", line(connected = true).link)
    }

    @Test
    fun connectingIsAmberAndNamesTheComputer() {
        val l = line(connecting = true, hostName = "Mac")
        assertEquals(ChromeLine.AMBER, l.dot)
        assertEquals("Connecting", l.dotState)
        assertEquals("Connecting to Mac…", l.status)
        assertEquals("Connecting…", l.link)
        assertFalse("connecting is not a result", l.live)
        assertEquals("Connecting to your computer…", line(connecting = true).status)
    }

    @Test
    fun pairingNamesTheComputerAndIsAnnounced() {
        val l = line(pairingName = "Mac")
        assertEquals("Pairing with Mac", l.status)
        assertEquals("Pairing", l.link)
        assertEquals("Pairing", l.dotState)
        assertEquals(ChromeLine.AMBER, l.dot)
        assertTrue(l.live)
    }

    @Test
    fun aPhonePairingIsNotShownAsNotConnected() {
        val l = line(phonePairName = "Pixel")
        assertEquals("Pairing with Pixel", l.status)
        assertEquals("Pairing", l.link)
        assertTrue(l.live)
    }

    @Test
    fun aPhoneOnItsOwnIsGreen() {
        val l = line(phoneConnected = true, phoneName = "Pixel")
        assertEquals("Pixel", l.link)
        assertEquals(ChromeLine.GREEN, l.dot)
        assertEquals("Connected", l.dotState)
    }

    @Test
    fun aMessageAndADiscoveryErrorShowAndAreAnnounced() {
        assertEquals("Busy with another device", line(message = "Busy with another device").status)
        assertTrue(line(message = "Busy with another device").live)
        assertEquals("No network", line(discoveryError = "No network").status)
        assertTrue(line(discoveryError = "No network").live)
    }

    @Test
    fun theDefaultLine() {
        val l = line()
        assertEquals("Not connected. Open TwinDesk on your computer, on the same network as this TV.", l.status)
        assertEquals("Not connected", l.link)
        assertEquals(ChromeLine.GREY, l.dot)
        assertEquals("Not connected", l.dotState)
        assertFalse(l.live)
    }
}
