// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.net.Uri
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService

// Galaxy -> Mac folder sync: each uploaded file stays known to Files until the Mac's
// file.done, so FolderSync hears it and starts the next file at once (not after its
// 120-second wait). Two files in a row, each acknowledged.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FolderSyncAckTest {
    @Test fun eachUploadedSyncFileHearsItsFileDone() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val heard = CopyOnWriteArrayList<Pair<String, Boolean>>()
        core.files.folderSyncHook = { id, ok, _ -> heard.add(id to ok) }
        val frames = { socket.frames.map(::JSONObject) }

        for ((n, text) in listOf("first file", "second file").withIndex()) {
            val source = File(core.ctx.cacheDir, "sync-$n.txt").apply { writeText(text) }
            var id = ""
            assertTrue(core.files.send(
                listOf(Files.Item(Uri.fromFile(source), source.name, source.length(), "Docs/${source.name}")), kind = "folder-sync",
                batch = "fs-$n", sync = Files.SyncOffer("grant", "0".repeat(64)),
            ) { id = it })
            assertTrue(id.isNotEmpty())
            val offer = frames().single { it.optString("t") == Proto.T.FILE_OFFER && it.optString("id") == id }
            assertEquals("folder-sync", offer.getString("drop"))
            core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to id), route)
            waitUntil { frames().any { it.optString("t") == Proto.T.FILE_END && it.optString("id") == id } }
            core.files.onMessage(Proto.T.FILE_DONE, msg(Proto.T.FILE_DONE, "id" to id, "ok" to true), route)
            waitUntil { heard.any { it.first == id } }
            assertEquals(listOf(id to true), heard.filter { it.first == id })
        }
        assertEquals(2, heard.size)
        assertTrue(core.files.sending.isEmpty())
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun waitUntil(check: () -> Boolean) {
        val end = System.nanoTime() + 3_000_000_000
        while (!check()) {
            assertTrue("Timed out waiting for folder sync", System.nanoTime() < end)
            Thread.sleep(10)
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        try { block(core) } finally {
            core.files.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
