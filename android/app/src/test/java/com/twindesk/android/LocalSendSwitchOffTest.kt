package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.net.URLEncoder
import java.nio.file.Files
import java.security.cert.X509Certificate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

// Turning LocalSend off in the middle of a transfer, and what a device with no certificate may
// become. The nodes are real LocalSendCore instances on 127.0.0.1, talking TLS to each other.
class LocalSendSwitchOffTest {
    private val dirs = ArrayList<File>()

    private fun dir(): File = Files.createTempDirectory("ls-757").toFile().also { dirs.add(it) }

    @org.junit.After fun cleanUp() {
        for (d in dirs) d.deleteRecursively()
        dirs.clear()
    }

    @Test fun switchingOffDuringAReceiveDiscardsThePartAndDoesNotCommitIt() {
        val sink = SinkState()
        lateinit var receiver: LocalSendCore
        receiver = node(dir(), "receiver", sink = sink, events = TestEvents(onOffer = { receiver.answer(it.id, true) }))
        val sender = node(dir(), "sender")
        try {
            sender.start()
            receiver.start()
            val peer = sender.probe("127.0.0.1", receiver.port)
            val data = ByteArray(1 shl 20) { (it % 251).toByte() }
            val stopped = CountDownLatch(1)
            try {
                sender.send(peer.id, listOf(LsSource("big.bin", data.size.toLong(), "application/octet-stream") { GatedStream(data, stopped) }))
                assertTrue("the upload never started", sink.firstWrite.await(10, TimeUnit.SECONDS))
                receiver.stop()
            } finally {
                stopped.countDown()
            }
            assertTrue("the part was not discarded", sink.discarded.await(10, TimeUnit.SECONDS))
            assertFalse("the part was committed after the switch went off", sink.committed.get())
        } finally {
            receiver.stop()
            sender.stop()
        }
    }

    @Test fun switchingOffDuringAQuestionMakesALaterAcceptDoNothing() {
        val offers = LinkedBlockingQueue<LsOffer>()
        lateinit var receiver: LocalSendCore
        receiver = node(dir(), "receiver", events = TestEvents(onOffer = { offers.put(it) }))
        val states = LinkedBlockingQueue<String>()
        val sender = node(dir(), "sender", events = TestEvents(onTransfer = { states.put(it.state) }))
        try {
            sender.start()
            receiver.start()
            val peer = sender.probe("127.0.0.1", receiver.port)
            val data = ByteArray(16)
            sender.send(peer.id, listOf(LsSource("a.txt", data.size.toLong(), "text/plain") { ByteArrayInputStream(data) }))
            val offer = offers.poll(10, TimeUnit.SECONDS) ?: error("no question was asked")
            receiver.stop()
            assertFalse("a late accept took the offer that the switch already answered", receiver.answer(offer.id, true))
            assertTrue("the sender was not told it was declined", waitForState(states, "declined"))
        } finally {
            receiver.stop()
            sender.stop()
        }
    }

    @Test fun switchingOffDuringASendCancelsTheTransferAndDiscardsThePart() {
        val sink = SinkState()
        lateinit var receiver: LocalSendCore
        receiver = node(dir(), "receiver", sink = sink, events = TestEvents(onOffer = { receiver.answer(it.id, true) }))
        val states = LinkedBlockingQueue<String>()
        val sender = node(dir(), "sender", events = TestEvents(onTransfer = { states.put(it.state) }))
        try {
            sender.start()
            receiver.start()
            val peer = sender.probe("127.0.0.1", receiver.port)
            val data = ByteArray(1 shl 20) { (it % 251).toByte() }
            val stopped = CountDownLatch(1)
            try {
                sender.send(peer.id, listOf(LsSource("big.bin", data.size.toLong(), "application/octet-stream") { GatedStream(data, stopped) }))
                assertTrue("the upload never started", sink.firstWrite.await(10, TimeUnit.SECONDS))
                sender.stop()
            } finally {
                stopped.countDown()
            }
            assertTrue("the sender did not end the transfer as cancelled", waitForState(states, "cancelled"))
            assertTrue("the part was not discarded", sink.discarded.await(10, TimeUnit.SECONDS))
            assertFalse("the part was committed after the switch went off", sink.committed.get())
        } finally {
            receiver.stop()
            sender.stop()
        }
    }

    // A client with no certificate says it is this phone: the claim is not taken, and files taken
    // from it do not make it a known device either.
    @Test fun aClientWithNoCertificateClaimingToBeThisPhoneIsNotVerifiedAndNotKnown() {
        val sink = SinkState()
        val offers = LinkedBlockingQueue<LsOffer>()
        lateinit var receiver: LocalSendCore
        receiver = node(dir(), "receiver", sink = sink, events = TestEvents(onOffer = { offers.put(it) }), cooldownMs = 0)
        receiver.start()
        try {
            NoCertClient(receiver.port).use { c ->
                val claim = info(receiver).put("alias", "Fake phone")
                val (status, _) = c.request("POST", "${Ls.API}/register", claim.toString().toByteArray(Charsets.UTF_8), "application/json")
                assertEquals(200, status)
            }
            assertTrue("a client with no certificate registered a device from a claimed fingerprint", receiver.peers().isEmpty())

            val bytes = "hello".toByteArray()
            val first = offerInBackground(receiver, offers, "claimed.txt", bytes)
            assertFalse("an offer with no certificate was verified", first.offer.verified)
            assertFalse("an offer with no certificate was known", first.offer.known)
            assertTrue(receiver.answer(first.offer.id, true))
            val response = first.response.get(10, TimeUnit.SECONDS)
            first.client.close()
            assertEquals(200, response.first)
            upload(receiver, JSONObject(String(response.second, Charsets.UTF_8)), "claimed.txt", bytes)
            assertTrue("the accepted file was not kept", sink.committed.get())

            // Taken files from it: still not verified, still not known.
            val second = offerInBackground(receiver, offers, "again.txt", bytes)
            assertFalse("an offer after an accepted transfer was verified", second.offer.verified)
            assertFalse("taking files from it made it known", second.offer.known)
            assertTrue(receiver.answer(second.offer.id, false))
            second.response.get(10, TimeUnit.SECONDS)
            second.client.close()
            assertTrue(receiver.peers().isEmpty())
        } finally {
            receiver.stop()
        }
    }

    // The log says the code, never the exception's text: an IOException message can hold the path
    // and the received file's name.
    @Test fun anUploadFailureLogsTheCodeAndNotTheFileNameInItsException() {
        val planted = "planted-secret-name.txt"
        val logs = ArrayList<String>()
        val sink = SinkState(failWith = IOException("cannot write /storage/emulated/0/Download/TwinDesk/$planted"))
        lateinit var receiver: LocalSendCore
        receiver = node(dir(), "receiver", sink = sink, events = TestEvents(onOffer = { receiver.answer(it.id, true) }), logs = logs)
        val sender = node(dir(), "sender")
        try {
            sender.start()
            receiver.start()
            val peer = sender.probe("127.0.0.1", receiver.port)
            val data = "hello".toByteArray()
            sender.send(peer.id, listOf(LsSource("sent.txt", data.size.toLong(), "text/plain") { ByteArrayInputStream(data) }))
            assertTrue("the failed upload was not discarded", sink.discarded.await(10, TimeUnit.SECONDS))
            val lines = synchronized(logs) { logs.toList() }
            assertTrue("nothing was logged for the upload: $lines", lines.any { it.startsWith("upload:") })
            assertFalse("the log carries the file name from the exception: $lines", lines.any { it.contains(planted) })
            assertFalse("the log carries the exception's text: $lines", lines.any { it.contains("cannot write") })
            assertFalse(sink.committed.get())
        } finally {
            receiver.stop()
            sender.stop()
        }
    }

    // ---- helpers ----

    private fun node(
        dir: File, name: String, sink: LsSink = SinkState(), events: LsEvents = TestEvents(),
        logs: MutableList<String> = ArrayList(), cooldownMs: Long = 100,
    ) = LocalSendCore(dir, { name }, sink, events, LsOptions(
        port = 0, bind = "127.0.0.1", multicast = false, deviceModel = "Test", deviceType = "mobile",
        approvalMs = 10_000, cooldownMs = cooldownMs,
        allow = { it.isLoopbackAddress }, allowLocal = { it.isLoopbackAddress },
        log = { line -> synchronized(logs) { logs.add(line) } },
    ))

    private fun info(node: LocalSendCore) = JSONObject()
        .put("alias", "No certificate").put("deviceModel", "Test").put("deviceType", "mobile")
        .put("fingerprint", node.fingerprint).put("port", node.port).put("protocol", "https")

    private class Offering(val offer: LsOffer, val response: FutureTask<Pair<Int, ByteArray>>, val client: NoCertClient)

    // Sends prepare-upload on its own connection, in a thread: it waits for the person's answer.
    private fun offerInBackground(receiver: LocalSendCore, offers: LinkedBlockingQueue<LsOffer>, name: String, bytes: ByteArray): Offering {
        val client = NoCertClient(receiver.port)
        val body = JSONObject()
            .put("info", info(receiver))
            .put("files", JSONObject().put("f0", JSONObject()
                .put("id", "f0").put("fileName", name).put("size", bytes.size).put("fileType", "text/plain")))
            .toString().toByteArray(Charsets.UTF_8)
        val task = FutureTask(java.util.concurrent.Callable { client.request("POST", "${Ls.API}/prepare-upload", body, "application/json") })
        Thread(task, "ls-757-offer").apply { isDaemon = true }.start()
        val offer = offers.poll(10, TimeUnit.SECONDS) ?: error("no question was asked")
        return Offering(offer, task, client)
    }

    private fun upload(receiver: LocalSendCore, answer: JSONObject, name: String, bytes: ByteArray) {
        val sid = answer.getString("sessionId")
        val token = answer.getJSONObject("files").getString("f0")
        val path = "${Ls.API}/upload?sessionId=${enc(sid)}&fileId=f0&token=${enc(token)}"
        NoCertClient(receiver.port).use { c ->
            val (status, _) = c.request("POST", path, bytes, "application/octet-stream")
            assertEquals(200, status)
        }
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    private fun waitForState(states: LinkedBlockingQueue<String>, wanted: String): Boolean {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15)
        while (System.nanoTime() < deadline) {
            val state = states.poll(200, TimeUnit.MILLISECONDS) ?: continue
            if (state == wanted) return true
        }
        return false
    }
}

private class TestEvents(
    private val onOffer: (LsOffer) -> Unit = {},
    private val onTransfer: (LsTransfer) -> Unit = {},
) : LsEvents {
    override fun changed() {}
    override fun offer(o: LsOffer) = onOffer(o)
    override fun offerEnd(id: String, accepted: Boolean, why: String) {}
    override fun transfer(t: LsTransfer) = onTransfer(t)
}

// A sink that remembers what happened to the part: written, discarded or committed.
private class SinkState(private val failWith: IOException? = null) : LsSink {
    val firstWrite = CountDownLatch(1)
    val discarded = CountDownLatch(1)
    val committed = AtomicBoolean(false)
    val received = ByteArrayOutputStream()

    override fun free(): Long = Long.MAX_VALUE

    override fun open(session: String, folder: List<String>, name: String, type: String): LsOut = object : LsOut {
        override val out: OutputStream = object : OutputStream() {
            override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
            override fun write(b: ByteArray, off: Int, len: Int) {
                failWith?.let { throw it }
                received.write(b, off, len)
                firstWrite.countDown()
            }
        }
        override fun commit(): String { committed.set(true); return "kept" }
        override fun discard() { discarded.countDown() }
    }
}

// Send enough to flush the buffered TLS output, then hold the rest until stop() returns.
private class GatedStream(private val data: ByteArray, private val stopped: CountDownLatch) : InputStream() {
    private var pos = 0

    override fun read(): Int {
        if (pos >= data.size) return -1
        if (pos >= data.size / 2) check(stopped.await(15, TimeUnit.SECONDS)) { "stop timed out" }
        return data[pos++].toInt() and 0xff
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (pos >= data.size) return -1
        if (len == 0) return 0
        if (pos >= data.size / 2) check(stopped.await(15, TimeUnit.SECONDS)) { "stop timed out" }
        val n = minOf(len, 8192, data.size - pos)
        System.arraycopy(data, pos, b, off, n)
        pos += n
        return n
    }
}

// TLS to a LocalSend node, showing no certificate at all.
private class NoCertClient(port: Int) : java.io.Closeable {
    private val raw = Socket("127.0.0.1", port)
    private val ssl: SSLSocket
    private val inp: BufferedInputStream
    private val out: BufferedOutputStream

    init {
        val anyone = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        }
        val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(anyone), null) }
        ssl = context.socketFactory.createSocket(raw, "127.0.0.1", port, true) as SSLSocket
        ssl.startHandshake()
        inp = BufferedInputStream(ssl.inputStream)
        out = BufferedOutputStream(ssl.outputStream)
    }

    fun request(method: String, path: String, body: ByteArray? = null, type: String = ""): Pair<Int, ByteArray> {
        val head = StringBuilder("$method $path HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n")
        if (type.isNotEmpty()) head.append("Content-Type: $type\r\n")
        if (body != null) head.append("Content-Length: ${body.size}\r\n")
        head.append("\r\n")
        out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
        if (body != null) out.write(body)
        out.flush()
        val statusLine = line() ?: error("no answer")
        val status = statusLine.split(' ').getOrNull(1)?.toIntOrNull() ?: error("not HTTP: $statusLine")
        var length = 0
        while (true) {
            val header = line() ?: break
            if (header.isEmpty()) break
            val name = header.substringBefore(':').trim().lowercase()
            if (name == "content-length") length = header.substringAfter(':').trim().toInt()
        }
        val data = ByteArray(length)
        var read = 0
        while (read < length) {
            val n = inp.read(data, read, length - read)
            if (n < 0) break
            read += n
        }
        return status to data
    }

    private fun line(): String? {
        val text = StringBuilder()
        while (true) {
            val b = inp.read()
            if (b < 0) return if (text.isEmpty()) null else text.toString()
            if (b == '\n'.code) return text.toString().removeSuffix("\r")
            text.append(b.toChar())
        }
    }

    override fun close() {
        runCatching { ssl.close() }
        runCatching { raw.close() }
    }
}
