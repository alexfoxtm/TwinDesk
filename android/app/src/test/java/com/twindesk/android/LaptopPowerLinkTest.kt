// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The laptop watch rides the pong only on the primary trusted route; the sample is handed on there.
package com.twindesk.android

import android.content.Context
import android.os.SystemClock
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.lang.reflect.Field
import java.util.ArrayDeque
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Delayed
import java.util.concurrent.ExecutorService
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class LaptopPowerLinkTest {
    private val context get() = RuntimeEnvironment.getApplication()

    private class SendSocket : WebSocket {
        val frames = CopyOnWriteArrayList<String>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String) = frames.add(text)
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    private class TestFuture : ScheduledFuture<Any> {
        override fun cancel(mayInterruptIfRunning: Boolean) = false
        override fun isCancelled() = false
        override fun isDone() = true
        override fun get(): Any? = null
        override fun get(timeout: Long, unit: TimeUnit): Any? = null
        override fun getDelay(unit: TimeUnit) = 0L
        override fun compareTo(other: Delayed) = 0
    }

    private class Hook : LaptopPowerHook {
        var watched = 0
        var observed = 0
        var last: Link.TrustedRoute? = null
        override fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject? {
            watched++
            last = route
            if (ping.opt("ts") !is Number) return null
            return JSONObject().put("v", 1).put("on", true).put("epoch", "epoch-1")
        }
        override fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long) {
            observed++
            last = route
        }
    }

    private inner class Harness(context: Context) {
        val socket = SendSocket()
        val other = SendSocket()
        val hook = Hook()
        private val tasks = ArrayDeque<Runnable>()
        private val queued = java.lang.reflect.Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute" -> { tasks.addLast(args[0] as Runnable); null }
                "schedule", "scheduleAtFixedRate", "scheduleWithFixedDelay", "submit" -> TestFuture()
                "shutdownNow" -> emptyList<Runnable>()
                "shutdown" -> null
                "isShutdown", "isTerminated" -> false
                "awaitTermination" -> true
                "toString" -> "link-queue"
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> proxy === args?.get(0)
                else -> error("unexpected executor call ${method.name}")
            }
        } as ScheduledExecutorService
        private val original: ExecutorService
        private val events = object : Link.Events {
            override fun onChange() {}
            override fun onWelcome(host: Host) {}
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        }
        val link = Link(Store(context), events, context = context)
        private val onText = Link::class.java.getDeclaredMethod(
            "onText", String::class.java, WebSocket::class.java, Long::class.javaPrimitiveType,
            Long::class.javaPrimitiveType, Any::class.java,
        ).apply { isAccessible = true }

        init {
            original = link.read("exec") as ExecutorService
            setFinal(link, "exec", queued)
            link.write("ws", socket)
            link.write("state", "connected")
            link.write("host", Host("mac", "Mac", "mac", "127.0.0.1", 5000, "pin", "token", 0))
            link.write("lastRx", System.currentTimeMillis())
            link.laptopPower = hook
        }

        fun deliver(socket: WebSocket, text: String) = onText.invoke(
            link, text, socket, SystemClock.elapsedRealtime(), System.currentTimeMillis(), link.widgetRouteRevision,
        )

        fun drain() {
            var guard = 0
            while (tasks.isNotEmpty()) {
                tasks.removeFirst().run()
                if (++guard > 40) error("link queue did not settle")
            }
        }

        fun ping(ts: Any, extra: JSONObject = JSONObject()) = JSONObject()
            .put("t", Proto.T.PING).put("ts", ts).put("laptopPowerV", 1)
            .put("laptopPower", extra).toString()

        fun pongs(socket: SendSocket = this.socket): List<JSONObject> =
            socket.frames.map { JSONObject(it) }.filter { it.optString("t") == Proto.T.PONG }

        fun close() {
            original.shutdownNow()
        }
    }

    private fun setFinal(target: Any, name: String, value: Any?) {
        val field: Field = target.javaClass.getDeclaredField(name)
        field.isAccessible = true
        try {
            field.set(target, value)
        } catch (_: IllegalAccessException) {
            val unsafeClass = Class.forName("sun.misc.Unsafe")
            val unsafe = unsafeClass.getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
            val offset = unsafeClass.getMethod("objectFieldOffset", Field::class.java).invoke(unsafe, field) as Long
            unsafeClass.getMethod("putObject", Any::class.java, java.lang.Long.TYPE, Any::class.java)
                .invoke(unsafe, target, offset, value)
        }
    }

    @Test
    fun aNumericHeartbeatPongCarriesTheWatchAndTheSampleIsHandedOn() {
        val h = Harness(context)
        try {
            val sample = JSONObject().put("v", 1).put("epoch", "epoch-1").put("seq", 1)
                .put("atMs", System.currentTimeMillis()).put("level", 20).put("source", "battery")
                .put("charging", false).put("discharging", true)
            h.deliver(h.socket, h.ping(42, sample))
            val pong = h.pongs().last()
            assertEquals(42, pong.opt("ts"))
            val watch = pong.getJSONObject("laptopWatch")
            assertEquals(1, watch.getInt("v"))
            assertTrue(watch.getBoolean("on"))
            assertEquals("epoch-1", watch.getString("epoch"))
            assertEquals(1, h.hook.watched)
            assertEquals(1, h.hook.observed)
            assertNotNull(h.hook.last)
        } finally { h.close() }
    }

    @Test
    fun aStringTokenPingKeepsItsPlainEcho() {
        val h = Harness(context)
        try {
            h.deliver(h.socket, h.ping("doctor-token"))
            val pong = h.pongs().last()
            assertEquals("doctor-token", pong.opt("ts"))
            assertFalse("a Doctor token is not a heartbeat", pong.has("laptopWatch"))
        } finally { h.close() }
    }

    @Test
    fun anotherSocketOrAPartingSessionGetsNoWatch() {
        val h = Harness(context)
        try {
            // The alternate (fallback) socket is not the primary route.
            h.deliver(h.other, h.ping(42))
            assertEquals(0, h.hook.watched)
            // Parting withdraws the route at once.
            h.link.invalidateReturn()
            h.deliver(h.socket, h.ping(42))
            assertEquals(0, h.hook.watched)
            assertTrue(h.pongs().none { it.has("laptopWatch") })
        } finally { h.close() }
    }
}
