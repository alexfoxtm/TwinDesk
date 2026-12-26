// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone-to-phone send ends when the other phone cancels it or the session goes: its "Sending"
// line does not stay behind.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files.createSymbolicLink
import java.util.concurrent.ExecutorService
import kotlin.io.path.ExperimentalPathApi
import kotlin.io.path.createTempDirectory
import kotlin.io.path.deleteRecursively
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import org.robolectric.shadows.ShadowEnvironment

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerOutgoingFileTest {
    private fun item(name: String) = Files.Item(Uri.parse("content://fixture/$name"), name, 12)

    private fun offers(ws: PeerServer.Ws) = ws.sentMessages().filter { it.optString("t") == "f.offer" }.map { it.getString("id") }

    @OptIn(ExperimentalPathApi::class)
    @Config(shadows = [ShadowEnvironmentManager::class])
    @Test fun saveKeepsRelativePathsAndSkipsLinksBelowStorage() = withPeer { core, ws ->
        val temp = createTempDirectory()
        try {
            val root = temp.resolve("volume/storage").toFile()
            val docs = root.resolve("Docs")
            docs.resolve("sub").mkdirs()
            docs.resolve("sub/note.txt").writeText("note")
            val single = root.resolve("single.txt").apply { writeText("single") }
            val via = createSymbolicLink(temp.resolve("via"), root.parentFile!!.toPath())
            ShadowEnvironment.setExternalStorageDirectory(via.resolve("storage"))

            // Even links whose targets are inside storage cannot be selected.
            createSymbolicLink(root.resolve("alias.txt").toPath(), single.toPath())
            createSymbolicLink(root.resolve("alias").toPath(), docs.toPath())
            val outside = temp.resolve("outside").toFile().apply { mkdir() }
            val other = outside.resolve("other.txt").apply { writeText("other") }
            createSymbolicLink(docs.resolve("file").toPath(), other.toPath())
            createSymbolicLink(docs.resolve("folder").toPath(), outside.toPath())

            val paths = JSONArray().put("alias.txt").put("alias/sub/note.txt").put("single.txt").put("Docs")
            Peer::class.java.getDeclaredMethod("answer", JSONObject::class.java, Any::class.java)
                .apply { isAccessible = true }.invoke(core.peer, msg("q", "op" to "fs.save", "paths" to paths), ws)
            val frames = ws.sentMessages()
            assertEquals(listOf("single.txt", "Docs/sub/note.txt"),
                frames.filter { it.optString("t") == "f.offer" }.map { it.getString("rel") })
            assertEquals(2, frames.single { it.optString("t") == "r" }.getInt("n"))
        } finally {
            temp.deleteRecursively()
        }
    }

    @Test fun aCancelFromTheReceiverEndsTheSend() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"))))
        assertNotNull(core.peer.busyLine)

        core.peer.onText(ws, msg("f.cancel", "id" to offers(ws).single()).toString())

        assertNull("the cancelled send still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
    }

    // One of two cancelled: the send goes on for the other, and ends with it.
    @Test fun aCancelledFileCountsTowardsItsBatch() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"), item("b.txt"))))
        val (a, b) = offers(ws)
        core.peer.onText(ws, msg("f.cancel", "id" to a).toString())
        assertNotNull(core.peer.busyLine)
        core.peer.onText(ws, msg("f.done", "id" to b, "ok" to true).toString())
        assertNull("the finished batch still says Sending", core.peer.busyLine)
    }

    @Test fun theSessionEndingEndsTheSend() = withPeer { core, ws ->
        assertTrue(core.peer.sendFiles(listOf(item("a.txt"), item("b.txt"))))
        val sent = ws.sentMessages().size

        core.peer.onClose(ws)

        assertEquals("", core.peer.role)
        assertNull("the ended session still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
        assertEquals("the ended session was written to", sent, ws.sentMessages().size)
    }

    // Files are offered from a worker, so the session can end between two of them: ended() then
    // clears the first offer, and the rest are this send's to finish.
    @Test fun theSessionEndingBetweenTwoOffersEndsTheSend() = withPeer { core, ws ->
        core.peer.sendFiles(during(ws) { core.peer.onClose(ws) })

        assertEquals("the session ended after the first offer", 1, offers(ws).size)
        assertNull("the ended session still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
    }

    // The phone is back on a new session before the loop ends: it gets none of the old send.
    @Test fun aSessionReplacedBetweenTwoOffersEndsTheSend() = withPeer { core, ws ->
        val next = peerSocket()
        core.peer.sendFiles(during(ws) {
            core.peer.onClose(ws)
            core.peer.write("hostWs", next)
            core.peer.write("role", "host")
        })

        assertEquals("the new session was offered the old send", 0, offers(next).size)
        assertNull("the replaced session still says Sending", core.peer.busyLine)
        assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())

        // A send of the new session is its own.
        assertTrue(core.peer.sendFiles(listOf(item("d.txt"))))
        assertNotNull(core.peer.busyLine)
        core.peer.onText(next, msg("f.done", "id" to offers(next).single(), "ok" to true).toString())
        assertNull(core.peer.busyLine)
    }

    // A source file that shrank below the announced Content-Length must throw so the HTTP socket is
    // closed instead of left desynchronized on keep-alive.
    @Test fun aShortSourceFileThrowsFromPumpFile() = withPeer { core, ws ->
        val app = RuntimeEnvironment.getApplication()
        val dir = File(app.cacheDir, "peer-outgoing-${System.nanoTime()}").apply { mkdirs() }
        val shortFile = File(dir, "short.txt").apply { writeText("short") } // 5 bytes, offered as 12
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
                ParcelFileDescriptor.open(shortFile, ParcelFileDescriptor.MODE_READ_ONLY)
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
            override fun getType(uri: Uri): String? = null
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
        }
        provider.attachInfo(app, ProviderInfo().apply { authority = "fixture" })
        ShadowContentResolver.registerProviderInternal("fixture", provider)
        try {
            core.peer.write("key", "session-key")
            assertTrue(core.peer.sendFiles(listOf(item("short.txt"))))
            val id = offers(ws).single()

            try {
                core.peer.onRequest(
                    "GET",
                    "/peer/f/$id",
                    mapOf(Peer.HDR to "session-key"),
                    ByteArrayInputStream(ByteArray(0)),
                    ByteArrayOutputStream(),
                    ws.sock,
                )
                fail("expected IOException when source file is shorter than declared size")
            } catch (e: IOException) {
                assertEquals("the file shrank", e.message)
            }
            assertNull("failed short send left busyLine behind", core.peer.busyLine)
            assertTrue((core.peer.read("outFiles") as Map<*, *>).isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }

    // Three files; the event happens once, when the first has been offered and the second is next.
    private fun during(ws: PeerServer.Ws, event: () -> Unit): List<Files.Item> {
        val items = listOf(item("a.txt"), item("b.txt"), item("c.txt"))
        var fired = false
        return object : AbstractList<Files.Item>() {
            override val size get() = items.size
            override fun get(index: Int): Files.Item {
                if (!fired && index == 1 && offers(ws).size == 1) { fired = true; event() }
                return items[index]
            }
        }
    }

    private fun withPeer(block: (Core, PeerServer.Ws) -> Unit) {
        val core = core()
        try {
            val ws = peerSocket()
            core.peer.write("hostWs", ws)
            core.peer.write("role", "host")
            core.peer.write("peerId", "phone-a")
            block(core, ws)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
