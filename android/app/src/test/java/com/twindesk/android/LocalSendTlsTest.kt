package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class LocalSendTlsTest {
    @Test fun configuresBothSocketsBeforeHandshakeAndPreservesOptionalClientAuth() {
        val dir = Files.createTempDirectory("localsend-tls").toFile()
        val configured = ConcurrentLinkedQueue<Triple<Boolean, Boolean, Boolean>>()
        val protocols = ConcurrentLinkedQueue<String>()
        val handshakes = CountDownLatch(2)
        val sink = object : LsSink {
            override fun free() = -1L
            override fun open(session: String, folder: List<String>, name: String, type: String): LsOut =
                error("probe cannot receive a file")
        }
        val events = object : LsEvents {
            override fun changed() {}
            override fun offer(o: LsOffer) {}
            override fun offerEnd(id: String, accepted: Boolean, why: String) {}
            override fun transfer(t: LsTransfer) {}
        }
        val opts = LsOptions(
            port = 0, bind = "127.0.0.1", multicast = false,
            allow = { it.isLoopbackAddress }, allowLocal = { it.isLoopbackAddress },
        )
        fun node(name: String) = LocalSendCore(dir.resolve(name), { name }, sink, events, opts) { socket ->
            configured.add(Triple(socket.useClientMode, socket.wantClientAuth, socket.needClientAuth))
            socket.enabledProtocols = arrayOf("TLSv1.2")
            socket.addHandshakeCompletedListener {
                protocols.add(it.session.protocol)
                handshakes.countDown()
            }
        }
        val server = node("server")
        val client = node("client")
        try {
            server.start()
            val peer = client.probe("127.0.0.1", server.port)
            assertTrue(peer.verified)
            assertEquals(server.fingerprint, peer.fingerprint)
            assertTrue(handshakes.await(3, TimeUnit.SECONDS))
            assertEquals(listOf("TLSv1.2", "TLSv1.2"), protocols.toList())
            assertEquals(setOf(Triple(false, true, false), Triple(true, false, false)), configured.toSet())
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }
}
