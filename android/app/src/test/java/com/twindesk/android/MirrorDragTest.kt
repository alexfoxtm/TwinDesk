// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// MirrorDrag.kt: a gesture reads only the one file it holds, and sends its name and bytes (never a
// path) as phone.drag.file. No name or no data clears what the computer kept.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Base64
import java.io.File
import java.util.Random
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class MirrorDragTest {
    private class HeldProvider(private val root: File) : ContentProvider() {
        data class Entry(val name: String, val bytes: ByteArray)
        val entries = LinkedHashMap<Uri, Entry>()
        val opened = ArrayList<Uri>()
        var declaredSize: Long? = null

        fun add(name: String, bytes: String): Uri = add(name, bytes.toByteArray())
        fun add(name: String, bytes: ByteArray): Uri {
            val uri = Uri.parse("content://held/${entries.size}")
            entries[uri] = Entry(name, bytes)
            return uri
        }

        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
            val e = entries[uri]
            val name: String? = e?.name
            val size: Long = declaredSize ?: e?.bytes?.size?.toLong() ?: -1L
            return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                addRow(arrayOf<Any?>(name, size))
            }
        }
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            opened += uri
            val e = entries[uri] ?: throw java.io.FileNotFoundException("$uri")
            val f = File(root, "held-${opened.size}").apply { writeBytes(e.bytes) }
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    // A socket that already queues `queued` bytes and refuses (as OkHttp closes the socket) any text
    // that would take it over 16 MiB.
    private class QueuedSocket(var queued: Long) : WebSocket {
        val frames = CopyOnWriteArrayList<String>()
        @Volatile var overflowed = false
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = queued
        // OkHttp's RealWebSocket.send: queueSize + size > 16 MiB closes the socket (1001).
        override fun send(text: String): Boolean {
            if (queued + text.toByteArray(Charsets.UTF_8).size > Proto.MAX_PAYLOAD) {
                overflowed = true
                return false
            }
            frames.add(text)
            return true
        }
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    @Test fun oneFileIsReadAndSentAsItsNameAndBytes() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val first = provider.add("report.txt", "hello")
        val other = provider.add("other.txt", "not this one")

        core.mirrorDrag.hold(first)

        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals("report.txt", sent.getString("name"))
        assertEquals("hello", String(Base64.decode(sent.getString("data"), Base64.DEFAULT)))
        assertFalse(sent.has("path"))
        assertFalse(sent.toString().contains(other.toString()))
        assertEquals(listOf(first), provider.opened)

        // The gesture ended: the computer lets go of it.
        core.mirrorDrag.clear()
        val cleared = socket.frames.map(::JSONObject).last { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
    }

    @Test fun aFolderNameTooBigOrMissingFileHoldsNothing() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val badName = provider.add("../escape.txt", "bytes")
        core.mirrorDrag.hold(badName)
        assertTrue(provider.opened.isEmpty())

        val big = provider.add("big.bin", "small really")
        provider.declaredSize = MirrorDrag.MAX_DATA + 1L
        core.mirrorDrag.hold(big)
        assertTrue(provider.opened.isEmpty())

        core.mirrorDrag.hold(null)
        assertTrue(provider.opened.isEmpty())
        val sent = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals(3, sent.size)
        assertTrue(sent.all { !it.has("name") && !it.has("data") })
    }

    // base64 is four characters for every three bytes.
    private fun base64Len(raw: Int): Long = 4L * ((raw + 2) / 3)

    @Test fun theRawCapIsTheMostThatFitsBeforeEscaping() {
        // A bigger file cannot fit even if no '/' needs escaping: that is all the pre-read cap claims.
        val encoded = base64Len(MirrorDrag.MAX_DATA)
        assertTrue(
            "$encoded plus the envelope and room must fit ${Proto.MAX_PAYLOAD}",
            encoded + 4096 + MirrorDrag.QUEUE_ROOM <= Proto.MAX_PAYLOAD,
        )
        // At the cap, an all-0xFF file is all '/' and doubling it overflows: Link.sendOn must refuse it.
        assertTrue(2 * encoded >= Proto.MAX_PAYLOAD)
    }

    @Test fun aFileAtTheRawCapThatEncodesWithoutSlashesIsSentUnderTheSocketLimit() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        // Zeros encode to 'A', never '/': nothing doubles, so this one fits.
        val atCap = provider.add("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA))

        core.mirrorDrag.hold(atCap)

        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertTrue(sent.has("data"))
        assertEquals(listOf(atCap), provider.opened)
        assertTrue(sent.toString().toByteArray(Charsets.UTF_8).size + MirrorDrag.QUEUE_ROOM <= Proto.MAX_PAYLOAD)
    }

    @Test fun anAllOnesFileAtTheRawCapClearsInsteadOfSendingTheBody() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        // 0xFF is base64 '/', which org.json writes as '\/': the message doubles past the socket.
        val atCap = provider.add("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA) { 0xFF.toByte() })

        core.mirrorDrag.hold(atCap)

        val drag = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        val cleared = drag.single()
        assertFalse("the body must not be queued", cleared.has("name"))
        assertFalse("the body must not be queued", cleared.has("data"))
        // It was read and measured, not refused by size alone.
        assertEquals(listOf(atCap), provider.opened)
    }

    @Test fun aFileWhoseBase64HasSlashesIsJudgedOnTheEscapedLength() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)
        val raw = 7 * 1024 * 1024
        val bytes = ByteArray(raw) { 0xFF.toByte() }
        val unescaped = base64Len(raw)
        // Unescaped it would fit, escaped it does not: only the escaped length can decide.
        assertTrue(unescaped + 4096 < Proto.MAX_PAYLOAD)
        assertTrue(2 * unescaped >= Proto.MAX_PAYLOAD)
        val body = msg(Proto.T.PHONE_DRAG_FILE, "name" to "slashes.bin", "data" to Base64.encodeToString(bytes, Base64.NO_WRAP))
        assertTrue(body.toString().toByteArray(Charsets.UTF_8).size >= Proto.MAX_PAYLOAD)

        val held = provider.add("slashes.bin", bytes)
        core.mirrorDrag.hold(held)

        val drag = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        val cleared = drag.single()
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
        assertEquals(listOf(held), provider.opened)
    }

    @Test fun aFileOverTheRawCapHoldsNothingAndIsNotQueued() = withCore { core, provider ->
        val socket = RecordingSocket()
        connect(core, socket)

        // One byte over the cap: refused before the URI is opened.
        provider.declaredSize = MirrorDrag.MAX_DATA + 1L
        core.mirrorDrag.hold(provider.add("over.bin", "small really"))
        assertTrue(provider.opened.isEmpty())

        // The old 16 MB raw cap fits the socket only before base64: still refused, never sent.
        provider.declaredSize = Proto.MAX_PAYLOAD - 1L
        core.mirrorDrag.hold(provider.add("old-cap.bin", "small really"))
        assertTrue(provider.opened.isEmpty())

        val sent = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }
        assertEquals(2, sent.size)
        assertTrue(sent.all { !it.has("name") && !it.has("data") })
    }

    private companion object {
        // Both queue cases use the same zero-filled file. Share only its serialized size.
        val zeroBody by lazy { dragBody("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA)) }

        fun dragBody(name: String, bytes: ByteArray): Int =
            msg(Proto.T.PHONE_DRAG_FILE, "name" to name, "data" to Base64.encodeToString(bytes, Base64.NO_WRAP))
                .toString().toByteArray(Charsets.UTF_8).size
    }

    private fun dragFrames(frames: List<String>): List<JSONObject> =
        frames.map(::JSONObject).filter { it.optString("t") == Proto.T.PHONE_DRAG_FILE }

    @Test fun aFileThatFitsAloneIsClearedWhenTheQueueIsAlreadyFull() = withCore { core, provider ->
        // 1 MiB is what Files.kt keeps queued during a phone -> computer file send.
        val socket = QueuedSocket(1024L * 1024)
        connect(core, socket)
        val atCap = provider.add("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA))
        val body = zeroBody
        // Alone it fits, so a message-only check would send it; behind the queued send it does not.
        assertTrue("$body alone must fit", body < Proto.MAX_PAYLOAD)
        assertTrue("$body behind 1 MiB must not", body + 1024L * 1024 > Proto.MAX_PAYLOAD)

        core.mirrorDrag.hold(atCap)

        assertFalse("no send may overflow OkHttp's queue", socket.overflowed)
        val cleared = dragFrames(socket.frames).single()
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
        // It was read and judged at send time, not refused by size.
        assertEquals(listOf(atCap), provider.opened)
    }

    @Test fun aRandomTwelveMegabyteFileIsClearedBehindAQueuedFileSend() = withCore { core, provider ->
        val socket = QueuedSocket(1024L * 1024)
        connect(core, socket)
        val bytes = ByteArray(12_000_000).also { Random(1209).nextBytes(it) }
        val held = provider.add("random.bin", bytes)
        val body = dragBody("random.bin", bytes)
        assertTrue("$body alone must fit", body < Proto.MAX_PAYLOAD)
        assertTrue("$body behind 1 MiB must not", body + 1024L * 1024 > Proto.MAX_PAYLOAD)

        core.mirrorDrag.hold(held)

        assertFalse("no send may overflow OkHttp's queue", socket.overflowed)
        val cleared = dragFrames(socket.frames).single()
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
        assertEquals(listOf(held), provider.opened)
    }

    @Test fun theDragMessageIsJudgedAgainstTheQueueAtTheBoundary() = withCore { core, provider ->
        val atCap = provider.add("at-cap.bin", ByteArray(MirrorDrag.MAX_DATA))
        val body = zeroBody
        val edge = Proto.MAX_PAYLOAD - MirrorDrag.QUEUE_ROOM - body
        assertTrue(MirrorDrag.fitsSocket(body, edge.toLong()))
        assertFalse(MirrorDrag.fitsSocket(body, edge + 1L))

        val fits = QueuedSocket(edge.toLong())
        connect(core, fits)
        core.mirrorDrag.hold(atCap)
        assertFalse(fits.overflowed)
        val sent = dragFrames(fits.frames).single()
        assertEquals(setOf("t", "name", "data"), sent.keys().asSequence().toSet())

        val over = QueuedSocket(edge + 1L)
        connect(core, over)
        core.mirrorDrag.hold(atCap)
        assertFalse(over.overflowed)
        val cleared = dragFrames(over.frames).single()
        assertFalse(cleared.has("name"))
        assertFalse(cleared.has("data"))
    }

    private fun connect(core: Core, socket: WebSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun withCore(block: (Core, HeldProvider) -> Unit) {
        val app = RuntimeEnvironment.getApplication()
        val root = File(app.cacheDir, "mirror-drag-${System.nanoTime()}").apply { mkdirs() }
        val provider = HeldProvider(root)
        provider.attachInfo(app, ProviderInfo().apply { authority = "held" })
        ShadowContentResolver.registerProviderInternal("held", provider)
        val core = core(app)
        try {
            block(core, provider)
        } finally {
            core.bg.shutdownNow()
            core.bg.awaitTermination(2, TimeUnit.SECONDS)
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            root.deleteRecursively()
        }
    }
}
