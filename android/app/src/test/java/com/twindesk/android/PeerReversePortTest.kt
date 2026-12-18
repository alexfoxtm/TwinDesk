// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The reverse token's port comes from another phone: only a real port is kept, as on iOS. A value
// outside 1...65535 would make Link build wss://addr:70000, a link back that is never dialed.
package com.twindesk.android

import java.io.ByteArrayOutputStream
import java.net.Socket
import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerReversePortTest {
    @Test fun aReversePortOutsideOneTo65535IsRejected() {
        val core = core()
        try {
            for (port in listOf(70000, 0)) {
                val id = "phone-$port"
                val peer = core.peer
                val ws = PeerServer.Ws(Socket(), ByteArrayOutputStream())
                peer.write("hostWs", ws)
                peer.write("role", "host")
                peer.write("peerId", id)
                core.store.setPrefsString("peerGuests", JSONObject().put(id,
                    JSONObject().put("name", "Phone").put("tokenHash", "h").put("at", 0)).toString())

                peer.onText(ws, reverseToken(port))

                val saved = core.store.hosts(Peer.HOSTS).find { it.id == id }
                assertEquals("port $port was saved instead of rejected", PeerServer.PEER_PORT, saved?.port)
            }
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun aRealReversePortIsSavedAsGiven() {
        val core = core()
        try {
            val id = "phone-a"
            val peer = core.peer
            val ws = PeerServer.Ws(Socket(), ByteArrayOutputStream())
            peer.write("hostWs", ws)
            peer.write("role", "host")
            peer.write("peerId", id)
            core.store.setPrefsString("peerGuests", JSONObject().put(id,
                JSONObject().put("name", "Phone").put("tokenHash", "h").put("at", 0)).toString())

            peer.onText(ws, reverseToken(50000))

            assertEquals(50000, core.store.hosts(Peer.HOSTS).find { it.id == id }?.port)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun reverseToken(port: Int) = JSONObject().put("t", "peer.rev")
        .put("token", "a".repeat(64)).put("fp", "b".repeat(64)).put("port", port).toString()
}
