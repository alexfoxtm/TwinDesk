// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An incoming file whose Downloads row was inserted but whose stream cannot be opened is
// cancelled without leaving a hidden pending row behind. The row's name has only whole characters.
package com.twindesk.android

import android.app.Notification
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
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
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
    private class Downloads(
        private val dir: File? = null,
        private val onOpen: (() -> Unit)? = null,
    ) : ContentProvider() {
        val rows = LinkedHashMap<Uri, ContentValues>()
        val files = LinkedHashMap<Uri, File>()
        val names = ArrayList<String>() // of every row asked for, also those deleted since
        val folders = ArrayList<String>() // the same rows' folders
        private var next = 1L
        private var openedOnce = false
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
            val pfd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_TRUNCATE)
            if (!openedOnce && onOpen != null) {
                openedOnce = true
                onOpen.invoke()
            }
            return pfd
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

    // A failing stale guest get(f) must not send f.cancel or delete a newer InFile that reused the same id.
    @Test fun aStaleGetFailureDoesNotCancelOrDeleteReusedOfferId() {
        val app = RuntimeEnvironment.getApplication()
        val dir = File(app.cacheDir, "peer-incoming-get-${System.nanoTime()}").apply { mkdirs() }
        val downloads = Downloads(dir)
        downloads.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        val core = core(app)
        val server = ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))
        try {
            val socket = RecordingSocket()
            core.peer.link.write("ws", socket)
            core.peer.link.write("state", "connected")
            core.peer.link.write("host", Host("phone-a", "Phone", "android", "127.0.0.1", server.localPort, "0".repeat(64), "tok", 0L))
            @Suppress("UNCHECKED_CAST")
            (core.peer.link.read("endOf") as MutableMap<Any, Any>)[socket] = "127.0.0.1" to server.localPort
            core.peer.write("role", "guest")
            core.peer.write("peerId", "phone-a")
            core.peer.write("key", "session-key")

            @Suppress("UNCHECKED_CAST")
            val inFiles = core.peer.read("inFiles") as MutableMap<String, Peer.InFile>
            @Suppress("UNCHECKED_CAST")
            val batches = core.peer.read("batches") as MutableMap<String, Peer.Batch>

            val uri1 = app.contentResolver.insert(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, "old.txt")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                },
            )!!
            val out1 = app.contentResolver.openOutputStream(uri1)!!
            val f1 = Peer.InFile("shared-id", "old.txt", 12, "batch-old", uri1, out1)
            batches["batch-old"] = Peer.Batch("batch-old", 1, 12, false, "old.txt")
            inFiles["shared-id"] = f1

            val getMethod = Peer::class.java.getDeclaredMethod("get", Peer.InFile::class.java).apply { isAccessible = true }
            var getErr: Throwable? = null
            val staleThread = Thread {
                try {
                    getMethod.invoke(core.peer, f1)
                } catch (e: Throwable) {
                    getErr = e
                }
            }
            staleThread.start()

            // Wait until get(f1) has passed the entry guard and connected to the host socket.
            server.soTimeout = 5_000
            val accepted = server.accept()

            // Replace the old offer under the same id before the stale fetch fails.
            inFiles.remove("shared-id", f1)
            batches.remove("batch-old")
            val uri2 = app.contentResolver.insert(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, "new.txt")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                },
            )!!
            val out2 = app.contentResolver.openOutputStream(uri2)!!
            val f2 = Peer.InFile("shared-id", "new.txt", 12, "batch-new", uri2, out2)
            batches["batch-new"] = Peer.Batch("batch-new", 1, 12, false, "new.txt")
            inFiles["shared-id"] = f2
            socket.frames.clear()

            // Fail the stale fetch by closing the accepted connection mid-handshake.
            accepted.close()
            staleThread.join(5_000)
            assertNull("stale get(f1) threw: $getErr", getErr)

            assertTrue(
                "stale get(f1) sent f.cancel for reused id: ${socket.frames}",
                socket.frames.none { JSONObject(it).optString("t") == "f.cancel" },
            )
            assertSame("newer InFile was removed by stale get(f1)", f2, inFiles["shared-id"])
            assertTrue("newer MediaStore row was deleted by stale get(f1)", downloads.rows.containsKey(uri2))
            assertTrue("newer batch was removed by stale get(f1)", batches.containsKey("batch-new"))

            // Positive control: a failing active get(f2) does cancel and delete its own entry.
            var activeErr: Throwable? = null
            val activeThread = Thread {
                try {
                    getMethod.invoke(core.peer, f2)
                } catch (e: Throwable) {
                    activeErr = e
                }
            }
            activeThread.start()
            server.accept().close()
            activeThread.join(5_000)
            assertNull("active get(f2) threw: $activeErr", activeErr)

            assertTrue(
                "active get(f2) failure should send f.cancel",
                socket.frames.any {
                    val m = JSONObject(it)
                    m.optString("t") == "f.cancel" && m.optString("id") == "shared-id"
                },
            )
            assertFalse("active InFile should be removed on failure", inFiles.containsKey("shared-id"))
            assertFalse("active MediaStore row should be deleted on failure", downloads.rows.containsKey(uri2))
            assertFalse("active batch should be removed on failure", batches.containsKey("batch-new"))
            runCatching { out1.close() }
        } finally {
            runCatching { server.close() }
            (core.peer.read("work") as ExecutorService).shutdownNow()
            (core.peer.read("xfer") as ExecutorService).shutdownNow()
            (core.peer.link.read("exec") as ExecutorService).shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            dir.deleteRecursively()
        }
    }

    // An f.offer queued on work right before onClose executes after disconnect/replacement
    // and must leave no Batch, InFile, pending MediaStore row, or wire message behind.
    @Test fun aQueuedOfferAfterDisconnectOrReplacementLeavesNoState() = withHost { core, ws, downloads ->
        val work = core.peer.read("work") as ExecutorService
        val started = CountDownLatch(2)
        val release = CountDownLatch(1)
        repeat(2) {
            work.execute {
                started.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
        }
        assertTrue("work threads never started", started.await(5, TimeUnit.SECONDS))

        core.peer.onText(
            ws,
            JSONObject()
                .put("t", "f.offer")
                .put("id", "queued-1")
                .put("name", "late.txt")
                .put("rel", "late.txt")
                .put("size", 12)
                .put("batch", "batch-late")
                .put("count", 3)
                .put("bytes", 36)
                .toString(),
        )

        val nextWs = peerSocket()
        core.peer.onClose(ws)
        core.peer.write("hostWs", nextWs)
        core.peer.write("role", "host")

        release.countDown()
        work.shutdown()
        assertTrue("timed out waiting for work executor", work.awaitTermination(5, TimeUnit.SECONDS))

        assertTrue("stale queued offer inserted a MediaStore row", downloads.rows.isEmpty())
        assertTrue("stale queued offer leaked a batch", (core.peer.read("batches") as Map<*, *>).isEmpty())
        assertTrue("stale queued offer leaked an InFile", (core.peer.read("inFiles") as Map<*, *>).isEmpty())
        assertNull("stale queued offer left busyLine set", core.peer.busyLine)
        assertTrue(ws.sentMessages().none { it.optString("t") in setOf("f.accept", "f.cancel") })
        assertTrue("replacement session received messages from old offer", nextWs.sentMessages().isEmpty())
    }

    // Disconnecting (and even replacing the session) mid-setup after MediaStore insert/open
    // cleans up the pending row and leaves no Batch, InFile, or wire message behind.
    @Test fun aDisconnectMidOfferSetupCleansUpPendingRowAndLeavesNoBatch() {
        val app = RuntimeEnvironment.getApplication()
        val dir = File(app.cacheDir, "peer-incoming-mid-${System.nanoTime()}").apply { mkdirs() }
        val ws = peerSocket()
        val nextWs = peerSocket()
        lateinit var core: Core
        val downloads = Downloads(dir) {
            core.peer.onClose(ws)
            core.peer.write("hostWs", nextWs)
            core.peer.write("role", "host")
        }
        downloads.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        core = core(app)
        try {
            core.peer.write("hostWs", ws)
            core.peer.write("role", "host")
            core.peer.write("peerId", "phone-a")
            core.peer.write("key", "session-key")

            core.peer.onText(
                ws,
                JSONObject()
                    .put("t", "f.offer")
                    .put("id", "mid-1")
                    .put("name", "part1.txt")
                    .put("rel", "part1.txt")
                    .put("size", 12)
                    .put("batch", "batch-mid")
                    .put("count", 3)
                    .put("bytes", 36)
                    .toString(),
            )

            val work = core.peer.read("work") as ExecutorService
            work.shutdown()
            assertTrue("timed out waiting for work executor", work.awaitTermination(5, TimeUnit.SECONDS))

            assertEquals("expected insert/openFile to run before disconnect", listOf("part1.txt"), downloads.names)
            assertTrue("pending MediaStore row was left behind", downloads.rows.isEmpty())
            assertTrue("backing file was left behind", downloads.files.isEmpty())
            assertTrue("mid-setup disconnect leaked a batch", (core.peer.read("batches") as Map<*, *>).isEmpty())
            assertTrue("mid-setup disconnect leaked an InFile", (core.peer.read("inFiles") as Map<*, *>).isEmpty())
            assertNull("mid-setup disconnect left busyLine set", core.peer.busyLine)
            assertTrue(ws.sentMessages().none { it.optString("t") in setOf("f.accept", "f.cancel") })
            assertTrue("replacement session received messages from old offer", nextWs.sentMessages().isEmpty())
        } finally {
            (core.peer.read("work") as ExecutorService).shutdownNow()
            (core.peer.read("xfer") as ExecutorService).shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            dir.deleteRecursively()
        }
    }

    // An in-flight moved() that already looked up Batch must not re-post an ongoing progress
    // notification after ended() cancels the batch.
    @Test fun movedRacingEndedDoesNotRepostProgressNotification() = withHost { core, ws, _ ->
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
        val batches = core.peer.read("batches") as Map<*, *>
        val b = batches["batch-3"] as Peer.Batch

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
        (core.peer.read("work") as ExecutorService).submit {}.get(5, TimeUnit.SECONDS)
        assertTrue(Notify.nm(core.ctx).activeNotifications.any { it.id == 1000 + b.key })

        // Reset throttle so moved() would post a progress notification if not blocked by closure.
        b.last = 0L
        val movedMethod = Peer::class.java.getDeclaredMethod("moved", String::class.java, Long::class.javaPrimitiveType).apply { isAccessible = true }
        var movedErr: Throwable? = null
        val t = Thread {
            try {
                movedMethod.invoke(core.peer, "batch-3", 1L)
            } catch (e: Throwable) {
                movedErr = e
            }
        }
        synchronized(b) {
            t.start()
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (t.state != Thread.State.BLOCKED && System.nanoTime() < deadline) Thread.yield()
            assertEquals("moved() should synchronize on Batch", Thread.State.BLOCKED, t.state)
            core.peer.onClose(ws)
        }
        t.join(5_000)
        assertNull("moved() threw: $movedErr", movedErr)
        assertTrue(batches.isEmpty())
        assertTrue(
            "stale moved() re-posted progress notification after ended()",
            Notify.nm(core.ctx).activeNotifications.none { it.id == 1000 + b.key },
        )
    }

    // An in-flight moved() that already looked up Batch must not overwrite the final completed
    // notification after finished() completes the batch.
    @Test fun movedRacingFinishedDoesNotOverwriteCompletedNotification() = withHost { core, _, downloads ->
        Notify.channels(core.ctx)
        val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }
        inOffer.invoke(
            core.peer,
            JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", "note.txt")
                .put("rel", "note.txt")
                .put("size", 12)
                .put("batch", "batch-1")
                .put("count", 1)
                .put("bytes", 12),
        )
        val batches = core.peer.read("batches") as Map<*, *>
        val b = batches["batch-1"] as Peer.Batch
        val uri = downloads.rows.keys.single()
        b.last = 0L

        val movedMethod = Peer::class.java.getDeclaredMethod("moved", String::class.java, Long::class.javaPrimitiveType).apply { isAccessible = true }
        val finishedMethod = Peer::class.java.getDeclaredMethod("finished", String::class.java, Boolean::class.javaPrimitiveType, Pair::class.java).apply { isAccessible = true }
        var movedErr: Throwable? = null
        val t = Thread {
            try {
                movedMethod.invoke(core.peer, "batch-1", 6L)
            } catch (e: Throwable) {
                movedErr = e
            }
        }
        synchronized(b) {
            t.start()
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (t.state != Thread.State.BLOCKED && System.nanoTime() < deadline) Thread.yield()
            assertEquals("moved() should synchronize on Batch", Thread.State.BLOCKED, t.state)
            finishedMethod.invoke(core.peer, "batch-1", true, uri to "text/plain")
        }
        t.join(5_000)
        assertNull("moved() threw: $movedErr", movedErr)
        assertTrue(batches.isEmpty())
        val finalNotif = Notify.nm(core.ctx).activeNotifications.singleOrNull { it.id == 1000 + b.key }
        assertNotNull("expected completed notification to remain posted", finalNotif)
        assertEquals(
            "stale moved() overwrote completed notification with an ongoing progress notification",
            0,
            finalNotif!!.notification.flags and Notification.FLAG_ONGOING_EVENT,
        )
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
