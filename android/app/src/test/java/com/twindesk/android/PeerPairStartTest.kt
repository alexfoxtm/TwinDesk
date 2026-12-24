// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone-to-phone pairing gives one try per connection, as mac/pairing.js: a second pair.start
// would draw a new 6-digit code, and enough of them find one that matches.
package com.twindesk.android

import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerPairStartTest {
    private fun start(id: String = "phone-a") = msg(Proto.T.PAIR_START, "v" to Proto.VERSION, "id" to id, "name" to "Phone A",
        "os" to "android", "commit" to "a".repeat(64)).toString()

    private fun failures(peer: Peer, address: String) = (peer.read("pairFails") as Map<*, *>)[address]?.let { (it as List<*>).size } ?: 0

    @Test fun aSecondStartOnTheSameSocketEndsThePairing() = withPeer { peer ->
        val ws = peerSocket()
        peer.onText(ws, start())
        assertNotNull(peer.pairing)
        assertEquals(1, ws.sentMessages().count { it.optString("t") == Proto.T.PAIR_NONCE })

        peer.onText(ws, start())

        assertEquals("a second code was drawn", 1, ws.sentMessages().count { it.optString("t") == Proto.T.PAIR_NONCE })
        assertNull("the pairing went on", peer.pairing)
        assertEquals("bad_message", ws.sentMessages().single { it.optString("t") == Proto.T.ERROR }.getString("code"))
        assertFalse("the socket stayed open", ws.open)
        assertEquals("the try was not counted", 1, failures(peer, ws.address))

        peer.onClose(ws) // its close arrives afterwards
        assertEquals("the same try was counted twice", 1, failures(peer, ws.address))
    }

    // Five tries from one address, then that address waits: redrawing is bounded across sockets too.
    @Test fun redrawingFromOneAddressIsLockedOut() = withPeer { peer ->
        repeat(5) {
            val ws = peerSocket()
            peer.onText(ws, start())
            peer.onText(ws, start())
        }
        val ws = peerSocket()
        peer.onText(ws, start())
        assertNull(peer.pairing)
        assertEquals(Proto.E.PAIR_REFUSED, ws.sentMessages().single { it.optString("t") == Proto.T.ERROR }.getString("code"))
    }

    @Test fun anotherSocketDoesNotDisturbThePairingInProgress() = withPeer { peer ->
        val first = peerSocket()
        peer.onText(first, start())
        val pairing = peer.pairing
        val second = peerSocket("192.0.2.8")

        peer.onText(second, start("phone-b"))

        assertSame(pairing, peer.pairing)
        assertTrue(first.open)
        assertEquals(Proto.E.BUSY, second.sentMessages().single { it.optString("t") == Proto.T.ERROR }.getString("code"))
        assertEquals(0, failures(peer, second.address))
    }

    private fun withPeer(block: (Peer) -> Unit) {
        val core = core()
        try { block(core.peer) } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
