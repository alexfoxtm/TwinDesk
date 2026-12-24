// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone-to-phone send ends when the other phone cancels it or the session goes: its "Sending"
// line does not stay behind.
package com.twindesk.android

import android.net.Uri
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerOutgoingFileTest {
    private fun item(name: String) = Files.Item(Uri.parse("content://fixture/$name"), name, 12)

    private fun offers(ws: PeerServer.Ws) = ws.sentMessages().filter { it.optString("t") == "f.offer" }.map { it.getString("id") }

    @Test fun aCancelFromTheReceiverEndsTheSend() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"))))
        assertNotNull(core.peer.busyLine)

        core.peer.onText(ws, msg("f.cancel", "id" to offers(ws).single()).toString())

        assertNull("the cancelled send still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
    }

    // One of two cancelled: the send goes on for the other, and ends with it.
    @Test fun aCancelledFileCountsTowardsItsBatch() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"), item("b.txt"))))
        val (a, b) = offers(ws)
        core.peer.onText(ws, msg("f.cancel", "id" to a).toString())
        assertNotNull(core.peer.busyLine)
        core.peer.onText(ws, msg("f.done", "id" to b, "ok" to true).toString())
        assertNull("the finished batch still says Sending", core.peer.busyLine)
    }

    @Test fun theSessionEndingEndsTheSend() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"), item("b.txt"))))
        val sent = ws.sentMessages().size

        core.peer.onClose(ws)

        assertEquals("", core.peer.role)
        assertNull("the ended session still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
        assertEquals("the ended session was written to", sent, ws.sentMessages().size)
    }

    private fun withPeer(block: (Core, PeerServer.Ws) -> Unit) {
        val core = core()
        try {
            val ws = peerSocket()
            core.peer.write("hostWs", ws)
            core.peer.write("role", "host")
            core.peer.write("peerId", "phone-a")
            block(core, ws)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
