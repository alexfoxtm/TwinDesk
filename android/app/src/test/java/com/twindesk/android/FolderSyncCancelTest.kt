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
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

// Galaxy -> Mac folder sync: Cancel (the Files page or the notification) aborts the transfer
// by id on the socket that granted it, without a batch, and releases its waiter. A late
// acceptance or end sends nothing. An ordinary send keeps its batch cancel.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FolderSyncCancelTest {
    @Test fun cancellingAFolderSyncIsIdOnlyAndReleasesItsWaiter() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val heard = CopyOnWriteArrayList<Pair<String, Boolean>>()
        core.files.folderSyncHook = { id, ok, _ -> heard.add(id to ok) }
        val frames = { socket.frames.map(::JSONObject) }
        val source = File(core.ctx.cacheDir, "sync.txt").apply { writeText("sync") }
        var id = ""
        assertTrue(core.files.send(
            listOf(Files.Item(Uri.fromFile(source), source.name, source.length(), "Docs/sync.txt")),
            kind = "folder-sync", batch = "fs-cancel", sync = Files.SyncOffer("grant-1", "0".repeat(64)),
        ) { id = it })
        assertTrue(id.isNotEmpty())

        core.files.cancel("fs-cancel")

        waitUntil { heard.any { it.first == id } }
        assertEquals(listOf(id to false), heard.toList())
        val cancel = frames().single { it.optString("t") == Proto.T.FILE_CANCEL }
        assertEquals(id, cancel.optString("id"))
        assertFalse(cancel.has("batch"))
        assertTrue(core.files.sending.isEmpty())

        // The Mac's acceptance crossed the cancel: it must not start an upload or send an end.
        core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to id))
        awaitWorkers(core)
        assertFalse(frames().any { it.optString("t") == Proto.T.FILE_END && it.optString("id") == id })
    }

    @Test fun cancellingAnOrdinarySendKeepsItsBatch() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val frames = { socket.frames.map(::JSONObject) }
        val source = File(core.ctx.cacheDir, "manual.txt").apply { writeText("manual") }
        assertTrue(core.files.send(
            listOf(Files.Item(Uri.fromFile(source), source.name, source.length(), "")),
            kind = "send", batch = "send-cancel",
        ))

        core.files.cancel("send-cancel")

        waitUntil { frames().any { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("batch") == "send-cancel" } }
        val cancel = frames().single { it.optString("t") == Proto.T.FILE_CANCEL }
        assertTrue(cancel.has("batch"))
        assertFalse(cancel.optString("id").isEmpty())
    }

    // The input worker is held by unrelated incoming I/O when Cancel is tapped: the fence still
    // runs at the tap, so the pump released afterwards finds nothing to end, and the sender is
    // already empty while that worker is still busy.
    @Test fun cancelFencesTheSyncWhileTheInputWorkerIsHeld() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        val frames = { socket.frames.map(::JSONObject) }
        val source = File(core.ctx.cacheDir, "sync-held.txt").apply { writeText("sync") }
        var id = ""
        assertTrue(core.files.send(
            listOf(Files.Item(Uri.fromFile(source), source.name, source.length(), "Docs/sync.txt")),
            kind = "folder-sync", batch = "fs-held", sync = Files.SyncOffer("grant-1", "0".repeat(64)),
        ) { id = it })

        // Hold the input worker (Cancel's slow cleanup) and the pump (the upload).
        val io = core.files.read("io") as ExecutorService
        val pump = core.files.read("pump") as ExecutorService
        val held = CountDownLatch(1)
        val inIo = CountDownLatch(1)
        val inPump = CountDownLatch(1)
        io.execute { inIo.countDown(); held.await() }
        pump.execute { inPump.countDown(); held.await() }
        try {
            assertTrue(inIo.await(5, TimeUnit.SECONDS))
            assertTrue(inPump.await(5, TimeUnit.SECONDS))

            core.files.onMessage(Proto.T.FILE_ACCEPT, msg(Proto.T.FILE_ACCEPT, "id" to id))
            core.files.cancel("fs-held")

            // Fenced at the tap: the batch is gone and its id-only cancel is already on the wire.
            assertTrue("the sync was not fenced at the tap", core.files.sending.isEmpty())
            assertTrue(frames().any { it.optString("t") == Proto.T.FILE_CANCEL && it.optString("id") == id })
        } finally {
            held.countDown()
        }

        awaitWorkers(core)
        assertFalse("a cancelled sync sent its end", frames().any { it.optString("t") == Proto.T.FILE_END && it.optString("id") == id })
    }

    // Both workers are single-threaded. Finish cancellation and any accepted upload
    // before checking the socket's append-only record, even on a slow machine.
    private fun awaitWorkers(core: Core) {
        for (worker in listOf("io", "pump"))
            (core.files.read(worker) as ExecutorService).submit {}.get(5, TimeUnit.SECONDS)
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
            assertTrue("Timed out waiting for the folder-sync cancel", System.nanoTime() < end)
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
