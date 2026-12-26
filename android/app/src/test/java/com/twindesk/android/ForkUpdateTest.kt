package com.twindesk.android

import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.Base64
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ForkUpdateTest {
    private fun offer() = JSONObject().put("available", true).put("id", "a".repeat(32))
        .put("package", "io.github.alexfoxtm.twindesk.android").put("version", BuildConfig.VERSION_NAME)
        .put("build", 78).put("versionCode", 100078).put("size", 44_000_000)
        .put("sha256", "b".repeat(64)).put("chunk", 512 * 1024)

    @Test fun higherBuildAtSameUpstreamVersionIsAccepted() {
        val candidate = ForkUpdate.parseOffer(offer(), "io.github.alexfoxtm.twindesk.android", 100077)
        assertEquals(78, candidate.build)
        assertEquals(BuildConfig.VERSION_NAME, candidate.version)
        assertEquals(100078L, candidate.code)
        assertEquals(1, candidate.window)
        assertEquals(4, ForkUpdate.parseOffer(offer().put("window", 4),
            "io.github.alexfoxtm.twindesk.android", 100077).window)

        withClient { core, updater, socket ->
            val route = requireNotNull(core.link.currentTrustedRoute())
            begin(core, updater, socket, 4)
            val first = requests(socket).single()
            assertEquals(0L, first.getLong("offset"))
            assertEquals(4, first.getInt("count"))
            val timeout = updater.read("generation") as Long
            for (index in 0..2) updater.onMessage("fork.update.chunk", chunk(index), route)
            drain(updater)
            assertEquals(1, requests(socket).size)
            assertTrue("A valid middle chunk refreshes the timeout", (updater.read("generation") as Long) > timeout)
            updater.onMessage("fork.update.chunk", chunk(3), route)
            drain(updater)
            val next = requests(socket).last()
            assertEquals(2, requests(socket).size)
            assertEquals(64L, next.getLong("offset"))
            assertEquals(2, next.getInt("count"))
            updater.onMessage("fork.update.chunk", chunk(4), route)
            drain(updater)
            assertEquals(2, requests(socket).size)
            assertEquals(80L, updater.read("offset"))
            val downloaded = updater.read("part") as java.io.File
            assertArrayEquals(ByteArray(80) { (it / 16).toByte() }, downloaded.readBytes())
            assertEquals("downloading", updater.stage)
            updater.cancel()
            drain(updater)
            updater.onMessage("fork.update.chunk", chunk(5).put("done", true), route)
            drain(updater)
            assertEquals("", updater.stage)
            assertFalse(downloaded.exists())
            assertEquals(2, requests(socket).size)

            socket.frames.clear()
            begin(core, updater, socket, null)
            assertFalse(requests(socket).single().has("count"))
            updater.onMessage("fork.update.chunk", chunk(0), route)
            drain(updater)
            assertEquals(listOf(0L, 16L), requests(socket).map { it.getLong("offset") })
            assertTrue(requests(socket).none { it.has("count") })
        }
    }

    @Test fun staleWrongPackageAndMalformedOffersFailClosed() {
        val changes = listOf("package" to "another.app", "versionCode" to 100077, "version" to "3.1.0",
            "build" to 79, "size" to (257L * 1024 * 1024), "size" to 0,
            "sha256" to "invalid", "id" to "invalid", "chunk" to (512 * 1024 + 1),
            "size" to 2.5, "available" to false, "window" to 0, "window" to 5,
            "window" to 1.5, "window" to "4", "window" to JSONObject.NULL)
        for ((key, value) in changes) {
            try {
                ForkUpdate.parseOffer(offer().put(key, value), "io.github.alexfoxtm.twindesk.android", 100077)
                fail("accepted invalid $key")
            } catch (_: IllegalArgumentException) { }
        }

        withClient { core, updater, socket ->
            val oldRoute = requireNotNull(core.link.currentTrustedRoute())
            begin(core, updater, socket, 4)
            updater.onMessage("fork.update.chunk", chunk(1), oldRoute)
            drain(updater)
            assertEquals("error", updater.stage)
            assertEquals(0L, updater.read("offset"))
            assertNull(updater.read("part"))
            assertEquals(1, requests(socket).size)

            socket.frames.clear()
            begin(core, updater, socket, 4)
            val replacement = RecordingSocket()
            connect(core, replacement)
            updater.onMessage("fork.update.chunk", chunk(0), oldRoute)
            drain(updater)
            assertEquals(0L, updater.read("offset"))
            assertTrue(replacement.frames.isEmpty())
            updater.onClosed()
            drain(updater)
            assertEquals("", updater.stage)
            assertNull(updater.read("part"))
        }
    }

    private fun requests(socket: RecordingSocket) = socket.frames.map(::JSONObject)
        .filter { it.optString("t") == "fork.update.request" }

    private fun chunk(index: Int) = JSONObject().put("id", "a".repeat(32)).put("offset", index * 16)
        .put("data", Base64.getEncoder().encodeToString(ByteArray(16) { index.toByte() })).put("done", false)

    private fun begin(core: Core, updater: ForkUpdate, socket: RecordingSocket, window: Int?) {
        updater.checkNow()
        drain(updater)
        val check = socket.frames.map(::JSONObject).last { it.optString("t") == "fork.update.check" }
        val build = BuildConfig.FORK_BUILD + 1
        val available = offer().put("check", check.getString("check")).put("package", core.ctx.packageName)
            .put("build", build).put("versionCode", 100000 + build).put("chunk", 16).put("size", 96)
        if (window != null) available.put("window", window)
        updater.onMessage("fork.update.offer", available, core.link.currentTrustedRoute())
        drain(updater)
        assertEquals("offered", updater.stage)
        updater.download()
        drain(updater)
        assertEquals("downloading", updater.stage)
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun ForkUpdate.read(name: String) =
        ForkUpdate::class.java.getDeclaredField(name).apply { isAccessible = true }.get(this)

    private fun drain(updater: ForkUpdate) {
        (updater.read("io") as ExecutorService).submit {}.get(3, TimeUnit.SECONDS)
    }

    private fun withClient(block: (Core, ForkUpdate, RecordingSocket) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        val updater = core.updates.fork
        val socket = RecordingSocket()
        try {
            connect(core, socket)
            drain(updater)
            if (BuildConfig.FLAVOR == "fdroid") {
                // F-Droid owns installation. Even a trusted Mac cannot start a download.
                assertFalse(BuildConfig.UPDATER)
                val route = requireNotNull(core.link.currentTrustedRoute())
                updater.checkNow()
                drain(updater)
                assertEquals("", updater.stage)
                assertTrue(socket.frames.isEmpty())
                updater.onMessage("fork.update.offer", offer(), route)
                updater.download()
                updater.onMessage("fork.update.chunk", chunk(0), route)
                drain(updater)
                assertFalse(updater.checked)
                assertNull(updater.offer)
                assertEquals("", updater.stage)
                assertNull(updater.read("part"))
                assertTrue(socket.frames.isEmpty())
            } else {
                block(core, updater, socket)
            }
        } finally {
            updater.onClosed()
            drain(updater)
            core.bg.shutdownNow()
            core.bg.awaitTermination(2, TimeUnit.SECONDS)
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            (updater.read("io") as ExecutorService).shutdownNow()
        }
    }
}
