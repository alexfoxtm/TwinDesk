package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.file.Files
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import kotlin.system.measureNanoTime

class LocalSendPerfTest {
    private open class Events : LsEvents {
        val ended = LinkedBlockingQueue<LsTransfer>()
        override fun changed() {}
        override fun offer(o: LsOffer) {}
        override fun offerEnd(id: String, accepted: Boolean, why: String) {}
        override fun transfer(t: LsTransfer) { if (!t.live) ended.add(t) }
        fun result() = ended.poll(20, TimeUnit.SECONDS) ?: error("transfer timed out")
    }

    @Test fun batchUsesOneHandshakeAndLinearAccounting() {
        val dir = Files.createTempDirectory("ls-batch").toFile()
        val data = ByteArray(256) { it.toByte() }
        val files = List(100) { LsSource("$it.bin", data.size.toLong(), "") { data.inputStream() } }
        val sink = object : LsSink {
            override fun free() = -1L
            override fun open(session: String, folder: List<String>, name: String, type: String) = object : LsOut {
                override val out = ByteArrayOutputStream()
                override fun commit(): String {
                    check(out.toByteArray().contentEquals(data))
                    return name
                }
                override fun discard() {}
            }
        }
        val opts = LsOptions(port = 0, bind = "127.0.0.1", multicast = false)
        lateinit var server: LocalSendCore
        val received = object : Events() {
            override fun offer(o: LsOffer) { server.answer(o.id, true) }
        }
        val sent = Events()
        val handshakes = LinkedBlockingQueue<Unit>()
        server = LocalSendCore(dir.resolve("server"), { "server" }, sink, received, opts)
        val client = LocalSendCore(dir.resolve("client"), { "client" }, sink, sent, opts) { socket ->
            socket.addHandshakeCompletedListener { handshakes.add(Unit) }
        }
        try {
            server.start()
            val peer = client.probe("127.0.0.1", server.port)
            assertEquals(Unit, handshakes.poll(3, TimeUnit.SECONDS)) // probe
            repeat(4) { run ->
                val elapsed = measureNanoTime {
                    client.send(peer.id, files)
                    assertEquals("done", sent.result().state)
                }
                val result = received.result()
                assertEquals(files.size, result.arrived)
                assertEquals(files.map { it.name }, result.saved)
                assertEquals(Unit, handshakes.poll(3, TimeUnit.SECONDS))
                val count = 1 + handshakes.size
                handshakes.clear()
                println("TLS run=$run files=100 handshakes=$count ms=${elapsed / 1e6}")
                assertEquals(1, count)
            }
        } finally {
            server.stop()
            dir.deleteRecursively()
        }

        val mixed = LsSourceNames()
        assertEquals(listOf("a.jpg", "a 2.jpg", "a 3.jpg", "a 2 2.jpg", ".x", " 2.x", "a.", "a 2"),
            listOf("a.jpg", "a 2.jpg", "a.jpg", "a 2.jpg", ".x", ".x", "a.", "a.").map(mixed::next))
        val sample = LsReceipts(3)
        sample.commit("first", true)
        val early = sample.saved()
        sample.commit("second", true)
        sample.commit("third", false)
        assertEquals(listOf("first"), early)
        assertEquals(listOf("first", "third"), sample.saved())

        repeat(4) { run ->
            val names = LsSourceNames()
            val dedupe = measureNanoTime {
                repeat(2000) { names.next("photo.jpg") }
            }
            assertEquals("photo 2001.jpg", names.next("photo.jpg"))
            val receipts = LsReceipts(5000)
            val completion = measureNanoTime {
                repeat(5000) { check(receipts.commit("a", false) == (it == 4999)) }
            }
            assertEquals(5000, receipts.arrived)
            println("CPU run=$run dedupe2000_ms=${dedupe / 1e6} completion5000_ms=${completion / 1e6}")
        }
    }

    // Use the probed node's TLS identity but control the HTTP replies and socket lifetime.
    @Test fun closeStalePinAndCancel() {
        val dir = Files.createTempDirectory("ls-reconnect").toFile()
        val opts = LsOptions(port = 0, bind = "127.0.0.1", multicast = false)
        val sink = object : LsSink {
            override fun free() = -1L
            override fun open(session: String, folder: List<String>, name: String, type: String) = error("unexpected upload")
        }
        val sent = Events()
        val server = LocalSendCore(dir.resolve("server"), { "server" }, sink, Events(), opts)
        val client = LocalSendCore(dir.resolve("client"), { "client" }, sink, sent, opts)
        val files = List(2) { LsSource("$it.txt", 1, "") { byteArrayOf(it.toByte()).inputStream() } }
        val offer = """{"sessionId":"s","files":{"f0":"one","f1":"two"}}"""
        try {
            server.start()
            val peer = client.probe("127.0.0.1", server.port)
            server.stop()
            val tls = LocalSendCore::class.java.getDeclaredMethod("serverContext").apply { isAccessible = true }.invoke(server) as SSLContext
            tls.serverSocketFactory.createServerSocket().use { listener ->
                listener.reuseAddress = true
                listener.bind(InetSocketAddress(peer.ip, peer.port))
                listener.soTimeout = 5000
                fun connection(block: Socket.(BufferedReader) -> Unit) {
                    listener.accept().use { s ->
                        s.soTimeout = 3000
                        s.block(s.getInputStream().bufferedReader(Charsets.ISO_8859_1))
                    }
                }

                // The client must retire each socket itself when the response says close.
                client.send(peer.id, files)
                for (i in -1..1) connection { reader ->
                    reader.request(if (i < 0) "prepare-upload" else "fileId=f$i")
                    reply(if (i < 0) offer else "", close = true)
                    assertEquals(-1, reader.read())
                }
                assertEquals("done", sent.result().state)

                // Unannounced close after f0. Only f1 may appear on the fresh connection.
                client.send(peer.id, files)
                connection { reader ->
                    reader.request("prepare-upload")
                    reply(offer)
                    reader.request("fileId=f0&token=one")
                    reply()
                }
                connection { reader ->
                    assertEquals("\u0001", reader.request("fileId=f1&token=two"))
                    reply()
                    assertEquals(-1, reader.read())
                }
                val recovered = sent.result()
                assertEquals("done", recovered.state)
                assertEquals(2L, recovered.done)

                // Hold the upload response. cancel must interrupt the read, then send /cancel
                // separately, with no retry and no open socket left behind.
                val id = client.send(peer.id, files)
                connection { reader ->
                    reader.request("prepare-upload")
                    reply(offer)
                    reader.request("fileId=f0")
                    assertTrue(client.cancel(id))
                    assertEquals(-1, reader.read())
                }
                connection { reader ->
                    reader.request("/cancel?sessionId=s")
                    reply(close = true)
                    assertEquals(-1, reader.read())
                }
                assertEquals("cancelled", sent.result().state)
            }

            // Same address and port, different certificate.
            val other = LocalSendCore(dir.resolve("other"), { "other" }, sink, Events(), LsOptions(port = peer.port, bind = peer.ip, multicast = false))
            try {
                other.start()
                assertTrue(other.receiving)
                client.send(peer.id, files)
                assertEquals("fingerprint", sent.result().error)
                assertTrue(other.offers().isEmpty())
            } finally { other.stop() }
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    private fun BufferedReader.request(expected: String): String {
        val line = readLine() ?: error("missing request")
        assertTrue(line.contains(expected))
        var length = 0
        while (true) {
            val header = readLine() ?: throw IOException()
            if (header.isEmpty()) break
            if (header.startsWith("Content-Length:", true)) length = header.substringAfter(':').trim().toInt()
        }
        val body = CharArray(length)
        for (i in body.indices) body[i] = read().also { check(it >= 0) }.toChar()
        return String(body)
    }

    private fun Socket.reply(body: String = "", close: Boolean = false) {
        val connection = if (close) "Close" else "keep-alive"
        getOutputStream().write("HTTP/1.1 200 OK\r\nConnection: $connection\r\nContent-Length: ${body.length}\r\n\r\n$body".toByteArray())
    }
}
