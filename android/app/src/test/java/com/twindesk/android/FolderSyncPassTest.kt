// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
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
import java.io.InputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

// Galaxy -> Mac folder sync, a whole pass: the pass captures its generation when it starts, so a
// pause and resume during the source read cannot let the old pass offer the file, and an explicit
// Cancel retires a restart queued before the tap. A resume or Sync now after it still runs.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FolderSyncPassTest {
    private val authority = "com.twindesk.test.folderpass"
    private val bytes = "the phone's copy".toByteArray()
    private val modified = 1_700_000_000_000L
    private val started = CountDownLatch(1)
    private val gate = CountDownLatch(1)
    private var names = listOf("sync.txt") // the tree's files; a trailing / is a folder

    @Before fun shown() { MainActivity.shown = true }

    @After fun hidden() {
        gate.countDown()
        MainActivity.shown = false
    }

    @Test fun aRestartQueuedBeforeCancelDoesNotStartASecondUpload() = withSync { core, socket ->
        // The pass starts and blocks hashing the source file.
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
        assertTrue("the pass did not start reading", started.await(5, TimeUnit.SECONDS))

        // The window leaves and comes back during the read: a restart is queued.
        MainActivity.shown = false
        core.folderSync.background()
        MainActivity.shown = true
        core.folderSync.foreground()

        // The read finishes: the old pass is stale, and the resumed pass offers the file once.
        gate.countDown()
        waitUntil("the resumed pass's offer") { offers(socket).size == 1 }
        val first = offers(socket).single()
        val batch = first.getString("batch")
        val firstId = first.getString("id")

        // Sync now during that transfer queues another restart; Cancel retires it.
        core.folderSync.syncNow()
        core.files.cancel(batch)
        waitUntil("the cancel") { socket.frames.map(::JSONObject).any { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("id") == firstId } }
        // The single pass worker decides on a restart in finally, after clearing running.
        // Join that decision. A restart queued behind the barrier also sets running first.
        (core.folderSync.read("io") as ExecutorService).submit {}.get(5, TimeUnit.SECONDS)
        assertFalse("a restart is queued", (core.folderSync.read("running") as AtomicBoolean).get())
        assertEquals("a cancelled pass started again", 1, offers(socket).size)

        // A genuinely later Sync now still runs.
        core.folderSync.syncNow()
        waitUntil("a later Sync now's offer") { offers(socket).size == 2 }
    }

    // The offer is on the wire before the pass registers its waiter. A Cancel that lands in
    // that window must end the pass at once (not after its 120-second wait), and leave nothing
    // that a late acceptance could upload.
    @Test fun anOfferThatWentBeforeItsWaiterIsCancelled() = withGatedOffer { core, socket ->
        gate.countDown() // this test is about the offer, not the read
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
        assertTrue("no offer was sent", socket.offer.await(5, TimeUnit.SECONDS))
        val id = JSONObject(socket.pendingOffer).getString("id")

        core.files.cancel(JSONObject(socket.pendingOffer).getString("batch"))
        waitUntil("the cancel") { socket.inner.frames.map(::JSONObject).any { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("id") == id } }
        socket.release()

        // The pass ends instead of waiting for an answer the Mac will never send.
        waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
        assertEquals(1, offers(socket.inner).size)
        assertTrue(core.files.sending.isEmpty())
    }

    // A file that gets no answer in its 120 seconds is retired before the pass queued during it
    // starts: the restarted pass may offer the file again, but the unanswered copy is cancelled
    // by id and leaves the sender first, so no second live copy can be accepted later.
    @Test fun aTimedOutOfferIsRetiredBeforeTheQueuedPassStarts() = withSync { core, socket ->
        gate.countDown() // this test is about the wait, not the read
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
        @Suppress("UNCHECKED_CAST")
        val waiting = core.folderSync.read("waiting") as ConcurrentHashMap<String, CompletableFuture<Boolean>>
        waitUntil("the first offer's waiter") { waiting.isNotEmpty() }
        val firstId = waiting.keys.single()
        val firstBatch = offers(socket).single().getString("batch")

        // Sync now during the wait queues a restart; the wait then times out.
        core.folderSync.syncNow()
        assertTrue(waiting.getValue(firstId).completeExceptionally(TimeoutException()))

        waitUntil("the restarted pass's offer") { offers(socket).size == 2 }
        val frames = socket.frames.map(::JSONObject)
        val cancel = frames.indexOfFirst { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("id") == firstId }
        val second = frames.indexOfFirst { it.optString("t") == Proto.T.FILE_OFFER && it.optString("id") != firstId }
        assertTrue("the timed-out offer was not cancelled", cancel >= 0)
        assertTrue("the restart was offered before the timed-out copy was retired", cancel < second)
        assertEquals("the timed-out copy is still live beside the restart", 1, core.files.sending.size)
        assertFalse(core.files.sending.any { it.id == firstBatch })
    }

    // A name the Mac cannot take, a file over its limit, or a copy whose checksum failed is that
    // file's own outcome: it is counted as skipped and the next file is still offered.
    @Test fun aFileTheMacRefusesIsSkippedAndTheNextIsOffered() {
        names = listOf("case.txt", "huge.txt", "torn.txt", "last.txt")
        gate.countDown() // this test is about the answers, not the read
        withSync { core, socket ->
            core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
            answer(core, socket, 1, "case.txt", msg(Proto.T.FILE_REFUSE, "why" to "bad_name"))
            answer(core, socket, 2, "huge.txt", msg(Proto.T.FILE_REFUSE, "why" to "too_big"))
            answer(core, socket, 3, "torn.txt", msg(Proto.T.FILE_DONE, "ok" to false, "error" to "checksum mismatch"))
            answer(core, socket, 4, "last.txt", msg(Proto.T.FILE_DONE, "ok" to true))

            waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
            assertEquals(3, core.folderSync.skipped)
            assertEquals(1, core.folderSync.copied)
            assertTrue(core.files.sending.isEmpty())
        }
    }

    @Test fun aRefusalThatIsNotAboutTheFileEndsThePass() {
        names = listOf("first.txt", "second.txt")
        gate.countDown()
        withSync { core, socket ->
            core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
            answer(core, socket, 1, "first.txt", msg(Proto.T.FILE_REFUSE, "why" to "not_allowed"))

            waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
            assertEquals("the pass went on after not_allowed", 1, offers(socket).size)
            assertEquals(0, core.folderSync.skipped)
        }
    }

    // A pass the Mac's per-file answer reaches after a Cancel offers nothing more.
    @Test fun aSkippedFileDoesNotCarryACancelledPassOn() {
        names = listOf("first.txt", "second.txt")
        gate.countDown()
        withSync { core, socket ->
            core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
            waitUntil("the first offer") { offers(socket).size == 1 }
            core.files.cancel(offers(socket).single().getString("batch"))
            core.files.onMessage(Proto.T.FILE_REFUSE, msg(Proto.T.FILE_REFUSE, "id" to offers(socket).single().getString("id"), "why" to "bad_name"), core.link.currentTrustedRoute())
            waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
            assertEquals(1, offers(socket).size)
        }
    }

    // Drive's own ignore list (shared/drive.js IGNORE): a prefix or a suffix is enough.
    @Test fun unfinishedDownloadsAndSystemNamesAreNotOffered() {
        names = listOf("a.crdownload", "b.PART", "._x", "~\$d.docx", ".Trash-1000/", ".DS_Store", "notes.txt", "my.partial.txt")
        gate.countDown()
        withSync { core, socket ->
            core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))
            answer(core, socket, 1, "notes.txt", msg(Proto.T.FILE_DONE, "ok" to true))
            answer(core, socket, 2, "my.partial.txt", msg(Proto.T.FILE_DONE, "ok" to true))
            waitUntil("the pass to end") { !(core.folderSync.read("running") as AtomicBoolean).get() }
            assertEquals(6, core.folderSync.skipped)
        }
    }

    // The Mac's answer to the nth offer, once the pass waits for it.
    private fun answer(core: Core, socket: RecordingSocket, n: Int, name: String, m: JSONObject) {
        waitUntil("offer $n") { offers(socket).size >= n }
        val offer = offers(socket)[n - 1]
        assertEquals(name, offer.getString("name"))
        val id = offer.getString("id")
        waitUntil("$name's waiter") { (core.folderSync.read("waiting") as ConcurrentHashMap<*, *>).containsKey(id) }
        core.files.onMessage(m.getString("t"), m.put("id", id), core.link.currentTrustedRoute())
    }

    private fun offers(socket: RecordingSocket) = socket.frames.map(::JSONObject).filter { it.optString("t") == Proto.T.FILE_OFFER }

    private fun waitUntil(what: String, check: () -> Boolean) {
        val end = System.nanoTime() + 5_000_000_000
        while (!check()) {
            assertTrue("Timed out waiting for $what", System.nanoTime() < end)
            Thread.sleep(1)
        }
    }

    private fun withSync(block: (Core, RecordingSocket) -> Unit) = withTree(RecordingSocket(), block)

    private fun withGatedOffer(block: (Core, OfferGateSocket) -> Unit) = withTree(OfferGateSocket(), block)

    private fun <S : WebSocket> withTree(socket: S, block: (Core, S) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        try {
            val provider = object : ContentProvider() {
                override fun onCreate() = true
                override fun getType(uri: Uri): String? = null
                override fun insert(uri: Uri, values: ContentValues?): Uri? = null
                override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
                override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
                override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
                    // A child listing for the tree, or one document's size and modified time.
                    val columns = projection?.map { it }?.toTypedArray() ?: emptyArray()
                    return if (uri.lastPathSegment == "children") {
                        MatrixCursor(columns).apply {
                            if (DocumentsContract.getDocumentId(uri) != "root") return@apply
                            for ((n, name) in names.withIndex()) {
                                val mime = if (name.endsWith("/")) DocumentsContract.Document.MIME_TYPE_DIR else "text/plain"
                                addRow(arrayOf<Any>("file$n", name.trimEnd('/'), mime, bytes.size.toLong(), modified, 0))
                            }
                        }
                    } else {
                        MatrixCursor(columns).apply { addRow(arrayOf<Any>(bytes.size.toLong(), modified)) }
                    }
                }
            }
            provider.attachInfo(context, ProviderInfo().apply { this.authority = this@FolderSyncPassTest.authority })
            ShadowContentResolver.registerProviderInternal(authority, provider)

            val root = DocumentsContract.buildTreeDocumentUri(authority, "root")
            core.ctx.contentResolver.takePersistableUriPermission(root, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            core.store.setPrefsString("folderSyncTree", root.toString())
            core.store.setFlag("folderSyncOn", true)
            for (n in names.indices) shadowOf(core.ctx.contentResolver)
                .registerInputStreamSupplier(DocumentsContract.buildDocumentUriUsingTree(root, "file$n")) { GateStream() }

            connect(core, socket)
            block(core, socket)
        } finally {
            gate.countDown()
            (socket as? OfferGateSocket)?.release()
            core.files.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.folderSync.read("io") as ExecutorService).shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }

    // The socket holds the offer's send until the test has cancelled it, so the cancel lands
    // after the offer went and before the pass queued its waiter.
    private inner class OfferGateSocket : WebSocket {
        val inner = RecordingSocket()
        val offer = CountDownLatch(1)
        private val open = CountDownLatch(1)
        @Volatile var pendingOffer = ""
        fun release() = open.countDown()
        override fun request() = inner.request()
        override fun queueSize() = inner.queueSize()
        override fun send(text: String): Boolean {
            if (text.contains("\"t\":\"file.offer\"")) { pendingOffer = text; offer.countDown(); open.await(5, TimeUnit.SECONDS) }
            return inner.send(text)
        }
        override fun send(bytes: ByteString) = inner.send(bytes)
        override fun close(code: Int, reason: String?) = inner.close(code, reason)
        override fun cancel() = inner.cancel()
    }

    // The source file, hashed on the pass's thread: the first read waits until the test opens it.
    private inner class GateStream : InputStream() {
        private var at = 0
        private fun ready() { started.countDown(); gate.await(5, TimeUnit.SECONDS) }
        override fun read(): Int { ready(); return if (at < bytes.size) bytes[at++].toInt() and 0xff else -1 }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            ready()
            if (at >= bytes.size) return -1
            val n = minOf(len, bytes.size - at)
            System.arraycopy(bytes, at, b, off, n)
            at += n
            return n
        }
    }

    private fun connect(core: Core, socket: WebSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
        core.link.write("peerFolderSync", true)
    }
}
