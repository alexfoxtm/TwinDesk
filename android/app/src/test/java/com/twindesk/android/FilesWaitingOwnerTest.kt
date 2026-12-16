// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import okhttp3.WebSocket
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

// Files.Waiting names the computer and its pairing: a new pairing on the same id gets none of the
// old one's files, the same pairing still gets them once (also after a restart), and Forget clears
// them. An older saved entry with no pairing stays visible and is never sent on a guess.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FilesWaitingOwnerTest {
    private val hostA = Host("mac-a", "Mac A", "mac", "192.0.2.1", 4321, "fp-a", "token-a", 0)
    private val hostB = Host("mac-a", "Mac B", "mac", "192.0.2.2", 4321, "fp-b", "token-b", 0)

    private fun fileUri(context: Context, authority: String = "com.twindesk.test.waiting"): Uri {
        val f = File(context.cacheDir, "waiting.txt").apply { writeText("waiting") }
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor? = null
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
                ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
            override fun getType(uri: Uri): String = "text/plain"
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(context, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        return Uri.parse("content://$authority/one")
    }

    private fun connect(core: Core, socket: RecordingSocket, host: Host) {
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    // onWelcome queues its flush on the background pool, which hands work to the files pools:
    // barriers in that order, a few rounds, drain all of it before an assertion.
    private fun settle(core: Core) {
        repeat(3) {
            core.bg.submit { }.get(5, TimeUnit.SECONDS)
            (core.files.read("io") as ExecutorService).submit { }.get(5, TimeUnit.SECONDS)
            (core.files.read("pump") as ExecutorService).submit { }.get(5, TimeUnit.SECONDS)
        }
    }

    private fun fileTraffic(socket: RecordingSocket) = socket.frames.map(::JSONObject).filter { it.optString("t").startsWith("file") }

    private fun waitUntil(what: String, ms: Long = 5000, fn: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!fn()) {
            if (System.currentTimeMillis() > end) fail("timed out: $what")
            Thread.sleep(20)
        }
    }

    private fun dispose(core: Core) {
        core.files.onClosed()
        core.bg.shutdownNow()
        core.timers.shutdownNow()
        (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core(RuntimeEnvironment.getApplication())
        try { block(core) } finally { dispose(core) }
    }

    @Test fun forgettingAComputerDropsItsWaitingFilesFromMemoryAndDisk() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA))
        assertTrue(core.files.send(listOf(item), "send"))
        assertEquals(listOf("mac-a"), core.files.waiting.map { it.host })
        core.forget("mac-a")
        assertTrue(core.files.waiting.isEmpty())
        assertFalse(core.store.prefsString("files.waiting", "[]").contains("waiting.txt"))
    }

    @Test fun aNewPairingOnTheSameIdGetsNothingOfTheOldPairingsFiles() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA))
        assertTrue(core.files.send(listOf(item), "send"))
        core.store.saveHosts(listOf(hostB)) // the id stays, the pairing (token) is new
        val socket = RecordingSocket()
        connect(core, socket, hostB)
        core.files.onWelcome(hostB)
        settle(core)
        assertEquals("no file traffic to the new pairing", emptyList<JSONObject>(), fileTraffic(socket))
        assertEquals(1, core.files.waiting.size)
    }

    @Test fun theSamePairingReconnectsAndSendsExactlyOnce() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA))
        assertTrue(core.files.send(listOf(item), "send"))
        val socket = RecordingSocket()
        connect(core, socket, hostA)
        core.files.onWelcome(hostA)
        settle(core)
        assertEquals(1, fileTraffic(socket).count { it.optString("t") == Proto.T.FILE_OFFER })
        assertTrue(core.files.waiting.isEmpty())
        core.files.onWelcome(hostA)
        settle(core)
        assertEquals(1, fileTraffic(socket).count { it.optString("t") == Proto.T.FILE_OFFER })
    }

    @Test fun aRestartOfTheSamePairingSendsExactlyOnce() {
        val context = RuntimeEnvironment.getApplication()
        val uri = fileUri(context)
        val first = core(context)
        try {
            first.store.saveHosts(listOf(hostA))
            assertTrue(first.files.send(listOf(Files.Item(uri, "waiting.txt", 7)), "send"))
        } finally {
            dispose(first)
        }
        val second = core(context)
        try {
            waitUntil("the saved waiting file loads") { second.files.waiting.size == 1 }
            assertTrue("the saved entry names its pairing", second.files.waiting.single().pair.isNotEmpty())
            val socket = RecordingSocket()
            connect(second, socket, hostA)
            second.files.onWelcome(hostA)
            settle(second)
            assertTrue("connected: ${socket.frames}", socket.frames.isNotEmpty())
            assertEquals("the loaded entry went", 0, second.files.waiting.size)
            assertEquals(1, fileTraffic(socket).count { it.optString("t") == Proto.T.FILE_OFFER })
        } finally {
            dispose(second)
        }
    }

    @Test fun anOlderSavedEntryStaysVisibleAndIsNotSentToAnUnprovenPairing() {
        val context = RuntimeEnvironment.getApplication()
        val uri = fileUri(context)
        val legacy = JSONArray().put(
            JSONObject().put("id", "old").put("name", "waiting.txt").put("cont", "")
                .put("host", "mac-a").put("hostName", "Mac A").put("paused", false).put("at", System.currentTimeMillis())
                .put("items", JSONArray().put(JSONObject().put("uri", uri.toString()).put("name", "waiting.txt").put("size", 7).put("rel", "")))
        )
        context.getSharedPreferences("twindesk", Context.MODE_PRIVATE).edit().putString("files.waiting", legacy.toString()).apply()
        val core = core(context)
        try {
            waitUntil("the older entry loads") { core.files.waiting.size == 1 }
            core.store.saveHosts(listOf(hostA))
            val socket = RecordingSocket()
            connect(core, socket, hostA)
            core.files.onWelcome(hostA)
            settle(core)
            assertEquals("no pairing proof, so nothing goes", emptyList<JSONObject>(), fileTraffic(socket))
            assertEquals("it stays for a Remove", 1, core.files.waiting.size)
        } finally {
            dispose(core)
        }
    }
}
