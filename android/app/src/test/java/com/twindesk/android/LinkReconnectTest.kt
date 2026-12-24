package com.twindesk.android

import android.content.Context
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Field
import java.lang.reflect.Proxy
import java.net.InetAddress
import java.net.ServerSocket
import java.util.ArrayDeque
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

// A dropped session's resume callback is issued on Core's queue and its dial on Link's queue.
// A manual Disconnect between either step must leave neither a dial nor a "connecting" state.
// A listening socket holds an opened dial in its TLS handshake, so a dial is visible as
// "connecting" instead of a fast refusal that looks idle.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class LinkReconnectTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private lateinit var lan: ServerSocket

    @Before fun clearState() {
        context.getSharedPreferences("twindesk", Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("phone-return", Context.MODE_PRIVATE).edit().clear().commit()
        MainActivity.shown = false
        lan = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
    }

    @After fun closeLan() = lan.close()

    private fun host() = Host("mac-resume", "Resume Mac", "mac", "127.0.0.1", lan.localPort, "pin", "token", 0)

    // The drop path schedules resume() on Core's executor; nothing runs until the test says so.
    private fun drop(core: Core, h: Host) {
        core.link.write("ws", null)
        core.link.write("state", "idle")
        core.onClosed(h, null)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test fun manualDisconnectRetiresTheScheduledResume() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.store.putHost(h)
            drop(core, h)
            assertTrue("a reconnect is scheduled", bg.tasks.isNotEmpty())

            core.disconnect()
            bg.runAll() // the callback fires afterwards
            drain(linkTasks)

            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun disconnectCancelsAResumeDialAlreadyQueued() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.store.putHost(h)
            drop(core, h)
            bg.runAll()
            assertTrue("the resume callback issued a dial", linkTasks.isNotEmpty())

            core.disconnect()
            val states = drainRecord(linkTasks, core)

            assertFalse("a dial opened after Disconnect: $states", states.contains("connecting"))
            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun disconnectCancelsAForegroundResumeDialFromBackground() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.reconnectBg = false
            core.store.putHost(h)
            drop(core, h)
            core.foreground()
            assertTrue("foreground queued its resume", bg.tasks.isNotEmpty())

            core.disconnect()
            bg.runAll()
            drain(linkTasks)

            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun backgroundAndForegroundAfterDisconnectDoNotDial() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.store.putHost(h)
            drop(core, h)
            core.disconnect()

            core.background()
            core.foreground()
            bg.runAll()
            drain(linkTasks)

            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // The old socket's close callback can be queued on Link's thread before Disconnect's own body.
    // It arrives after Stop cleared the resume, and must not arm a new dial: resume() would capture
    // the already-bumped generation and pass the fence.
    @Test fun aLateCloseAfterDisconnectDoesNotScheduleAResume() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.store.putHost(h)
            core.disconnect()
            drop(core, h) // the close callback from the session Stop ended

            assertNull("a late close re-armed the resume host", core.read("resumeHost"))
            assertNull("a late close re-armed the parked resume", core.read("resumeLater"))
            assertEquals("a late close re-armed the resume window", 0L, core.read("resumeUntil"))
            bg.runAll()
            drain(linkTasks)

            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // In the background the late close parks itself in resumeLater; opening the app then dials it.
    @Test fun foregroundAfterDisconnectDoesNotDialALateBackgroundClose() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.reconnectBg = false
            core.store.putHost(h)
            core.disconnect()
            drop(core, h) // the close callback from the session Stop ended
            core.foreground()

            bg.runAll()
            drain(linkTasks)

            assertEquals("idle", core.link.state)
            assertNull(core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // An older Mac's welcome carries no macId. A fenced resume dial to the saved pairing is already
    // bound by the pair and the pinned certificate, so the missing field must not read as a mismatch.
    @Test fun aLegacyMacIdPairingResumesWhenTheWelcomeOmitsTheId() {
        val store = Store(context)
        val link = Link(store, object : Link.Events {
            override fun onChange() {}
            override fun onWelcome(host: Host) {}
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        })
        val exec = link.read("exec") as ScheduledExecutorService
        var cancelled = false
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            when (method.name) {
                "hashCode" -> 1
                "cancel" -> { cancelled = true; null }
                else -> error(method.name)
            }
        } as WebSocket
        try {
            val legacy = Host("6f9619ff-8b86-d011-b42d-00c04fc964ff", "Old Mac", "mac",
                "127.0.0.1", lan.localPort, "pin", "token", 0)
            store.putHost(legacy)
            link.write("state", "connecting")
            link.write("mode", "session")
            link.write("helloSent", true)
            link.write("host", legacy)
            link.write("ws", socket)
            val admit: () -> Boolean = { true }
            link.write("dialAdmit", admit)
            val welcome = Link::class.java.getDeclaredMethod("onWelcome", JSONObject::class.java).apply { isAccessible = true }

            welcome.invoke(link, msg(Proto.T.WELCOME, "os" to "mac")) // the old Mac: no macId

            assertFalse("the legacy Mac's welcome was refused", cancelled)
            assertTrue("the legacy pairing did not become a session", link.connected)
        } finally {
            exec.shutdownNow()
        }
    }

    // The welcome can be queued behind other link work; Forget can run meanwhile. The commit asks
    // the store again, so the refused welcome never becomes a session.
    @Test fun aWelcomeAfterForgetIsRefused() {
        val store = Store(context)
        var welcomed = false
        val link = Link(store, object : Link.Events {
            override fun onChange() {}
            override fun onWelcome(host: Host) { welcomed = true }
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        })
        val exec = link.read("exec") as ScheduledExecutorService
        var cancelled = false
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            when (method.name) {
                "hashCode" -> 1
                "cancel" -> { cancelled = true; null }
                else -> error(method.name)
            }
        } as WebSocket
        try {
            val h = Host("mac-forgotten", "Mac", "mac", "127.0.0.1", lan.localPort, "pin", "token", 0)
            store.putHost(h)
            link.write("state", "connecting")
            link.write("mode", "session")
            link.write("helloSent", true)
            link.write("host", h)
            link.write("ws", socket)
            val welcome = Link::class.java.getDeclaredMethod("onWelcome", JSONObject::class.java).apply { isAccessible = true }

            store.forgetHost(h.id)
            welcome.invoke(link, msg(Proto.T.WELCOME, "os" to "mac", "macId" to h.id))

            assertTrue("the forgotten pairing's welcome was not refused", cancelled)
            assertFalse("the forgotten pairing became a session", link.connected)
            assertFalse("the features were told about a forgotten welcome", welcomed)
        } finally {
            exec.shutdownNow()
        }
    }

    // The resume welcome publishes the session inside the same lock as its saved-pair check, so a
    // Forget cannot land between them. The old socket's cancel blocks here: with the publish after
    // it, the test would read the old socket while holding the lock.
    @Test fun aResumePublishesTheSessionBeforeItCanBeForgotten() {
        val core = core()
        val h = Host("mac-promote", "Mac", "mac", "127.0.0.1", lan.localPort, "pin", "token", 0)
        core.store.putHost(h)
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val oldWs = object : WebSocket {
            override fun request() = okhttp3.Request.Builder().url("wss://127.0.0.1").build()
            override fun queueSize() = 0L
            override fun send(text: String) = true
            override fun send(bytes: okio.ByteString) = false
            override fun close(code: Int, reason: String?) = true
            override fun cancel() { entered.countDown(); release.await() }
        }
        val newWs = object : WebSocket {
            override fun request() = okhttp3.Request.Builder().url("wss://127.0.0.1").build()
            override fun queueSize() = 0L
            override fun send(text: String) = true
            override fun send(bytes: okio.ByteString) = false
            override fun close(code: Int, reason: String?) = true
            override fun cancel() {}
        }
        core.link.write("host", h)
        core.link.write("ws", oldWs)
        core.link.write("alt", oldWs)
        core.link.write("ble", false)
        core.link.write("state", "connected")
        val promote = Link::class.java.getDeclaredMethod("promote", WebSocket::class.java, JSONObject::class.java)
            .apply { isAccessible = true }
        val dial = Thread { promote.invoke(core.link, newWs, msg(Proto.T.WELCOME, "resumed" to true)) }
        try {
            dial.start()
            assertTrue("the old socket was not cancelled", entered.await(5, TimeUnit.SECONDS))

            val published = synchronized(core.store) { core.link.read("ws") }

            assertTrue("the session was published after the lock was released", published === newWs)
        } finally {
            release.countDown()
            dial.join(5_000)
            (core.link.read("exec") as ScheduledExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // The welcome's identity checks narrow trust before the socket is published. The old socket's
    // cancel blocks, so the test reads the published socket and the trust together under the lock.
    @Test fun aResumeNarrowsTrustBeforePublishingTheSocket() {
        val core = core()
        val h = Host("mac-trust", "Mac", "mac", "127.0.0.1", lan.localPort, "pin", "token", 0)
        core.store.putHost(h)
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        fun socket(block: Boolean) = object : WebSocket {
            override fun request() = okhttp3.Request.Builder().url("wss://127.0.0.1").build()
            override fun queueSize() = 0L
            override fun send(text: String) = true
            override fun send(bytes: okio.ByteString) = false
            override fun close(code: Int, reason: String?) = true
            override fun cancel() { if (block) { entered.countDown(); release.await() } }
        }
        val oldWs = socket(block = true)
        val newWs = socket(block = false)
        core.link.write("host", h)
        core.link.write("ws", oldWs)
        core.link.write("alt", oldWs)
        core.link.write("ble", false)
        core.link.write("state", "connected")
        core.link.write("macWelcomed", true)
        core.link.write("diagnosticPair", h)
        val promote = Link::class.java.getDeclaredMethod("promote", WebSocket::class.java, JSONObject::class.java)
            .apply { isAccessible = true }
        val dial = Thread { promote.invoke(core.link, newWs, msg(Proto.T.WELCOME, "resumed" to true, "macId" to "another", "os" to "mac")) }
        try {
            dial.start()
            assertTrue("the old socket was not cancelled", entered.await(5, TimeUnit.SECONDS))

            synchronized(core.store) {
                assertTrue("the session was published after the lock was released", core.link.read("ws") === newWs)
                assertEquals("the new socket was visible with the old Mac trust", false, core.link.read("macWelcomed"))
                assertEquals("the new socket was visible with the old diagnostic pair", null, core.link.read("diagnosticPair"))
            }
        } finally {
            release.countDown()
            dial.join(5_000)
            (core.link.read("exec") as ScheduledExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun normalDropStillResumes() {
        val core = core()
        val h = host()
        val bg = CaptureExec()
        val (exec, linkTasks) = queueExec()
        val original = swapExec(core.link, exec)
        setFinal(core, "bg", bg.exec)
        try {
            core.store.putHost(h)
            drop(core, h)
            bg.runAll()
            drain(linkTasks)

            assertEquals("connecting", core.link.state)
            assertEquals("127.0.0.1" to lan.localPort, core.link.endpoint())
        } finally {
            release(core)
            original.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun release(core: Core) {
        val socket = core.link.read("ws") as WebSocket?
        runCatching { socket?.cancel() }
        if (socket == null) return
        val call = socket.javaClass.declaredFields.firstOrNull { it.name == "call" }
            ?.apply { isAccessible = true }?.get(socket) ?: return
        val client = call.javaClass.declaredFields.firstOrNull { it.name == "client" }
            ?.apply { isAccessible = true }?.get(call) as? OkHttpClient ?: return
        runCatching { client.dispatcher.executorService.shutdownNow() }
        runCatching { client.connectionPool.evictAll() }
    }

    // Runs nothing by itself: every submitted task is held for the test to run in order.
    private class CaptureExec {
        val tasks = ArrayDeque<Runnable>()
        val exec: ScheduledExecutorService = Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute", "schedule", "scheduleAtFixedRate", "scheduleWithFixedDelay" -> {
                    tasks.addLast(args[0] as Runnable)
                    if (method.name == "execute") null else TestFuture()
                }
                "submit" -> { tasks.addLast(args[0] as Runnable); TestFuture(completed = true) }
                "shutdownNow" -> { tasks.clear(); emptyList<Runnable>() }
                "shutdown" -> null
                "isShutdown", "isTerminated" -> false
                "awaitTermination" -> true
                "toString" -> "bg-capture"
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> proxy === args?.get(0)
                else -> error("unexpected executor call ${method.name}")
            }
        } as ScheduledExecutorService

        fun runAll() {
            var guard = 0
            while (tasks.isNotEmpty()) {
                tasks.removeFirst().run()
                if (++guard > 40) error("core queue did not settle")
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    // A peer that takes the TCP connection and never answers TLS: the dial ends within its bound,
    // and the next connect dials again instead of returning early on "connecting".
    @Test fun aStalledConnectEndsWithinItsBoundAndCanBeDialledAgain() = withTimedLink { link, exec ->
        val h = host()
        link.connect(h)
        exec.settle()
        assertEquals("connecting", link.state)
        val first = link.endpoint()
        assertEquals("no deadline for an ordinary connect", listOf(13_000L), exec.timers.map { it.first })

        stalled()
        exec.timers.single().second.run()
        exec.until("the stalled dial to end") { link.state == "idle" }
        assertNull(link.endpoint())
        assertEquals("No answer", link.message)

        link.connect(h)
        exec.settle()
        assertEquals("connecting", link.state)
        assertEquals(first, link.endpoint())
        assertEquals("the second dial has its own deadline", 2, exec.timers.size)
    }

    @Test fun aStalledBluetoothConnectGetsTheSlowerBound() = withTimedLink { link, exec ->
        link.connect(host(), blePort = lan.localPort)
        exec.settle()
        assertEquals("connecting", link.state)
        assertEquals(listOf(25_000L), exec.timers.map { it.first })
    }

    @Test fun aStalledPairingFailsWithinItsBoundAndCanBeStartedAgain() = withTimedLink { link, exec ->
        link.startPairing("127.0.0.1", lan.localPort, "Mac")
        exec.settle()
        assertEquals("connecting", link.pair?.phase)
        assertEquals("no deadline for a pairing dial", listOf(13_000L), exec.timers.map { it.first })

        stalled()
        exec.timers.single().second.run()
        exec.until("the stalled pairing to fail") { link.pair?.phase == "failed" }
        assertEquals("Couldn’t connect to 127.0.0.1 (No answer).", link.pair?.error)

        link.startPairing("127.0.0.1", lan.localPort, "Mac")
        exec.settle()
        assertEquals("connecting", link.pair?.phase)
        assertEquals(2, exec.timers.size)
    }

    // The person is comparing codes: the computer answered, and it times the pairing out from there.
    @Test fun thePairingDeadlineLeavesAPairingThatWasAnsweredAlone() = withTimedLink { link, exec ->
        link.startPairing("127.0.0.1", lan.localPort, "Mac")
        exec.settle()
        val dial = link.read("ws") as WebSocket
        var cancels = 0
        link.write("ws", object : WebSocket by RecordingSocket() { override fun cancel() { cancels++ } })
        link.write("pair", link.pair!!.copy(phase = "code", code = "123456"))

        exec.timers.single().second.run()
        exec.settle()

        assertEquals("the deadline ended an answered pairing", 0, cancels)
        assertEquals("code", link.pair?.phase)
        assertEquals("123456", link.pair?.code)
        dial.cancel()
    }

    // The unbound retry (a dial bound to the Wi-Fi that failed) has no deadline of its own, so a
    // dial its deadline ended must not come back through it.
    @Test fun aDialItsDeadlineEndedIsNotRetriedUnbound() = withTimedLink { link, exec ->
        link.connect(host())
        exec.settle()
        link.write("ws", RecordingSocket())
        val bound = link.read("ws") as WebSocket
        var retries = 0
        val listener = Class.forName(Link::class.java.name + "\$Listener").declaredConstructors
            .first { it.parameterCount == 2 }.apply { isAccessible = true }
            .newInstance(link, { retries++; RecordingSocket() }) as okhttp3.WebSocketListener

        assertEquals("no deadline for an ordinary connect", 1, exec.timers.size)
        exec.timers.single().second.run()
        listener.onFailure(bound, java.io.IOException("Canceled"), null)
        exec.settle()

        assertEquals("the expired dial went out again", 0, retries)
        assertEquals("idle", link.state)
    }

    // The dial has its TCP connection and waits for TLS, as it does when a real deadline passes. The
    // first byte of its TLS hello says so: accept() alone returns while OkHttp is still between its TCP
    // and TLS steps, where a cancel finds nothing to close and the handshake then waits for ever.
    private fun stalled() {
        lan.soTimeout = 5_000
        val hello = lan.accept().apply { soTimeout = 5_000 }.getInputStream().read()
        assertTrue("the dial closed before TLS", hello >= 0)
    }

    private fun withTimedLink(block: (Link, TimedExec) -> Unit) {
        val store = Store(context)
        store.putHost(host())
        val link = Link(store, object : Link.Events {
            override fun onChange() {}
            override fun onWelcome(host: Host) {}
            override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: WebSocket) {}
            override fun onClosed(host: Host, code: String?) {}
        })
        val exec = TimedExec()
        val original = swapExec(link, exec.exec)
        try {
            block(link, exec)
        } finally {
            (link.read("ws") as WebSocket?)?.cancel()
            original.shutdownNow()
        }
    }

    // Link's thread run by the test: OkHttp's callbacks arrive from their own threads, and each
    // timer is kept with its delay so its bound can be read and fired without waiting for it.
    private class TimedExec {
        val tasks = java.util.concurrent.LinkedBlockingQueue<Runnable>()
        val timers = java.util.concurrent.CopyOnWriteArrayList<Pair<Long, Runnable>>()
        val exec = Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute" -> { tasks.add(args[0] as Runnable); null }
                "schedule" -> {
                    timers.add((args[2] as TimeUnit).toMillis(args[1] as Long) to args[0] as Runnable)
                    TestFuture()
                }
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> proxy === args?.get(0)
                else -> error("unexpected executor call ${method.name}")
            }
        } as ScheduledExecutorService

        fun settle() { while (true) (tasks.poll() ?: return).run() }

        fun until(what: String, check: () -> Boolean) {
            val end = System.nanoTime() + 5_000_000_000
            while (!check()) {
                assertTrue("Timed out waiting for $what", System.nanoTime() < end)
                tasks.poll(20, TimeUnit.MILLISECONDS)?.run()
            }
        }
    }

    private fun queueExec(): Pair<ScheduledExecutorService, ArrayDeque<Runnable>> {
        val tasks = ArrayDeque<Runnable>()
        val exec = Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute" -> { tasks.addLast(args[0] as Runnable); null }
                "schedule", "scheduleAtFixedRate", "scheduleWithFixedDelay" -> TestFuture()
                "submit" -> TestFuture(completed = true)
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
        return exec to tasks
    }

    private fun swapExec(link: Link, exec: ScheduledExecutorService) =
        (link.read("exec") as ScheduledExecutorService).also { setFinal(link, "exec", exec) }

    private fun setFinal(target: Any, name: String, value: Any?) {
        val field = target.javaClass.getDeclaredField(name)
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

    private fun drain(tasks: ArrayDeque<Runnable>) {
        var guard = 0
        while (tasks.isNotEmpty()) {
            tasks.removeFirst().run()
            if (++guard > 40) error("link queue did not settle")
        }
        shadowOf(Looper.getMainLooper()).idle()
    }

    // Runs every queued step and notes the link state after each, so a dial that opens and is
    // closed again in the same drain is still visible.
    private fun drainRecord(tasks: ArrayDeque<Runnable>, core: Core): List<String> {
        val states = mutableListOf<String>()
        var guard = 0
        while (tasks.isNotEmpty()) {
            tasks.removeFirst().run()
            states += core.link.state
            if (++guard > 40) error("link queue did not settle")
        }
        shadowOf(Looper.getMainLooper()).idle()
        return states
    }

    private class TestFuture(private val completed: Boolean = false) : ScheduledFuture<Any> {
        private var cancelled = false
        override fun cancel(mayInterruptIfRunning: Boolean): Boolean {
            if (isDone) return false
            cancelled = true
            return true
        }
        override fun isCancelled() = cancelled
        override fun isDone() = completed || cancelled
        override fun get(): Any? = null
        override fun get(timeout: Long, unit: TimeUnit): Any? = null
        override fun getDelay(unit: TimeUnit) = 0L
        override fun compareTo(other: java.util.concurrent.Delayed) = 0
    }
}
