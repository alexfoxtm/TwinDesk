// TwinDesk — GPL-3.0, see LICENSE.
// Discovery.lanBlocked (ported in f992ba05, upstream d419ad22): Android 17 refuses TwinDesk's UDP
// sends with EPERM while Nearby devices is not allowed. That refusal must raise lanBlocked, which is
// what shows LanBlockedNote and its "Open permissions" action, and it must clear once a packet gets
// through. shared/test/android-lnp.js pins only the manifest permission contract.
package com.twindesk.android

import android.system.ErrnoException
import android.system.OsConstants
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.SocketAddress
import java.net.SocketException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class DiscoveryLanBlockedTest {
    // send() is the one call Discovery makes to the network; the rest of the chain
    // (exception -> Sent.REFUSED -> blocked() -> lanBlocked) is the ported code under test.
    private class FakeSocket : DatagramSocket(null as SocketAddress?) {
        var failure: Throwable? = null
        var delivered = 0
        override fun send(p: DatagramPacket) {
            failure?.let { throw it }
            delivered++
        }
    }

    private fun discovery(socket: FakeSocket, onChange: () -> Unit = {}): Discovery =
        Discovery(
            RuntimeEnvironment.getApplication(),
            { JSONObject().put("id", "phone").put("name", "Phone") },
            onChange,
            {},
        ).also { it.write("sock", socket) }

    // One beacon with every send failing this way: does Android's refusal show as lanBlocked?
    private fun blockedBy(failure: Throwable): Boolean {
        val d = discovery(FakeSocket().apply { this.failure = failure })
        d.beacon()
        return d.lanBlocked
    }

    @Test fun epermIsAndroidRefusingInEveryShapeItArrives() {
        assertTrue(blockedBy(ErrnoException("sendto", OsConstants.EPERM)))
        assertTrue(blockedBy(IOException("sendto failed: EPERM (Operation not permitted)")))
        assertTrue(blockedBy(IOException("wrapped", ErrnoException("sendto", OsConstants.EPERM))))
    }

    @Test fun otherSendErrorsAreNotAndroidRefusing() {
        assertFalse(blockedBy(ErrnoException("sendto", OsConstants.ENETUNREACH)))
        assertFalse(blockedBy(ErrnoException("sendto", OsConstants.EACCES)))
        assertFalse(blockedBy(SocketException("Network is unreachable")))
        assertFalse(blockedBy(IOException("wrapped", ErrnoException("sendto", OsConstants.ENETUNREACH))))
    }

    @Test fun aRefusalShowsTheNoteOnceAndADeliveredPacketClearsIt() {
        var changes = 0
        val socket = FakeSocket()
        val d = discovery(socket) { changes++ }
        assertFalse(d.lanBlocked)

        socket.failure = ErrnoException("sendto", OsConstants.EPERM)
        d.beacon()
        assertTrue(d.lanBlocked)
        assertEquals(1, changes)
        d.beacon() // the same refusal again: no second redraw
        assertEquals(1, changes)

        socket.failure = null
        d.beacon()
        assertFalse(d.lanBlocked)
        assertEquals(2, changes)
        assertTrue(socket.delivered > 0)
    }
}
