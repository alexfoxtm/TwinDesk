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
    private val other = Host("mac-b", "Mac B", "mac", "192.0.2.3", 4321, "fp-c", "token-c", 0)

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

    // Every task queued before this call has run: each thread of the pool must meet the others
    // inside the barrier before it releases, so a plain barrier cannot finish beside an earlier
    // task on another thread (the background pool has two).
    private fun drain(pool: ExecutorService, threads: Int) {
        val arrived = java.util.concurrent.CountDownLatch(threads)
        val go = java.util.concurrent.CountDownLatch(threads)
        repeat(threads) {
            pool.submit {
                arrived.countDown()
                arrived.await(20, TimeUnit.SECONDS)
                go.countDown()
            }
        }
        assertTrue("the pool drains", go.await(20, TimeUnit.SECONDS))
    }

    // onWelcome queues its flush on the background pool, which hands work to the files pools:
    // drain in that order, a few rounds, before an assertion.
    private fun settle(core: Core) {
        repeat(3) {
            drain(core.bg, 2)
            drain(core.files.read("io") as ExecutorService, 1)
            drain(core.files.read("pump") as ExecutorService, 1)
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
            waitUntil("the loaded entry is offered") { fileTraffic(socket).any { it.optString("t") == Proto.T.FILE_OFFER } }
            settle(second)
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

    // Left by an older version's Forget: no pairing then, and none after a restart either, though a
    // new pairing has taken the id meanwhile.
    @Test fun anEntryWithNoPairingStaysWithoutOneAfterARestart() {
        val context = RuntimeEnvironment.getApplication()
        val uri = fileUri(context)
        val legacy = JSONArray().put(
            JSONObject().put("id", "old").put("name", "waiting.txt").put("cont", "")
                .put("host", "mac-a").put("hostName", "Mac A").put("paused", false).put("at", System.currentTimeMillis())
                .put("items", JSONArray().put(JSONObject().put("uri", uri.toString()).put("name", "waiting.txt").put("size", 7).put("rel", "")))
        )
        context.getSharedPreferences("twindesk", Context.MODE_PRIVATE).edit().putString("files.waiting", legacy.toString()).apply()
        val first = core(context)
        try {
            waitUntil("the older entry loads and is saved") {
                JSONArray(first.store.prefsString("files.waiting", "[]")).optJSONObject(0)?.has("pair") == true
            }
            first.store.putHost(hostA)
        } finally { dispose(first) }
        val second = core(context)
        try {
            waitUntil("it loads again") { second.files.waiting.size == 1 }
            assertTrue(second.files.waitingEarlier(second.files.waiting.single()))
            val socket = RecordingSocket()
            connect(second, socket, hostA)
            second.files.onWelcome(hostA)
            settle(second)
            assertEquals("nothing goes to the new pairing", emptyList<JSONObject>(), fileTraffic(socket))
        } finally { dispose(second) }
    }

    // flush takes every entry first and sends them one by one: what changed in between is asked again.
    @Test fun anEntryTakenByAFlushGoesOnlyToItsOwnPairing() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA, other))
        assertTrue(core.files.send(listOf(item), "send"))
        val taken = core.files.waiting.single()
        core.files.waiting.clear()
        val socket = RecordingSocket()
        connect(core, socket, other)
        core.files.send(taken.items, "send", "b1", taken.cont, waited = taken)
        settle(core)
        assertEquals("another computer gets nothing", emptyList<JSONObject>(), fileTraffic(socket))
        assertEquals("it waits again for its own", listOf(taken.id), core.files.waiting.map { it.id })
        core.files.waiting.clear()
        core.store.forgetHost(hostA.id)
        core.files.send(taken.items, "send", "b2", taken.cont, waited = taken)
        settle(core)
        assertTrue("a forgotten computer's files wait for nobody", core.files.waiting.isEmpty())
        assertEquals(emptyList<JSONObject>(), fileTraffic(socket))
    }

    // The saved record's lifetime id, read as saved (the test compiles against older code too).
    private fun lifetimeOf(core: Core) =
        JSONArray(core.store.prefsString("hosts", "[]")).getJSONObject(0).optString("pairLifetime")

    // An older record has no lifetime id: the first read makes one and saves it, and an entry the
    // older version bound to the token-derived value is converted to it once.
    @Test fun anOldRecordGetsOneLifetimeAndItsOldEntryIsConverted() {
        val context = RuntimeEnvironment.getApplication()
        val uri = fileUri(context)
        val legacy = Proto.sha256(("notif pair:" + Proto.sha256(hostA.token.toByteArray()).hex()).toByteArray()).hex()
        val first = core(context)
        try { first.store.saveHosts(listOf(hostA)) } finally { dispose(first) }
        val entry = JSONObject().put("id", "old").put("name", "waiting.txt").put("cont", "")
            .put("host", hostA.id).put("hostName", hostA.name).put("pair", legacy)
            .put("paused", false).put("at", System.currentTimeMillis())
            .put("items", JSONArray().put(JSONObject().put("uri", uri.toString()).put("name", "waiting.txt").put("size", 7).put("rel", "")))
        context.getSharedPreferences("twindesk", Context.MODE_PRIVATE).edit()
            .putString("files.waiting", JSONArray().put(entry).toString()).apply()
        val second = core(context)
        try {
            waitUntil("the old entry loads") { second.files.waiting.size == 1 }
            val lifetime = lifetimeOf(second)
            assertTrue("the record was given a lifetime and saved", lifetime.isNotEmpty())
            assertEquals("the entry follows the lifetime, not the token", lifetime, second.files.waiting.single().pair)
            val socket = RecordingSocket()
            connect(second, socket, hostA)
            second.files.onWelcome(hostA)
            settle(second)
            assertEquals(1, fileTraffic(socket).count { it.optString("t") == Proto.T.FILE_OFFER })
        } finally {
            dispose(second)
        }
    }

    // A token renewal is the same pairing: the saved record read back with a new token keeps its
    // lifetime, so the entry still goes to it (and never to a fresh pairing on the same id).
    @Test fun aRenewalOfTheSameComputerKeepsItsWaitingFiles() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA))
        assertTrue(core.files.send(listOf(item), "send"))
        val before = lifetimeOf(core)
        core.store.putHost(core.store.hosts().single().copy(token = "token-a2")) // the same pair, renewed
        val renewed = core.store.hosts().single()
        assertEquals("token-a2", renewed.token)
        assertEquals("one lifetime through the renewal", before, lifetimeOf(core))
        val socket = RecordingSocket()
        connect(core, socket, renewed)
        core.files.onWelcome(renewed)
        settle(core)
        assertEquals(1, fileTraffic(socket).count { it.optString("t") == Proto.T.FILE_OFFER })
        assertTrue(core.files.waiting.isEmpty())
    }

    // The close of a batch comes later. What it keeps waits for the computer the batch was made
    // for, not for the one connected when the close runs.
    @Test fun aCutBatchKeepsItsOwnComputerWhenAnotherOneIsConnected() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA, other))
        connect(core, RecordingSocket(), hostA)
        core.files.onWelcome(hostA)
        assertTrue(core.files.send(listOf(item), "send"))
        connect(core, RecordingSocket(), other) // B is connected when A's close arrives
        core.files.onClosed()
        assertEquals(listOf(hostA.id), core.files.waiting.map { it.host })
    }

    // A mesh introduction carries the same pair with a new token. Android has no handler for it
    // today, so the saved pairing (and its lifetime) stays; a handler added later must call
    // putHost with the saved record's lifetime, which this also pins.
    @Test fun aGrantMessageAloneKeepsTheSavedPairingAndItsLifetime() = withCore { core ->
        core.store.saveHosts(listOf(hostA))
        val before = core.store.hosts().single()
        val socket = RecordingSocket()
        connect(core, socket, hostA)
        core.onMessage(JSONObject().put("t", "mesh.intro.grant").put("req", "r1").put("macId", hostA.id)
            .put("macName", hostA.name).put("os", "mac").put("fp", hostA.fp).put("port", hostA.port)
            .put("addrs", JSONArray().put(hostA.address)).put("token", "a".repeat(64)), null, socket)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        settle(core)
        assertEquals(before, core.store.hosts().single())
    }

    // Forget A while B is saved: A's cut batch is retired with it, so B is offered none of it.
    @Test fun aForgottenComputersCutBatchIsNotHandedToAnotherSavedOne() = withCore { core ->
        val item = Files.Item(fileUri(core.ctx), "waiting.txt", 7)
        core.store.saveHosts(listOf(hostA, other))
        connect(core, RecordingSocket(), hostA)
        core.files.onWelcome(hostA)
        assertTrue(core.files.send(listOf(item), "send"))
        core.forget(hostA.id) // its close comes after this
        core.files.onClosed()
        val socketB = RecordingSocket()
        connect(core, socketB, other)
        core.files.onWelcome(other)
        settle(core)
        assertEquals("nothing of A's is offered to B", emptyList<JSONObject>(),
            fileTraffic(socketB).filter { it.optString("t") == Proto.T.FILE_OFFER })
        assertTrue(core.files.waiting.isEmpty())
    }
}
