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
import java.util.concurrent.ExecutorService

// Galaxy -> Mac folder sync: turning it off withdraws the grant on the socket that granted it,
// and a revoked grant stops that file's upload before its file.end, while a manual send still goes.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FolderSyncWithdrawTest {
    @Test fun turningItOffTellsTheGrantingSocket() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))

        core.folderSync.setOn(false)

        val off = frames(socket).filter { it.optString("t") == Proto.T.FOLDER_SYNC && it.opt("on") == false }
        assertEquals(1, off.size)
        assertEquals("idle", core.folderSync.state())
    }

    @Test fun aRevokedGrantStopsItsUploadButNotAManualOne() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to true, "grant" to "grant-1"))

        val syncSource = File(core.ctx.cacheDir, "sync.txt").apply { writeText("sync") }
        var syncId = ""
        assertTrue(core.files.send(
            listOf(Files.Item(Uri.fromFile(syncSource), syncSource.name, syncSource.length(), "Docs/sync.txt")),
            kind = "folder-sync", batch = "fs-1", sync = Files.SyncOffer("grant-1", "0".repeat(64)),
        ) { syncId = it })
        val manualSource = File(core.ctx.cacheDir, "manual.txt").apply { writeText("manual") }
        assertTrue(core.files.send(
            listOf(Files.Item(Uri.fromFile(manualSource), manualSource.name, manualSource.length(), "")),
            kind = "send", batch = "send-1",
        ))
        val manualId = frames(socket).single { it.optString("t") == Proto.T.FILE_OFFER && it.optString("batch") == "send-1" }.getString("id")

        // The Mac takes the grant back (the person turned it off, or the folder changed).
        core.folderSync.onMessage(Proto.T.FOLDER_SYNC, msg(Proto.T.FOLDER_SYNC, "on" to false, "why" to "not_approved"))
        core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to syncId))
        core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to manualId))

        waitUntil { frames(socket).any { it.optString("t") == Proto.T.FILE_END && it.optString("id") == manualId } }
        assertFalse(frames(socket).any { it.optString("t") == Proto.T.FILE_END && it.optString("id") == syncId })
    }

    private fun frames(socket: RecordingSocket) = socket.frames.map(::JSONObject)

    private fun connect(core: Core, socket: RecordingSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun waitUntil(check: () -> Boolean) {
        val end = System.nanoTime() + 3_000_000_000
        while (!check()) {
            assertTrue("Timed out waiting for the manual send", System.nanoTime() < end)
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
