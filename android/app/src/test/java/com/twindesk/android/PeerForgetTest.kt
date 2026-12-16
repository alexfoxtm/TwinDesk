// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Forget ends what belongs to that device: a resumable session and a hello that has not committed
// yet. Another device's pending handshake stays open.
package com.twindesk.android

import java.io.ByteArrayOutputStream
import java.net.Socket
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerForgetTest {
    @Test fun forgetEndsAResumableSessionAndThatDevicesPendingHelloOnly() {
        val core = core()
        try {
            val peer = core.peer
            peer.write("resumeUntil", System.currentTimeMillis() + 60_000)
            val pending = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            val other = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            val hellos = peer.read("hellos") as PendingHellos
            hellos.add(pending, "phone-a")
            hellos.add(other, "phone-b")

            peer.forget("phone-a")

            assertEquals("a session that could be resumed is let go", 0L, peer.read("resumeUntil"))
            assertFalse("the forgotten device's pending hello is closed", pending.open)
            assertTrue("another device's handshake is untouched", other.open)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
