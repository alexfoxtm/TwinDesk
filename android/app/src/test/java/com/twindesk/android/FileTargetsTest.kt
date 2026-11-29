// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Context
import android.net.Uri
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class FileTargetsTest {
    private class Socket : WebSocket {
        val frames = CopyOnWriteArrayList<String>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String) = frames.add(text)
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    private val offer = JSONObject("""{"targets":[{"id":"mac-b","name":"Desk Mac"}]}""")
    private val item = Files.Item(Uri.parse("content://share/file"), "picture.jpg", 4)
    private val host = Host("mac-a", "Connected Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)

    @Test fun chooserUsesTheCurrentMacFirstAndRoutesOffersOnlyAfterExplicitChoice() = withCore { core ->
        val socket = Socket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertTrue(core.files.onMessage("files.targets", offer, route))
        val targets = core.files.shareDestinations()
        assertEquals(listOf("Connected Mac", "Desk Mac"), targets.map { it.name })
        assertTrue(core.files.send(listOf(item), "send", destination = targets[1]))
        val sent = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.FILE_OFFER }
        assertEquals("mac-b", sent.getString("to"))
        assertTrue(core.files.waiting.isEmpty())

        core.files.onMessage(Proto.T.FILE_REFUSE, msg(Proto.T.FILE_REFUSE, "id" to sent.getString("id")), route)
        assertTrue(core.files.sending.isEmpty())
        assertTrue(core.files.recent.last().contains("Desk Mac"))
        assertTrue(core.files.waiting.isEmpty())

        val current = core.files.shareDestinations().first()
        assertTrue(core.files.send(listOf(item), "send", destination = current))
        val local = socket.frames.map(::JSONObject).last { it.optString("t") == Proto.T.FILE_OFFER }
        assertFalse(local.has("to"))
        connect(core, Socket())
        core.files.destinationRouteChanged()
        assertTrue(core.files.sending.isEmpty())
        assertTrue(core.files.waiting.isEmpty())
    }

    @Test fun invalidListsAndRetiredChoicesCannotSendOrEnterTheOfflineQueue() = withCore { core ->
        val socket = Socket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-b","name":"Desk"},{"id":"mac-b","name":"Other"}]}"""), route))
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-a","name":"Self"}]}"""), route))
        assertNull(parseFileTargets(JSONObject("""{"targets":[{"id":"mac-b","name":3}]}"""), route))
        val tooMany = org.json.JSONArray((0..16).map { JSONObject().put("id", "mac-$it").put("name", "Desk $it") })
        assertNull(parseFileTargets(JSONObject().put("targets", tooMany), route))

        core.files.onMessage("files.targets", offer, route)
        val choice = core.files.shareDestinations()[1]
        val replacement = Socket()
        connect(core, replacement)
        assertEquals(1, core.files.shareDestinations().size)
        assertFalse(core.files.send(listOf(item), "send", destination = choice))
        core.files.onMessage("files.targets", offer, route)
        assertEquals(1, core.files.shareDestinations().size)
        core.link.javaClass.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "idle")
        assertFalse(core.files.send(listOf(item), "send", destination = choice))
        assertTrue(core.files.waiting.isEmpty())
        val types = replacement.frames.map { JSONObject(it).optString("t") }
        assertTrue("Unexpected file traffic on the replacement route: $types",
            types.none { it.startsWith("file.") || it.startsWith("files.") })
    }

    private fun connect(core: Core, socket: Socket) {
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
    }

    private fun withCore(block: (Core) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val core = Core::class.java.getDeclaredConstructor(Context::class.java).apply { isAccessible = true }.newInstance(context)
        try { block(core) } finally {
            core.files.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
