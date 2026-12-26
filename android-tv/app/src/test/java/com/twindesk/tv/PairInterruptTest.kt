// TwinDesk — GPL-3.0, see LICENSE.
// Pairing takes the place of a connection attempt: that attempt is over, also once the pairing is
// cancelled, so the TV does not stay on "Connecting to null…" and the last computer can connect again.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

class PairInterruptTest {
    private val changes = Semaphore(0)
    private val events = object : Link.Events {
        override fun onChange() = changes.release()
        override fun onWelcome(host: Host) {}
        override fun onMessage(m: org.json.JSONObject) {}
        override fun onClosed(host: Host, code: String?) {}
    }

    @Test
    fun pairingEndsTheConnectionAttemptAndCancelLeavesItIdle() {
        // A port nothing listens on: the pairing's own socket fails at once, on this machine only.
        val port = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val link = Link(bare(Store::class.java), events)
        val lane = link.get("exec") as ExecutorService
        fun drain() = lane.submit {}.get(5, TimeUnit.SECONDS)
        try {
            link.put("state", "connecting")
            link.put("message", "timeout")
            link.startPairing("127.0.0.1", port, "Studio Mac")
            drain()
            assertEquals("idle", link.state)
            assertEquals("", link.message)

            val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            while (link.pair?.phase != "failed") {
                if (!changes.tryAcquire(until - System.nanoTime(), TimeUnit.NANOSECONDS)) break
            }
            assertEquals("failed", link.pair?.phase)
            link.cancelPairing()
            drain()
            assertNull(link.pair)
            assertEquals("idle", link.state)
        } finally {
            lane.shutdownNow()
        }
    }
}
