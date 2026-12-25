// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An incoming file whose Downloads row was inserted but whose stream cannot be opened is
// cancelled without leaving a hidden pending row behind. The row's name has only whole characters.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerIncomingFileTest {
    // MediaStore's Downloads collection, kept small: an insert adds a pending row, delete removes it.
    private class Downloads(private val dir: File? = null) : ContentProvider() {
        val rows = LinkedHashMap<Uri, ContentValues>()
        val files = LinkedHashMap<Uri, File>()
        val names = ArrayList<String>() // of every row asked for, also those deleted since
        val folders = ArrayList<String>() // the same rows' folders
        private var next = 1L
        override fun onCreate() = true
        override fun insert(uri: Uri, values: ContentValues?): Uri {
            val row = ContentUris.withAppendedId(uri, next++)
            rows[row] = ContentValues(values ?: ContentValues())
            names.add(values?.getAsString(MediaStore.Downloads.DISPLAY_NAME).orEmpty())
            folders.add(values?.getAsString(MediaStore.Downloads.RELATIVE_PATH).orEmpty())
            return row
        }
        // A full disk or a revoked write grant when dir is null: the row exists but no stream does.
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
            val root = dir ?: return null
            val f = files.getOrPut(uri) { File(root, "dl-${uri.lastPathSegment}.bin") }
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_TRUNCATE)
        }
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
            files.remove(uri)?.delete()
            return if (rows.remove(uri) != null) 1 else 0
        }
        override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int {
            val row = rows[uri] ?: return 0
            if (values != null) row.putAll(values)
            return 1
        }
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
        override fun getType(uri: Uri): String? = null
    }

    @Test fun aFailedOpenLeavesNoPendingRow() =
        assertEquals("the pending Downloads row was left behind", 0, offered("note.txt").rows.size)

    @Test fun aLongNameIsNotCutInsideAnEmoji() {
        val name = offered("a".repeat(199) + "\uD83D\uDE00" + "b".repeat(60) + ".pdf").names.single()
        assertEquals("half an emoji was left in the name", name, String(name.toByteArray()))
        assertTrue("the extension was cut off: $name", name.endsWith(".pdf"))
        assertTrue("Android stores at most 255 bytes", name.toByteArray().size <= 255)
    }

    // Half an emoji left by the sender's own cut is dropped before the name is checked.
    @Test fun halfAnEmojiFromTheSenderIsDropped() {
        assertEquals("ab.txt", offered("a\uD83Db.txt").names.single())
        assertEquals("file", offered("..\uD83D").names.single())
    }

    // "..", spaces and a letter pass the check for ".." and are then cut and trimmed to it.
    @Test fun aCutNameIsNeverAParentFolder() {
        val gap = " ".repeat(220)
        for (dots in listOf("..", ".")) {
            assertEquals("Download/TwinDesk/file/", offered("$dots${gap}x/note.txt").folders.single())
            assertEquals("file", offered("$dots${gap}x").names.single())
        }
        assertEquals("Download/TwinDesk/Trip/", offered("Trip/note.txt").folders.single())
    }

    @Test fun aNameThatFitsIsUnchanged() {
        for (name in listOf("note.txt", "Отчёт за май.pdf", "\uD83D\uDE00 party.jpg", "a".repeat(196) + ".txt"))
            assertEquals(name, offered(name).names.single())
    }

    // Remote phone offers 1 file of a 3-file batch and disconnects before offering the rest:
    // the incomplete batch, busy line, and ongoing notification are cleared.
    @Test fun aDisconnectClearsAnIncompleteIncomingBatch() = withHost { core, ws, downloads ->
        Notify.channels(core.ctx)
        val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }
        inOffer.invoke(
            core.peer,
            JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", "part1.txt")
                .put("rel", "part1.txt")
                .put("size", 12)
                .put("batch", "batch-3")
                .put("count", 3)
                .put("bytes", 36),
        )
        assertNotNull(core.peer.busyLine)
        val batches = core.peer.read("batches") as Map<*, *>
        assertEquals(1, batches.size)
        val batchKey = (batches.values.single() as Peer.Batch).key

        // Deliver the first file so progress posts an ongoing notification and done < count stays open.
        val putOut = ByteArrayOutputStream()
        core.peer.onRequest(
            "PUT",
            "/peer/f/incoming-1",
            mapOf(Peer.HDR to "session-key"),
            ByteArrayInputStream("hello world!".toByteArray()),
            putOut,
            ws.sock,
        )
        assertTrue(putOut.toString().startsWith("HTTP/1.1 200 OK"))
        val work = core.peer.read("work") as ExecutorService
        work.shutdown()
        assertTrue("timed out waiting for work executor", work.awaitTermination(5, TimeUnit.SECONDS))
        assertNotNull("batch should still be active waiting for remaining 2 files", core.peer.busyLine)
        assertTrue(Notify.nm(core.ctx).activeNotifications.any { it.id == 1000 + batchKey })

        core.peer.onClose(ws)

        assertNull("disconnected partial batch left busyLine stuck", core.peer.busyLine)
        assertTrue("disconnected partial batch leaked in batches", batches.isEmpty())
        assertTrue((core.peer.read("inFiles") as Map<*, *>).isEmpty())
        assertTrue(
            "disconnected partial batch left its notification behind",
            Notify.nm(core.ctx).activeNotifications.none { it.id == 1000 + batchKey },
        )
        assertEquals(1, downloads.rows.size)
    }

    // Disconnecting while the only offered file of a multi-file batch is still unreceived clears both.
    @Test fun aDisconnectBeforeAnyBytesClearsAnIncompleteBatch() = withHost { core, ws, downloads ->
        val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }
        inOffer.invoke(
            core.peer,
            JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", "part1.txt")
                .put("rel", "part1.txt")
                .put("size", 12)
                .put("batch", "batch-3")
                .put("count", 3)
                .put("bytes", 36),
        )
        assertNotNull(core.peer.busyLine)

        core.peer.onClose(ws)

        assertNull("disconnected partial batch left busyLine stuck", core.peer.busyLine)
        assertTrue((core.peer.read("batches") as Map<*, *>).isEmpty())
        assertTrue((core.peer.read("inFiles") as Map<*, *>).isEmpty())
        assertTrue("pending Downloads row for unreceived file was left behind", downloads.rows.isEmpty())
    }

    // A second PUT for the same file while the first is in progress gets 409; one after completion
    // gets 404. Neither touches or corrupts the transferred file.
    @Test fun aDuplicatePutWhileActiveOrAfterCompletionLeavesTheFileIntact() = withHost { core, ws, downloads ->
        val payload = "hello world!".toByteArray()
        val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }
        inOffer.invoke(
            core.peer,
            JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", "note.txt")
                .put("rel", "note.txt")
                .put("size", payload.size)
                .put("batch", "batch-1")
                .put("count", 1)
                .put("bytes", payload.size),
        )
        val uri = downloads.rows.keys.single()

        val active = CountDownLatch(1)
        val release = CountDownLatch(1)
        val pausedBody = object : InputStream() {
            private var pos = 0
            override fun read(): Int {
                val b = ByteArray(1)
                val n = read(b, 0, 1)
                return if (n < 0) -1 else b[0].toInt() and 0xff
            }
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (pos >= payload.size) return -1
                if (pos == 0) {
                    val half = payload.size / 2
                    val n = minOf(len, half)
                    System.arraycopy(payload, 0, b, off, n)
                    pos += n
                    return n
                }
                active.countDown()
                assertTrue("timed out waiting for concurrent PUT", release.await(5, TimeUnit.SECONDS))
                val n = minOf(len, payload.size - pos)
                System.arraycopy(payload, pos, b, off, n)
                pos += n
                return n
            }
        }

        val firstOut = ByteArrayOutputStream()
        var firstErr: Throwable? = null
        val t = Thread {
            try {
                core.peer.onRequest("PUT", "/peer/f/incoming-1", mapOf(Peer.HDR to "session-key"), pausedBody, firstOut, ws.sock)
            } catch (e: Throwable) {
                firstErr = e
            }
        }
        t.start()
        assertTrue("first PUT never became active", active.await(5, TimeUnit.SECONDS))

        val secondOut = ByteArrayOutputStream()
        core.peer.onRequest(
            "PUT",
            "/peer/f/incoming-1",
            mapOf(Peer.HDR to "session-key"),
            ByteArrayInputStream("CORRUPTED!!!".toByteArray()),
            secondOut,
            ws.sock,
        )
        assertTrue("expected 409 for active duplicate PUT, got: $secondOut", secondOut.toString().startsWith("HTTP/1.1 409 Conflict"))

        release.countDown()
        t.join(5_000)
        assertNull("first PUT threw: $firstErr", firstErr)
        assertTrue("expected 200 for first PUT, got: $firstOut", firstOut.toString().startsWith("HTTP/1.1 200 OK"))

        val replayOut = ByteArrayOutputStream()
        core.peer.onRequest(
            "PUT",
            "/peer/f/incoming-1",
            mapOf(Peer.HDR to "session-key"),
            ByteArrayInputStream("REPLAYED!!!!".toByteArray()),
            replayOut,
            ws.sock,
        )
        assertTrue("expected 404 after completion, got: $replayOut", replayOut.toString().startsWith("HTTP/1.1 404 Not Found"))

        val work = core.peer.read("work") as ExecutorService
        work.shutdown()
        assertTrue("timed out waiting for work executor", work.awaitTermination(5, TimeUnit.SECONDS))
        assertEquals(0, downloads.rows[uri]?.getAsInteger(MediaStore.Downloads.IS_PENDING))
        assertEquals("hello world!", downloads.files[uri]?.readText())
        assertTrue((core.peer.read("inFiles") as Map<*, *>).isEmpty())
        assertTrue((core.peer.read("batches") as Map<*, *>).isEmpty())
        assertNull(core.peer.busyLine)
    }

    private fun withHost(block: (Core, PeerServer.Ws, Downloads) -> Unit) {
        val app = RuntimeEnvironment.getApplication()
        val dir = File(app.cacheDir, "peer-incoming-${System.nanoTime()}").apply { mkdirs() }
        val downloads = Downloads(dir)
        downloads.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        val core = core(app)
        try {
            val ws = peerSocket()
            core.peer.write("hostWs", ws)
            core.peer.write("role", "host")
            core.peer.write("peerId", "phone-a")
            core.peer.write("key", "session-key")
            block(core, ws, downloads)
        } finally {
            (core.peer.read("work") as ExecutorService).shutdownNow()
            (core.peer.read("xfer") as ExecutorService).shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            dir.deleteRecursively()
        }
    }

    private fun offered(name: String): Downloads {
        val app = RuntimeEnvironment.getApplication()
        val downloads = Downloads()
        downloads.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        val core = core(app)
        try {
            val offer = JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", name)
                .put("rel", name)
                .put("size", 12)
                .put("batch", "batch-1")
                .put("count", 1)
                .put("bytes", 12)
            val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }

            inOffer.invoke(core.peer, offer)
            return downloads
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
