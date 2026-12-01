// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Context
import android.os.Looper
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import java.util.concurrent.ExecutorService
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PhoneAppsDispatchTest {
    private class Socket : WebSocket {
        val replies = LinkedBlockingQueue<JSONObject>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String) = replies.offer(JSONObject(text))
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    @Test fun postedInventoryStaysOnTheAuthenticatedSocketAndEchoesItsRequestId() {
        val core = Core::class.java.getDeclaredConstructor(Context::class.java)
            .apply { isAccessible = true }.newInstance(RuntimeEnvironment.getApplication())
        try {
            val link = core.link
            val host = Host("mac", "Mac", "mac", "192.0.2.1", 4321, "fp", "token", 0)
            val old = Socket()
            val current = Socket()
            val setSocket = Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }
            Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(link, host)
            Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(link, "connected")
            setSocket.invoke(link, old)
            val staleId = "11111111-1111-4111-8111-111111111111"
            val liveId = "22222222-2222-4222-8222-222222222222"
            fun request(id: String) = msg(Proto.T.PHONE_APPS_LIST, "requestId" to id, "compact" to true)
            core.onMessage(request(staleId), link.currentTrustedRoute(), old)
            setSocket.invoke(link, current)
            core.onMessage(request(liveId), link.currentTrustedRoute(), current)
            shadowOf(Looper.getMainLooper()).idle()

            val reply = requireNotNull(current.replies.poll(5, TimeUnit.SECONDS))
            assertEquals(Proto.T.PHONE_APPS, reply.getString("t"))
            assertEquals(liveId, reply.getString("requestId"))
            assertNotNull(reply.optJSONArray("apps"))
            assertTrue(old.replies.isEmpty())
            assertTrue(current.replies.isEmpty())
            fun logs() = ShadowLog.getLogsForTag("PhoneApps").map { it.msg }
            assertTrue(logs().any { "reason=stale-route requestId=$staleId" in it })
            val bytes = reply.toString().toByteArray(Charsets.UTF_8).size
            val queued = "requestId=$liveId bytes=$bytes queued=true"
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
            while (System.nanoTime() < deadline && logs().none { queued in it }) Thread.sleep(5)
            assertTrue(logs().any { queued in it })
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            val exec = Link::class.java.getDeclaredField("exec").apply { isAccessible = true }
            (exec.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
