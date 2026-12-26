// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.file.Files.createTempDirectory
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class AndroidCore3PerfTest {
    @Test fun offerOrderUsesTheWholeCleanPathBeforeApproval() {
        val dir = createTempDirectory("ls-order").toFile()
        val offers = LinkedBlockingQueue<LsOffer>()
        val finished = LinkedBlockingQueue<String>()
        val events = object : LsEvents {
            override fun changed() {}
            override fun offer(o: LsOffer) { offers.add(o) }
            override fun offerEnd(id: String, accepted: Boolean, why: String) {}
            override fun transfer(t: LsTransfer) { if (!t.live) finished.add(t.state) }
        }
        val sink = object : LsSink {
            override fun free() = -1L
            override fun open(session: String, folder: List<String>, name: String, type: String): LsOut =
                error("declined offer")
        }
        val opts = LsOptions(port = 0, bind = "127.0.0.1", multicast = false)
        val server = LocalSendCore(dir.resolve("server"), { "server" }, sink, events, opts)
        val client = LocalSendCore(dir.resolve("client"), { "client" }, sink, events, opts)
        try {
            server.start()
            val peer = client.probe("127.0.0.1", server.port)
            val names = listOf("z.jpg", "a/📱.jpg", "a-/b", "a!.txt", "a/b", "CON.txt")
            client.send(peer.id, names.map { LsSource(it, 1, "") { error("declined offer") } })
            val offer = requireNotNull(offers.poll(10, TimeUnit.SECONDS))
            // '-' sorts before '/', so sorting the top-level names alone would put 'a' too early.
            assertEquals(listOf("_CON.txt", "a!.txt", "a-", "a", "z.jpg"), offer.names)
            server.answer(offer.id, false)
            assertEquals("declined", finished.poll(10, TimeUnit.SECONDS))
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test fun concurrentHexAndFilenameCutsMatchTheEncodersAtByteBoundaries() {
        val saved = Locale.getDefault()
        val pool = Executors.newFixedThreadPool(4)
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"))
            val bytes = ByteArray(256) { it.toByte() }
            val hex = bytes.joinToString("") { "%02x".format(it) }
            val text = "I\u007f\u0080\u07ff\u0800界📱\ud800x\udc00"
            val prefixes = (0..text.length).filter { it == 0 || it == text.length ||
                !Character.isSurrogatePair(text[it - 1], text[it]) }.map { text.take(it) }
            val jobs = (0..3).map { pad ->
                pool.submit {
                    assertEquals(hex.drop(pad * 2), Ls.hex(bytes.copyOfRange(pad, bytes.size)))
                    for (limit in 0..text.toByteArray().size) {
                        assertEquals(prefixes.last { it.toByteArray().size <= limit }, utf8Prefix(text, limit))
                    }
                    val stem = "i".repeat(192 + pad)
                    val name = stem + "📱".repeat(24) + ".jpg"
                    val expected = stem + (if (pad == 0) "📱" else "") + ".jpg"
                    assertEquals(expected, Ls.cleanSegment(name))
                    assertEquals(expected, cutName(name))
                }
            }
            jobs.forEach { it.get() }
        } finally {
            pool.shutdownNow()
            Locale.setDefault(saved)
        }
    }
}
