// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

// Galaxy -> Mac folder sync: the wait is bounded by elapsed time since the last progress, not by
// a fixed span from the offer. A healthy upload that outlives the bound still finishes and the
// pass moves on; one that stops advancing is retired by id before a queued pass offers it again.
// The three upload routes (chunk, fx, fx2) all report their bytes through the same progress path.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FolderSyncTimeoutTest {
    private val authority = "com.twindesk.test.foldertimeout"
    private val modified = 1_700_000_000_000L
    private val idleMs = 200L
    private val idle = TimeUnit.MILLISECONDS.toNanos(idleMs)

    private enum class Route { CHUNK, FX, FX2 }

    @Before fun shown() { MainActivity.shown = true }
    @After fun hidden() { MainActivity.shown = false }

    @Test fun aHealthyUploadPastTheIdleBoundFinishesAndMovesOnOverChunk() = healthy(Route.CHUNK)

    @Test fun aHealthyUploadPastTheIdleBoundFinishesAndMovesOnOverFx() = healthy(Route.FX)

    @Test fun aHealthyUploadPastTheIdleBoundFinishesAndMovesOnOverFx2() = healthy(Route.FX2)

    // The transfer sends one chunk, then stops inside the source read. Once the idle bound passes,
    // the wait retires that offer by id; only then does the queued restart offer the file again.
    @Test fun aStalledUploadIsRetiredBeforeTheQueuedPassStarts() {
        val gate = CountDownLatch(1)
        val opens = AtomicInteger()
        try {
            withSync(Route.CHUNK, bigStream = { bytes ->
                // Odd opens hash the file (fast); even opens are the upload, which stalls after
                // its first chunk until the test releases it.
                if (opens.incrementAndGet() % 2 == 1) ByteArrayInputStream(bytes) else StallingStream(bytes, gate)
            }) { core, frames ->
                val all = { frames.frames.map(::JSONObject) }
                core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
                waitUntil("the first offer") { offers(frames).size == 1 }
                val first = offers(frames).single()
                val firstId = first.getString("id")
                core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to firstId))
                waitUntil("the first chunk") { all().any { it.optString("t") == Proto.T.FILE_CHUNK && it.optString("id") == firstId } }

                // Sync now during the stalled wait queues a restart; the wait then retires.
                core.folderSync.syncNow()
                waitUntil("the restarted offer") { offers(frames).size == 2 }
                val cancel = all().indexOfFirst { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("id") == firstId }
                val second = all().indexOfFirst { it.optString("t") == Proto.T.FILE_OFFER && it.optString("id") != firstId }
                assertTrue("the stalled offer was not retired", cancel >= 0)
                assertTrue("the restart was offered before the stalled copy was retired", cancel < second)
                assertEquals("the stalled copy is still live beside the restart", 1, core.files.sending.size)
                assertFalse(core.files.sending.any { it.id == first.getString("batch") })
            }
        } finally {
            gate.countDown()
        }
    }

    // ---- the pass over a real tree, a paced transport and a Mac that answers ----

    private fun healthy(route: Route) = withSync(route) { core, frames ->
        val all = { frames.frames.map(::JSONObject) }
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))

        val offered = ConcurrentHashMap.newKeySet<String>()
        val ended = ConcurrentHashMap.newKeySet<String>()
        var firstOfferAt = 0L
        var firstEndAt = 0L
        val limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
        // The socket only appends. Parse each frame once, including large base64 chunks.
        var next = 0
        while (ended.size < 2) {
            assertTrue("the pass did not finish both files", System.nanoTime() < limit)
            val size = frames.frames.size
            if (next == size) {
                Thread.sleep(2)
                continue
            }
            while (next < size) {
                val f = JSONObject(frames.frames[next++])
                val id = f.optString("id")
                when (f.optString("t")) {
                    Proto.T.FILE_CANCEL -> fail("a healthy $route transfer was retired")
                    Proto.T.FILE_OFFER -> if (offered.add(id)) {
                        if (firstOfferAt == 0L) firstOfferAt = System.nanoTime()
                        // The Mac answers at once: this test is about the upload, not the offer.
                        core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to id))
                    }
                    Proto.T.FILE_END -> if (ended.add(id)) {
                        if (firstEndAt == 0L) firstEndAt = System.nanoTime()
                        core.files.onMessage(Proto.T.FILE_DONE, msg(Proto.T.FILE_DONE, "id" to id, "ok" to true))
                    }
                }
            }
        }
        assertEquals(2, offered.size)
        assertTrue("the first upload did not outlive the idle bound", firstEndAt - firstOfferAt > idle)
        assertFalse("a healthy transfer was retired", all().any { it.optString("t") == Proto.T.FILE_CANCEL })
        waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
        assertTrue(core.files.sending.isEmpty())
        if (route != Route.CHUNK) {
            val paths = serverPaths(route)
            assertTrue("the $route upload did not use its fast route: $paths", paths.any {
                if (route == Route.FX2) it.startsWith(Proto.FX2_PATH) else it.startsWith(Proto.FX_PATH)
            })
        }
    }

    private var lastServer: FxServer? = null
    private fun serverPaths(route: Route): List<String> = lastServer?.paths ?: emptyList()

    private fun offers(frames: RecordingSocket) = frames.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.FILE_OFFER }

    private fun waitUntil(what: String, check: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!check()) {
            assertTrue("Timed out waiting for $what", System.nanoTime() < end)
            Thread.sleep(5)
        }
    }

    private fun bigSize(route: Route): Int = if (route == Route.CHUNK) 1024 * 1024 else 8 * 1024 * 1024

    private fun withSync(route: Route, bigStream: ((ByteArray) -> InputStream)? = null, block: (Core, RecordingSocket) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        val inner = RecordingSocket()
        // Chunk has no file server to pace it, so the socket holds each chunk briefly; fx and fx2
        // are paced by the test server's reads.
        val socket: WebSocket = if (route == Route.CHUNK) SlowSocket(inner, 20) else inner
        val server = if (route == Route.CHUNK) null else FxServer(pauseMs = 10)
        lastServer = server
        val dir = File(context.cacheDir, "folder-timeout-${route}").apply { mkdirs() }
        val pattern = ByteArray(bigSize(route)) { (it * 31 + 7).toByte() }
        val small = "the next file".toByteArray()
        try {
            val provider = object : ContentProvider() {
                override fun onCreate() = true
                override fun getType(uri: Uri): String? = null
                override fun insert(uri: Uri, values: ContentValues?): Uri? = null
                override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
                override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
                override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
                    val columns = projection?.map { it }?.toTypedArray() ?: emptyArray()
                    return if (uri.lastPathSegment == "children") {
                        MatrixCursor(columns).apply {
                            addRow(arrayOf<Any>("big", "big.bin", "application/octet-stream", pattern.size.toLong(), modified, 0))
                            addRow(arrayOf<Any>("next", "next.txt", "text/plain", small.size.toLong(), modified, 0))
                        }
                    } else {
                        val size = if (uri.lastPathSegment == "big") pattern.size.toLong() else small.size.toLong()
                        MatrixCursor(columns).apply { addRow(arrayOf<Any>(size, modified)) }
                    }
                }
                // fx2 reads the document at offsets through its descriptor.
                override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
                    val bytes = if (uri.lastPathSegment == "big") pattern else small
                    val f = File(dir, if (uri.lastPathSegment == "big") "big.bin" else "next.txt").apply { writeBytes(bytes) }
                    return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
                }
            }
            provider.attachInfo(context, ProviderInfo().apply { this.authority = this@FolderSyncTimeoutTest.authority })
            ShadowContentResolver.registerProviderInternal(authority, provider)

            val root = DocumentsContract.buildTreeDocumentUri(authority, "root")
            val bigUri = DocumentsContract.buildDocumentUriUsingTree(root, "big")
            val nextUri = DocumentsContract.buildDocumentUriUsingTree(root, "next")
            core.ctx.contentResolver.takePersistableUriPermission(root, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            core.store.setPrefsString("folderSyncTree", root.toString())
            core.store.setFlag("folderSyncOn", true)
            shadowOf(core.ctx.contentResolver).registerInputStreamSupplier(bigUri) { bigStream?.invoke(pattern) ?: ByteArrayInputStream(pattern) }
            shadowOf(core.ctx.contentResolver).registerInputStreamSupplier(nextUri) { ByteArrayInputStream(small) }

            connect(core, socket, server?.port ?: 0, route == Route.FX2)
            // Build the link's cached HTTP client before the transfer's idle clock
            // starts. First-use TLS initialization is unrelated to upload progress.
            if (server != null) checkNotNull(core.link.fx())
            // Shorten the wait's bounds through the same fields production reads. Reflection keeps
            // this regression runnable on the pin, where the bound is not injectable: it fails
            // there instead of not compiling.
            core.folderSync.write("idleNanos", idle)
            core.folderSync.write("ackNanos", idle)

            block(core, inner)
        } finally {
            server?.close()
            lastServer = null
            core.files.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.folderSync.read("io") as ExecutorService).shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }

    private fun connect(core: Core, socket: WebSocket, fxPort: Int, fx2: Boolean) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
        if (fxPort > 0) {
            val token = "0123456789abcdef0123456789abcdef"
            core.link.write("fxToken", token)
            @Suppress("UNCHECKED_CAST")
            val endOf = core.link.read("endOf") as MutableMap<WebSocket, Pair<String, Int>>
            endOf[socket] = "127.0.0.1" to fxPort
            core.link.write("fxPlain", Link.Fx.Plain(fxPort, token, if (fx2) fxPort else 0))
        }
    }

    // One chunk's send takes a moment, so a transfer of many chunks spans the idle bound with
    // progress in between.
    private class SlowSocket(val inner: RecordingSocket, private val chunkMs: Long) : WebSocket {
        override fun request() = inner.request()
        override fun queueSize() = inner.queueSize()
        override fun send(text: String): Boolean {
            if (text.contains("\"t\":\"file.chunk\"")) Thread.sleep(chunkMs)
            return inner.send(text)
        }
        override fun send(bytes: ByteString) = inner.send(bytes)
        override fun close(code: Int, reason: String?) = inner.close(code, reason)
        override fun cancel() = inner.cancel()
    }

    // A plain-HTTP file server: it reads each PUT body a buffer at a time, pausing between reads,
    // so the phone's writes (and their progress reports) are spread across the idle bound.
    private class FxServer(private val pauseMs: Long) : AutoCloseable {
        private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        private val pool = Executors.newCachedThreadPool { r -> Thread(r, "fx-test-server").apply { isDaemon = true } }
        private val open = AtomicBoolean(true)
        val paths = CopyOnWriteArrayList<String>()
        val port: Int get() = server.localPort

        init {
            pool.execute {
                while (open.get()) {
                    val s = runCatching { server.accept() }.getOrNull() ?: break
                    pool.execute { serve(s) }
                }
            }
        }

        private fun serve(socket: Socket) {
            runCatching {
                socket.use {
                    val input = BufferedInputStream(it.getInputStream())
                    var length = -1L
                    var first = ""
                    val line = StringBuilder()
                    while (true) {
                        val c = input.read()
                        if (c < 0) return
                        if (c == '\n'.code) {
                            val l = line.toString().trimEnd('\r')
                            line.setLength(0)
                            if (l.isEmpty()) break
                            if (first.isEmpty()) first = l
                            else if (l.lowercase().startsWith("content-length:")) length = l.substringAfter(':').trim().toLong()
                        } else line.append(c.toChar())
                    }
                    paths.add(first.split(' ').getOrElse(1) { "" })
                    var left = length
                    val buf = ByteArray(256 * 1024)
                    // Pace by bytes, not TCP segmentation. A short read must not add
                    // another pause, especially while draining the last buffered writes.
                    while (left > 0) {
                        val n = minOf(buf.size.toLong(), left).toInt()
                        if (input.readNBytes(buf, 0, n) != n) return
                        left -= n
                        if (left > 0) Thread.sleep(pauseMs)
                    }
                    it.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                    it.getOutputStream().flush()
                }
            }
        }

        override fun close() {
            open.set(false)
            runCatching { server.close() }
            pool.shutdownNow()
        }
    }

    // The source file on its way: the first chunk, then a read that waits for the test.
    private class StallingStream(private val bytes: ByteArray, private val gate: CountDownLatch) : InputStream() {
        private var pos = 0
        private var stalled = false

        private fun stall(): Int {
            if (!stalled) {
                stalled = true
                gate.await()
            }
            return -1
        }

        override fun read(): Int {
            if (pos >= bytes.size) return -1
            if (pos >= Proto.FILE_CHUNK_BYTES) return stall()
            return bytes[pos++].toInt() and 0xff
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (pos >= bytes.size) return -1
            if (pos >= Proto.FILE_CHUNK_BYTES) return stall()
            val n = minOf(len, Proto.FILE_CHUNK_BYTES - pos, bytes.size - pos)
            System.arraycopy(bytes, pos, b, off, n)
            pos += n
            return n
        }
    }
}
