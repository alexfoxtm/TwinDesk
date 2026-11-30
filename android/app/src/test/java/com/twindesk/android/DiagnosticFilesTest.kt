package com.twindesk.android

import android.content.Context
import okhttp3.Request
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DiagnosticFilesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun rotatesFixedEventsAndServesBoundedRanges() {
        val files = DiagnosticFiles(folder.newFolder())
        repeat(8_000) { files.append(it.toLong(), DebugLog.Event.COMPUTER_CONNECTED) }

        val listed = files.list()
        assertEquals(listOf("TwinDesk.log", "TwinDesk.log.1", "TwinDesk.log.2"), listed.map { it.first })
        val (name, expectedSize) = listed.first()
        val expected = "7999 COMPUTER_CONNECTED\n"
        val (size, tail) = files.read(name, expectedSize.toInt() - expected.length, DiagnosticFiles.MAX_BYTES)
        assertEquals(expectedSize, size)
        assertEquals(expected, tail.toString(Charsets.UTF_8))
        assertThrows(IllegalArgumentException::class.java) { files.read("../TwinDesk.log", 0, 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", 0, DiagnosticFiles.MAX_BYTES + 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", -1, 1) }

        val ctx = RuntimeEnvironment.getApplication()
        val core = Core::class.java.getDeclaredConstructor(Context::class.java)
            .apply { isAccessible = true }.newInstance(ctx)
        try {
            val host = Host("fixture-computer", "Fixture", "mac", "127.0.0.1", 47800, "fixture-pin", "fixture-token", 0)
            val replies = LinkedBlockingQueue<JSONObject>()
            val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { self, method, args ->
                when (method.name) {
                    "hashCode" -> System.identityHashCode(self)
                    "equals" -> self === args[0]
                    "request" -> Request.Builder().url("wss://127.0.0.1:47800").build()
                    "send" -> {
                        val message = JSONObject(args[0] as String)
                        if (message.optString("t") == Proto.T.PHONE_DBG_RES) replies.add(message)
                        true
                    }
                    else -> error(method.name)
                }
            } as WebSocket
            core.store.putHost(host)
            for ((field, value) in mapOf("host" to host, "ws" to socket, "state" to "connected", "wired" to true)) {
                Link::class.java.getDeclaredField(field).apply { isAccessible = true }.set(core.link, value)
            }
            val route = core.link.currentTrustedRoute()
            val request = msg(Proto.T.PHONE_DBG, "req" to "fixture-list", "op" to "files")
            assertTrue(core.debugLog.enabled)
            core.onMessage(request, route, socket)
            val reply = checkNotNull(replies.poll(5, TimeUnit.SECONDS))
            assertEquals("fixture-list", reply.getString("req"))
            assertFalse(reply.has("error"))

            core.debugLog.setEnabled(false)
            assertFalse(core.store.flag("diagnosticLog", true))
            core.onMessage(request, route, socket)
            assertNull(replies.poll(200, TimeUnit.MILLISECONDS))
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
