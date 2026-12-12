// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Doctor's Check against a real Link: its echo is timed at ingress, its wait is bounded
// without the link queue, a retired route owns nothing, and its progress sends no heartbeat.
package com.twindesk.android

import android.content.Context
import android.content.Intent
import android.os.Looper
import android.os.SystemClock
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.lang.reflect.Field
import java.time.Duration
import java.util.ArrayDeque
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Delayed
import java.util.concurrent.ExecutorService
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.jvm.functions.Function0

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ConnectionDoctorLinkTest {
    private val context get() = RuntimeEnvironment.getApplication()

    // A sending socket: `acceptSend` false is OkHttp refusing the write.
    private class CheckSocket(private val acceptSend: Boolean = true) : WebSocket {
        val frames = CopyOnWriteArrayList<String>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String): Boolean {
            if (acceptSend) frames.add(text)
            return acceptSend
        }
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

    // The Link's serial executor held: nothing queued on it runs until drain().
    private inner class Harness(context: Context, acceptSend: Boolean = true) {
        val socket = CheckSocket(acceptSend)
        val other = CheckSocket()
        private val tasks = ArrayDeque<Runnable>()
        private val queued = java.lang.reflect.Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute" -> { tasks.addLast(args[0] as Runnable); null }
                "schedule", "scheduleAtFixedRate", "scheduleWithFixedDelay" -> TestFuture()
                "submit" -> TestFuture()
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
            var onLinkChange: () -> Unit = {}
            override fun onChange() { onLinkChange() } // what Core answers a route change with
            override fun onWelcome(host: Host) {}
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        }
        val link = Link(Store(context), events, context = context)
        private val setWs = Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }
        val listener: WebSocketListener = Link::class.java.declaredClasses.single { it.simpleName == "Listener" }
            .getDeclaredConstructor(Link::class.java, Function0::class.java)
            .apply { isAccessible = true }.newInstance(link, null) as WebSocketListener

        init {
            original = link.read("exec") as ExecutorService
            setFinal(link, "exec", queued)
            events.onLinkChange = { link.nudge() }
            link.write("ws", socket)
            link.write("state", "connected")
            link.write("host", Host("mac", "Mac", "mac", "127.0.0.1", 5000, "pin", "token", 0))
            link.write("lastRx", System.currentTimeMillis())
        }

        fun setWs(w: WebSocket) = setWs.invoke(link, w)

        fun drain() {
            var guard = 0
            while (tasks.isNotEmpty()) {
                tasks.removeFirst().run()
                if (++guard > 40) error("link queue did not settle")
            }
        }

        fun idleMain(ms: Long) {
            ShadowSystemClock.advanceBy(Duration.ofMillis(ms))
            shadowOf(Looper.getMainLooper()).idle()
        }

        fun checkToken(): String = JSONObject(socket.frames.last()).getString("ts")
        fun pings() = socket.frames.map { JSONObject(it) }.filter { it.optString("t") == Proto.T.PING }
        fun numericPings() = pings().count { it.opt("ts") is Number }
        fun pong(token: String) = JSONObject().put("t", Proto.T.PONG).put("ts", token).toString()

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
    fun aTimelyEchoIsMeasuredAtArrivalNotWhenTheHeldQueueRunsIt() {
        val h = Harness(context)
        try {
            val route = h.link.currentTrustedRoute()
            assertNotNull(route)
            assertTrue(h.link.checkRoundTrip(route))
            val token = h.checkToken()
            // The echo arrives 40 ms after the tap while the Link queue is held.
            ShadowSystemClock.advanceBy(Duration.ofMillis(40))
            h.listener.onMessage(h.socket, h.pong(token))
            assertEquals("the arrival is the measurement, not the queue", 40L, h.link.roundTripCheck.ms)
            // The queue runs the same frame 2 s after the tap: it must not replace the arrival.
            ShadowSystemClock.advanceBy(Duration.ofMillis(1_960))
            h.drain()
            assertEquals(40L, h.link.roundTripCheck.ms)
            assertEquals(RoundTripCheck.Phase.MEASURED, h.link.roundTripCheck.phase)
        } finally { h.close() }
    }

    @Test
    fun theWaitEndsAtFiveSecondsWhileTheLinkQueueIsHeld() {
        val h = Harness(context)
        try {
            assertTrue(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            h.idleMain(4_999)
            assertEquals(RoundTripCheck.Phase.WAITING, h.link.roundTripCheck.phase)
            h.idleMain(1)
            assertEquals("exactly 5 s is the deadline, as on the computers",
                RoundTripCheck.Phase.FAILED, h.link.roundTripCheck.phase)
            assertNull(h.link.roundTripCheck.ms)
        } finally { h.close() }
    }

    @Test
    fun stopRetiresAWaitingCheckAndItsEchoPublishesNothing() {
        val h = Harness(context)
        try {
            assertTrue(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            val token = h.checkToken()
            h.link.invalidateReturn() // what Core.disconnect does synchronously
            assertEquals("a revoked route owns no Check", RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            h.listener.onMessage(h.socket, h.pong(token))
            h.drain()
            assertEquals(RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            assertNull("the revoked Check's echo changes nothing", h.link.roundTripCheck.ms)
        } finally { h.close() }
    }

    @Test
    fun aTapShownBeforeARoundTripToAnotherSocketAndBackIsStale() {
        val h = Harness(context)
        try {
            val before = h.link.currentTrustedRoute()
            assertNotNull(before)
            h.setWs(h.other) // promoted to another socket
            h.setWs(h.socket) // then fell back to the same one
            h.socket.frames.clear()
            assertFalse("the old tenure's tap is stale", h.link.checkRoundTrip(before))
            assertEquals(RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            assertTrue("no ping went out", h.pings().isEmpty())
            assertTrue("the current tenure still checks", h.link.checkRoundTrip(h.link.currentTrustedRoute()))
        } finally { h.close() }
    }

    @Test
    fun aFailedSendIsAFailureNotThePassiveReading() {
        val h = Harness(context, acceptSend = false)
        try {
            assertFalse(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            assertEquals(RoundTripCheck.Phase.FAILED, h.link.roundTripCheck.phase)
        } finally { h.close() }
    }

    @Test
    fun checkProgressSendsNoExtraHeartbeatPing() {
        val h = Harness(context)
        try {
            assertTrue(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            val token = h.checkToken()
            h.drain()
            assertEquals("only the Check's own opaque ping after start", 0, h.numericPings())
            h.listener.onMessage(h.socket, h.pong(token))
            h.drain()
            assertEquals("and none after its echo", 0, h.numericPings())
            assertEquals(RoundTripCheck.Phase.MEASURED, h.link.roundTripCheck.phase)
        } finally { h.close() }
    }

    @Test
    fun aReplacementRetiresTheWaitingCheckItDisplaced() {
        val h = Harness(context)
        try {
            assertTrue(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            assertEquals(RoundTripCheck.Phase.WAITING, h.link.roundTripCheck.phase)
            // The Link thread publishes another socket while the tap's send and result are still
            // in between: the displaced owner must not leave its failure on the new session.
            h.setWs(h.other)
            assertEquals("a replaced socket owns no Check", RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            assertFalse("a displaced owner publishes no send failure", h.link.roundTripCheck.sendFailed())
            assertEquals(RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            val started = SystemClock.elapsedRealtime()
            assertTrue("the new tenure still checks", h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            // The deadline and an echo can cross: an arrival before it is still the measurement,
            // correlated after the timer (the parent had no expiry instant to compare with).
            val token = JSONObject(h.other.frames.last()).getString("ts")
            h.idleMain(ROUND_TRIP_CHECK_MS)
            assertEquals(RoundTripCheck.Phase.FAILED, h.link.roundTripCheck.phase)
            assertTrue("an arrival before the deadline survives the timer",
                h.link.roundTripCheck.pong(token, h.other, started + ROUND_TRIP_CHECK_MS - 1))
            assertEquals(RoundTripCheck.Phase.MEASURED, h.link.roundTripCheck.phase)
            assertEquals(ROUND_TRIP_CHECK_MS - 1, h.link.roundTripCheck.ms)
        } finally { h.close() }
    }

    @Test
    fun aTerminalCallbackRetiresItsOwnerBeforeTheDeadline() {
        val h = Harness(context)
        try {
            val route = h.link.currentTrustedRoute()
            assertNotNull(route)
            assertTrue(h.link.checkRoundTrip(route))
            h.idleMain(4_900)
            // The computer closed the primary; its teardown is queued behind the held Link.
            h.listener.onFailure(h.socket, java.io.IOException("closed"), null)
            h.idleMain(100) // the 5 s deadline runs on the main looper meanwhile
            assertEquals("a gone socket is not a timeout", RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            assertEquals(RoundTripCheck.Failure.NONE, h.link.roundTripCheck.failure)
            // No readmission on the closing owner while its teardown is still queued.
            assertFalse("a closing owner takes no new Check", h.link.checkRoundTrip(route))
            assertEquals(RoundTripCheck.Phase.IDLE, h.link.roundTripCheck.phase)
            // An unrelated socket's failure is not this owner's.
            h.setWs(h.other)
            assertTrue(h.link.checkRoundTrip(h.link.currentTrustedRoute()))
            h.listener.onFailure(h.socket, java.io.IOException("other"), null)
            assertEquals(RoundTripCheck.Phase.WAITING, h.link.roundTripCheck.phase)
        } finally { h.close() }
    }

    @Test
    fun pausingTheAppDropsAWaitingCheck() {
        val app = context
        val core = core(app)
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        Core::class.java.getDeclaredField("started").apply { isAccessible = true }.set(core, true)
        instance.set(null, core)
        val activity = Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java))
        try {
            activity.create().start().resume()
            val link = core.link
            val exec = link.read("exec") as ExecutorService
            exec.submit {}.get(4, TimeUnit.SECONDS)
            Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }
                .invoke(link, CheckSocket())
            link.write("state", "connected")
            link.write("host", Host("mac", "Mac", "mac", "127.0.0.1", 5000, "pin", "token", 0))
            link.write("lastRx", System.currentTimeMillis())
            assertTrue(link.checkRoundTrip(link.currentTrustedRoute()))
            assertEquals(RoundTripCheck.Phase.WAITING, link.roundTripCheck.phase)
            activity.pause()
            assertEquals("a Check waiting when the app leaves is dropped",
                RoundTripCheck.Phase.IDLE, link.roundTripCheck.phase)
        } finally {
            runCatching { activity.pause().stop().destroy() }
            runCatching { core.link.disconnect() }
            runCatching { (core.link.read("exec") as ExecutorService).submit {}.get(4, TimeUnit.SECONDS) }
            runCatching { (core.link.read("exec") as ExecutorService).shutdownNow() }
            core.timers.shutdownNow()
            core.bg.shutdownNow()
            instance.set(null, null)
        }
    }
}
