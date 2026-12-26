package com.twindesk.android

import androidx.compose.runtime.MutableState
import androidx.compose.ui.unit.IntRect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.robolectric.shadows.ShadowSettings
import org.robolectric.shadows.ShadowSystemClock
import android.app.AlarmManager
import android.content.Context
import android.net.RouteInfo
import android.net.IpPrefix
import java.net.InetAddress
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import org.robolectric.shadows.ShadowLog
import android.net.ConnectivityManager
import android.net.LinkAddress
import android.net.LinkProperties
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.View
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities
import java.time.Duration
import java.lang.reflect.Proxy
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class IdleWiringTest {
    private val context get() = RuntimeEnvironment.getApplication()

    private fun viewerSocket(core: Core, host: Host, policies: MutableList<Boolean>, messages: MutableList<JSONObject>? = null): WebSocket {
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { self, method, args ->
            when (method.name) {
                "hashCode" -> System.identityHashCode(self)
                "equals" -> self === args[0]
                "send" -> {
                    val message = JSONObject(args[0] as String)
                    messages?.add(message)
                    if (message.optString("t") == "screen.policy") policies += message.optBoolean("accept")
                    true
                }
                else -> error(method.name)
            }
        } as WebSocket
        core.link.write("host", host)
        core.link.write("ws", socket)
        core.link.write("state", "connected")
        return socket
    }

    private fun sharing(core: Core, source: WebSocket) {
        core.onMessage(msg("screen.state", "on" to true), core.link.currentTrustedRoute(), source)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun dropViewerSocket(core: Core, host: Host, code: String? = null) {
        core.link.write("ws", null)
        core.link.write("state", "idle")
        core.onClosed(host, code)
        core.write("resumeUntil", 0L) // keeps the fixture's Core from dialing an actual network
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test fun normalViewerAndNegotiatingReconnectDoNotBouncePolicy() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val main = shadowOf(Looper.getMainLooper())
        val first = mutableListOf<Boolean>()
        val viewer = WebHost(context, "viewer.html", core)
        try {
            val socket = viewerSocket(core, owner, first)
            sharing(core, socket)
            core.screen.attach(viewer, 640, 480)
            main.idleFor(Duration.ofSeconds(10))
            assertEquals(listOf(true), first)

            for ((w, h) in listOf(640 to 220, 320 to 480, 640 to 480)) {
                core.screen.measureViewerSize(viewer, w, h, paneChange = true)
                core.screen.publishViewerSize(viewer)
            }
            main.idle()
            assertEquals(listOf(true), first) // the fold does not replace the active capture target
            assertTrue(core.screen.viewing && core.screen.sharing)

            dropViewerSocket(core, owner)
            val reconnect = mutableListOf<Boolean>()
            val next = viewerSocket(core, owner.copy(), reconnect)
            core.screen.onWelcome(owner)
            sharing(core, next)
            main.idleFor(Duration.ofSeconds(4))
            core.screen.onOffer(msg("rtc.offer", "session" to 2), core.link.currentTrustedRoute())
            main.idleFor(Duration.ofSeconds(6))
            assertEquals(listOf(true), reconnect)
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun viewerPublishesLatestSizeForExtendAndStopWhileKeepingActiveFoldCapture() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val viewer = WebHost(context, "viewer.html", core)
        val sent = mutableListOf<JSONObject>()
        val main = shadowOf(Looper.getMainLooper())
        fun policy(width: Int, height: Int) = Triple("screen.policy", width, height)
        fun take() = sent.filter { it.optString("t") in listOf("screen.policy", "screen.ctl") }
            .map { Triple(it.optString("t"), it.optInt("width"), it.optInt("height")) }.also { sent.clear() }
        try {
            val socket = viewerSocket(core, owner, mutableListOf(), sent)
            fun state(on: Boolean, mode: String = "extend") {
                core.onMessage(msg("screen.state", "on" to on, "mode" to mode), core.link.currentTrustedRoute(), socket)
                main.idle()
            }
            state(true, "mirror")
            core.screen.attach(viewer, 800, 600)
            take()

            // The Extend action runs before the publish callback for the new measurement.
            core.screen.measureViewerSize(viewer, 800, 290, paneChange = true)
            core.screen.pick("extend")
            assertEquals(listOf(policy(800, 290), Triple("screen.ctl", 0, 0)), take())
            state(true)
            core.screen.publishViewerSize(viewer)
            assertTrue(take().isEmpty())

            // Return to flat keeps the target. A subsequent ordinary flat resize is live.
            core.screen.measureViewerSize(viewer, 800, 600, paneChange = true)
            core.screen.publishViewerSize(viewer)
            assertTrue(take().isEmpty())
            core.screen.measureViewerSize(viewer, 600, 800, paneChange = false)
            core.screen.publishViewerSize(viewer)
            assertEquals(listOf(policy(600, 800)), take())

            // A remote Stop flushes even with no viewer picker action or elapsed debounce.
            core.screen.measureViewerSize(viewer, 600, 370, paneChange = true)
            state(false)
            assertEquals(listOf(policy(600, 370)), take())
            state(false)
            assertTrue(take().isEmpty())
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // A Mac that reshapes Extend in place (screen.state extendFill) gets each fold and pane change
    // while sharing, so its display follows the phone. The same fold to an older Mac is held above.
    @Test fun foldWhileSharingReachesAMacThatReshapesInPlace() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val viewer = WebHost(context, "viewer.html", core)
        val sent = mutableListOf<JSONObject>()
        val main = shadowOf(Looper.getMainLooper())
        fun policy(width: Int, height: Int) = Triple("screen.policy", width, height)
        fun take() = sent.filter { it.optString("t") in listOf("screen.policy", "screen.ctl") }
            .map { Triple(it.optString("t"), it.optInt("width"), it.optInt("height")) }.also { sent.clear() }
        try {
            val socket = viewerSocket(core, owner, mutableListOf(), sent)
            core.onMessage(msg("screen.state", "on" to true, "mode" to "extend", "extendFill" to true), core.link.currentTrustedRoute(), socket)
            main.idle()
            core.screen.attach(viewer, 800, 600)
            take()

            // Half-open, then flat again, then rotated: each reaches the Mac while it extends.
            for ((w, h) in listOf(800 to 290, 800 to 600, 600 to 800)) {
                core.screen.measureViewerSize(viewer, w, h, paneChange = true)
                core.screen.publishViewerSize(viewer)
                assertEquals(listOf(policy(w, h)), take())
            }
            // The same size twice is sent once.
            core.screen.measureViewerSize(viewer, 600, 800, paneChange = true)
            core.screen.publishViewerSize(viewer)
            assertTrue(take().isEmpty())
            assertTrue(core.screen.viewing && core.screen.sharing)
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // Opening the viewer on a Mac that reshapes in place starts Extend (slot 0 shaped like this pane);
    // the viewer's own saved Mirror wins, and an older Mac starts in Mirror as before, even with a saved
    // Extend from a newer Mac.
    @Test fun openingTheViewerStartsInExtendOnAMacThatReshapesInPlace() {
        fun startMode(extendFill: Boolean, saved: String?): String {
            val core = core()
            if (saved != null) core.store.setPrefsString("screen.mode", saved)
            val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
            val viewer = WebHost(context, "viewer.html", core)
            val sent = mutableListOf<JSONObject>()
            try {
                val socket = viewerSocket(core, owner, mutableListOf(), sent)
                core.onMessage(msg("screen.state", "on" to false, "modes" to org.json.JSONArray(listOf("mirror", "extend")),
                    "extendFill" to extendFill), core.link.currentTrustedRoute(), socket)
                shadowOf(Looper.getMainLooper()).idle()
                core.screen.attach(viewer, 800, 600)
                shadowOf(Looper.getMainLooper()).idle()
                val ctl = sent.filter { it.optString("t") == "screen.ctl" && it.optBoolean("share") }
                assertEquals(1, ctl.size)
                // Mirror fills the pane unless this viewer saved Fit or Actual size.
                assertEquals("fill", core.screen.viewScale)
                return ctl.single().optString("mode")
            } finally {
                core.screen.detach(viewer)
                viewer.destroy()
                core.bg.shutdownNow()
                core.timers.shutdownNow()
            }
        }
        assertEquals("extend", startMode(extendFill = true, saved = null))
        assertEquals("mirror", startMode(extendFill = true, saved = "mirror"))
        assertEquals("mirror", startMode(extendFill = false, saved = null))
        assertEquals("mirror", startMode(extendFill = false, saved = "extend"))
    }

    // A real display picked earlier stays picked when the viewer opens again: the Mac names it in
    // screen.state and the viewer sends it back, as build 118 did, instead of the new Extend default.
    // The main display alone is Mirror's default, not a pick.
    @Test fun reopeningAfterPickingTheSecondMonitorSendsThatMonitor() {
        fun reopen(shown: String, saved: String?): JSONObject {
            val core = core()
            if (saved != null) core.store.setPrefsString("screen.mode", saved)
            val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
            val viewer = WebHost(context, "viewer.html", core)
            val sent = mutableListOf<JSONObject>()
            try {
                val socket = viewerSocket(core, owner, mutableListOf(), sent)
                val displays = org.json.JSONArray()
                    .put(JSONObject().put("id", "1").put("name", "Built-in").put("primary", true).put("w", 3024).put("h", 1964))
                    .put(JSONObject().put("id", "2").put("name", "Monitor").put("primary", false).put("w", 2560).put("h", 1440))
                core.onMessage(msg("screen.state", "on" to false, "modes" to org.json.JSONArray(listOf("mirror", "extend")),
                    "extendFill" to true, "displays" to displays, "displayId" to shown), core.link.currentTrustedRoute(), socket)
                shadowOf(Looper.getMainLooper()).idle()
                core.screen.attach(viewer, 800, 600)
                shadowOf(Looper.getMainLooper()).idle()
                return sent.single { it.optString("t") == "screen.ctl" && it.optBoolean("share") }
            } finally {
                core.screen.detach(viewer)
                viewer.destroy()
                core.bg.shutdownNow()
                core.timers.shutdownNow()
            }
        }
        val picked = reopen(shown = "2", saved = null)
        assertEquals("the second monitor, not Extend", "2", picked.optString("displayId"))
        assertFalse(picked.has("mode"))
        assertEquals("2", reopen(shown = "2", saved = "extend").optString("displayId"))
        val main = reopen(shown = "1", saved = null)
        assertEquals("extend", main.optString("mode"))
        assertFalse(main.has("displayId"))
        assertEquals("1", reopen(shown = "1", saved = "mirror").optString("displayId"))
    }

    // A rotation while this viewer is shown a real display (its own Mirror pick in Multi-device) reaches the
    // Mac; picking Extend then sends that pane again, so slot 0 takes the current shape.
    @Test fun rotatingInMirrorThenPickingExtendSendsTheCurrentPane() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val viewer = WebHost(context, "viewer.html", core)
        val sent = mutableListOf<JSONObject>()
        val main = shadowOf(Looper.getMainLooper())
        fun take() = sent.filter { it.optString("t") in listOf("screen.policy", "screen.pick", "screen.ctl") }
            .map { Triple(it.optString("t"), it.optInt("width"), it.optString("mode")) }.also { sent.clear() }
        try {
            val socket = viewerSocket(core, owner, mutableListOf(), sent)
            core.onMessage(msg("screen.state", "on" to true, "mode" to "mirror", "extendFill" to true, "displayPicker" to true,
                "modes" to org.json.JSONArray(listOf("mirror", "extend"))), core.link.currentTrustedRoute(), socket)
            main.idle()
            core.screen.attach(viewer, 2184, 1968)
            take()
            core.screen.measureViewerSize(viewer, 1968, 2184, paneChange = true) // rotated in Mirror
            core.screen.publishViewerSize(viewer)
            assertEquals(listOf(Triple("screen.policy", 1968, "")), take())
            core.screen.pick("extend")
            main.idle()
            val after = take()
            assertEquals("the current pane again, then the pick", listOf(Triple("screen.policy", 1968, ""), Triple("screen.pick", 0, "extend")), after)
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // The Dock shows no desktop pictures: opening the viewer and refreshing the desktops asks for none,
    // and an older Mac's screen.preview is not taken.
    @Test fun theViewerNeitherAsksForNorTakesDesktopPictures() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val viewer = WebHost(context, "viewer.html", core)
        val sent = mutableListOf<JSONObject>()
        try {
            val socket = viewerSocket(core, owner, mutableListOf(), sent)
            val desktops = JSONObject().put("rev", 3).put("viewing", "1").put("viewGen", 1).put("capture", 1)
                .put("displays", org.json.JSONArray().put(JSONObject().put("id", "1").put("name", "Built-in")
                    .put("primary", true).put("current", 0).put("count", 2).put("spaces", org.json.JSONArray(listOf("11", "12")))))
            core.onMessage(msg("screen.state", "on" to true, "mode" to "extend", "extendFill" to true, "spaces" to true,
                "desktops" to desktops), core.link.currentTrustedRoute(), socket)
            shadowOf(Looper.getMainLooper()).idle()
            core.screen.attach(viewer, 800, 600)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("the catalog reaches the Dock", core.screen.desktopCatalog?.displays?.size == 1)
            core.screen.refreshDesktops()
            core.screen.selectDesktop("1", "12")
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(sent.none { it.optString("t").startsWith("screen.preview") })
            assertFalse("screen.preview is not handled", core.screen.onMessage("screen.preview",
                msg("screen.preview", "epoch" to 1, "displayId" to "1", "spaceId" to "11", "jpeg" to "")))
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun flatResizeBeforeUnfoldPublicationAdvertisesTheSettledSizeOnce() {
        val core = core()
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        val main = shadowOf(Looper.getMainLooper())
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val sent = mutableListOf<JSONObject>()
        val socket = viewerSocket(core, owner, mutableListOf(), sent)
        sharing(core, socket)
        instance.set(null, core)
        try {
            Robolectric.buildActivity(ViewerActivity::class.java).create().use { controller ->
                val activity = controller.get()
                val viewer = activity.read("host") as WebHost
                // Let the real view queue delayed publications, while controlling layout measurements.
                activity.setContentView(viewer.view)
                controller.start().resume().visible()
                val measure = ViewerActivity::class.java.getDeclaredMethod("measureViewport",
                    Int::class.javaPrimitiveType, Int::class.javaPrimitiveType).apply { isAccessible = true }
                @Suppress("UNCHECKED_CAST")
                val hinge = (activity.read("fold") as FoldWindow).read("hinge") as MutableState<WindowHinge?>
                val tabletop = WindowHinge(IntRect(0, 290, 800, 310), false, true, true, true)
                fun layout(width: Int, height: Int) { measure.invoke(activity, width, height) }
                fun sizes() = sent.filter { it.optString("t") == "screen.policy" && it.optBoolean("accept") }
                    .map { it.optInt("width") to it.optInt("height") }
                fun settle() = main.idleFor(Duration.ofMillis(250))

                layout(800, 600)
                settle()
                sent.clear()
                hinge.value = tabletop
                layout(800, 290)
                settle()
                hinge.value = null
                layout(800, 600)
                settle()
                assertTrue("The fold and unfold preserve active capture", sizes().isEmpty())

                hinge.value = tabletop
                layout(800, 290)
                settle()
                hinge.value = null
                layout(800, 600)
                main.idleFor(Duration.ofMillis(100))
                layout(600, 800)
                main.idleFor(Duration.ofMillis(150))
                assertTrue("Only the latest measurement may publish", sizes().isEmpty())
                settle()
                settle()
                assertEquals(listOf(600 to 800), sizes())
            }
        } finally {
            instance.set(null, null)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun onlyTheRetainedPairCanRenewBeforeOfferAndStopCancelsOldWork() {
        val core = core()
        val owner = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val main = shadowOf(Looper.getMainLooper())
        val viewer = WebHost(context, "viewer.html", core)
        try {
            val socket = viewerSocket(core, owner, mutableListOf())
            sharing(core, socket)
            core.screen.attach(viewer, 640, 480)
            val stale = core.link.currentTrustedRoute()
            dropViewerSocket(core, owner)
            val reconnect = mutableListOf<Boolean>()
            val next = viewerSocket(core, owner.copy(), reconnect)
            core.screen.onWelcome(owner)
            sharing(core, next)
            core.screen.onOffer(msg("rtc.offer", "session" to 1), stale)
            main.idleFor(Duration.ofMillis(4600))
            assertEquals(listOf(true, false, true), reconnect)
            core.screen.control(share = false)
            main.idleFor(Duration.ofSeconds(5))
            assertEquals(listOf(true, false, true), reconnect)

            for (other in listOf(owner.copy(id = "fixture-other"), owner.copy(token = "replacement-token"))) {
                val original = viewerSocket(core, owner, mutableListOf())
                sharing(core, original)
                // A fresh explicit viewer attach grants acceptance for this exact pairing again.
                core.screen.attach(viewer, 640, 480)
                core.screen.measureViewerSize(viewer, 640, 220, paneChange = true)
                dropViewerSocket(core, owner)
                val replacement = mutableListOf<Boolean>()
                val otherSocket = viewerSocket(core, other, replacement)
                core.screen.onWelcome(other)
                sharing(core, otherSocket)
                main.idleFor(Duration.ofSeconds(14))
                assertTrue(replacement.isEmpty())
                core.onMessage(msg("screen.state", "on" to false), core.link.currentTrustedRoute(), otherSocket)
                main.idle()
                assertTrue("A replacement Mac must not receive the retained viewport on Stop", replacement.isEmpty())
            }
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun sendOnQuietSocketArmsProbeAndShortensBeatDelay() {
        val core = core()
        val link = core.link
        val sent = mutableListOf<String>()
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { self, method, args ->
            when (method.name) {
                "hashCode" -> System.identityHashCode(self)
                "equals" -> self === args[0]
                "send" -> { sent += args[0] as String; true }
                else -> error(method.name)
            }
        } as WebSocket
        val executor = link.read("exec") as ScheduledExecutorService
        try {
            link.write("ws", socket)
            link.write("state", "connected")
            link.write("peerIdle", true)
            val now = System.currentTimeMillis()
            link.write("quietSince", now)
            link.write("lastRx", now - 100)
            Link::class.java.getDeclaredMethod("beat").apply { isAccessible = true }.invoke(link)
            assertTrue((link.read("pinger") as ScheduledFuture<*>).getDelay(TimeUnit.SECONDS) > 250)
            val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
            assertEquals(AlarmManager.ELAPSED_REALTIME, alarms.scheduledAlarms.single().getType())
            link.write("beatDue", SystemClock.elapsedRealtime() - 1)
            link.write("quietSince", now - 300_001)
            core.discovery.onBeaconCycle!!.invoke()
            executor.submit {}.get(3, TimeUnit.SECONDS)
            assertTrue(sent.any { JSONObject(it).optString("t") == Proto.T.PING })
            sent.clear()
            assertTrue(link.send(JSONObject().put("t", "test")))
            executor.submit {}.get(3, TimeUnit.SECONDS)
            assertTrue((link.read("probeAt") as Long) > 0)
            assertTrue(sent.any { JSONObject(it).optString("t") == Proto.T.PING })
            assertTrue((link.read("pinger") as ScheduledFuture<*>).getDelay(TimeUnit.MILLISECONDS) <= Proto.PING_MS)
            link.wake()
            executor.submit {}.get(3, TimeUnit.SECONDS)
            assertFalse(link.quiet)
            assertTrue(alarms.scheduledAlarms.isEmpty())
        } finally {
            Link::class.java.getDeclaredMethod("cancelBeat").apply { isAccessible = true }.invoke(link)
            executor.shutdownNow()
        }
    }

    @Test fun screenCannotReacquireDiscoveryLockAfterStop() {
        val discovery = core().discovery
        val lock = context.getSystemService(WifiManager::class.java).createMulticastLock("discovery-test")
        lock.setReferenceCounted(false)
        val screen = Discovery::class.java.getDeclaredMethod("screen", Boolean::class.javaPrimitiveType)
            .apply { isAccessible = true }
        discovery.write("lock", lock)
        discovery.write("running", true)
        screen.invoke(discovery, true)
        assertTrue(lock.isHeld)
        screen.invoke(discovery, false)
        assertFalse(lock.isHeld)
        screen.invoke(discovery, true)
        discovery.stop()
        assertFalse(lock.isHeld)
        // Give a late screen event the lock handle to exercise the running gate itself.
        discovery.write("lock", lock)
        screen.invoke(discovery, true)
        assertFalse(lock.isHeld)
    }

    private fun rememberHost(core: Core): Host {
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 8080, "pin", "test", 0)
        core.store.putHost(host)
        context.getSharedPreferences("phone-return", Context.MODE_PRIVATE).edit()
            .putString("host", """{"id":"mac","fp":"pin"}""").commit()

        return host
    }

    @Test fun lateReclaimOpenDoesNotSendHelloOrEraseTheSavedReturn() {
        val core = core()
        val link = core.link
        val host = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)
        val prefs = context.getSharedPreferences("phone-return", Context.MODE_PRIVATE)
        val saved = JSONObject().put("id", host.id).put("fp", host.fp).toString()
        var cancelled = false
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            when (method.name) {
                "hashCode" -> 1
                "cancel" -> { cancelled = true; null }
                else -> error(method.name)
            }
        } as WebSocket
        try {
            core.store.putHost(host)
            assertTrue(prefs.edit().putString("host", saved).commit())
            val deadline = SystemClock.elapsedRealtime() + 1L
            link.write("mode", "session")
            link.write("state", "connecting")
            link.write("host", host)
            link.write("ws", socket)
            link.write("reclaimHello", true)
            link.write("reclaimDeadline", deadline)
            link.write("dialAdmit", { true })
            link.denyCode = "local"

            // The executor handles this open after the original deadline.
            ShadowSystemClock.advanceBy(Duration.ofMillis(2))
            Link::class.java.getDeclaredMethod("onOpen").apply { isAccessible = true }.invoke(link)
            assertTrue(cancelled)
            assertEquals(false, link.read("helloSent"))
            assertEquals(deadline, link.read("reclaimDeadline"))
            assertNull(link.read("lastCode"))
            Link::class.java.getDeclaredMethod("onClose", String::class.java)
                .apply { isAccessible = true }.invoke(link, "Canceled")
            assertEquals("idle", link.state)
            assertEquals(saved, prefs.getString("host", null))
            assertEquals(1, core.read("returnFailures"))
        } finally {
            (link.read("exec") as ScheduledExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // Only supply the configuration. Core and Link still check the saved pair on their own queues.
    @Implements(NetemRoute.Companion::class, isInAndroidSdk = false)
    internal class FixtureNetemRoute {
        @Implementation fun getConfigured() = checkNotNull(NetemRoute.parse("fixture-mac", "192.168.50.2"))
    }

    @Config(shadows = [FixtureNetemRoute::class])
    @Test fun alternateEventsLeaveTheOptedInReturnAlone() {
        val route = checkNotNull(NetemRoute.configured)
        val core = core()
        val link = core.link
        val executor = link.read("exec") as ScheduledExecutorService
        val h = Host(route.peer, "Fixture Mac", "mac", "192.0.2.1", Proto.PORT, "fixture-pin", "fixture-token", 0)
        val returnPrefs = context.getSharedPreferences("phone-return", Context.MODE_PRIVATE)
        val consent = JSONObject().put("id", h.id).put("fp", h.fp).toString()
        val deadline = System.currentTimeMillis() + 10_000L
        val generation = core.read("returnGeneration")
        core.store.putHost(h)
        core.write("resumeUntil", deadline)
        returnPrefs.edit().putString("host", consent).commit()
        try {
            var admit: (() -> Boolean)? = null
            core.returnTick({ true }) { _, canDial -> admit = canDial }
            val pending = checkNotNull(admit)
            val bleOpen = Core::class.java.getDeclaredMethod("onServeOpen", Found::class.java, Int::class.javaPrimitiveType)
                .apply { isAccessible = true }
            val f = Found(h.id, h.name, h.os, h.address, h.port, h.fp, 0, invited = true)
            assertEquals(false, bleOpen.invoke(core, f, 43197))
            core.connectWired(h.id, 43197, "fixture-nonce", h.name)
            assertEquals(generation, core.read("returnGeneration"))
            assertEquals(deadline, core.read("resumeUntil"))
            assertEquals(consent, returnPrefs.getString("host", null))
            assertEquals("", core.read("wiredNonce"))
            assertTrue(pending())

            // A callback already queued before Core's guard still cannot unset Stop on Link's thread.
            link.invalidateReturn()
            link.connect(h, usbPort = 43197)
            link.connect(h, blePort = 43197)
            link.connect(h.copy(token = "retired-fixture-token"))
            executor.submit {}.get(3, TimeUnit.SECONDS)
            assertEquals(true, link.read("parting"))
            assertEquals("idle", link.state)
        } finally {
            executor.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Suppress("DEPRECATION")
    @Test fun returnUsesRouteBeforeApplyingAwayBackoff() {
        val core = core()
        shadowOf(context.getSystemService(PowerManager::class.java)).setIsInteractive(false)
        core.store.setFlag("ble", false)
        core.store.setFlag("tailscale", false)
        val host = rememberHost(core)

        for ((route, delay) in listOf(true to 5000L, false to 60_000L)) {
            core.write("awayAttempts", 3)
            core.write("returnAfter", 0L)
            val before = System.currentTimeMillis()
            var dialed: Host? = null
            core.returnTick({ address -> assertEquals(host.address, address); route }) { candidate, _ -> dialed = candidate }
            assertEquals(host.id, dialed?.id)
            assertTrue(core.read("returnAfter") as Long in (before + delay)..(System.currentTimeMillis() + delay))
        }
    }

    @Test fun discoveryNotificationWakesLink() {
        val core = core()
        val discovery = core.discovery
        discovery.write("running", true)
        val callback = discovery.read("networkWatch") as ConnectivityManager.NetworkCallback
        val lan = ShadowNetwork.newInstance(1)
        val cellular = ShadowNetwork.newInstance(2)
        val vpn = ShadowNetwork.newInstance(3)
        fun caps(vararg transports: Int) = ShadowNetworkCapabilities.newInstance().also { caps ->
            transports.forEach { shadowOf(caps).addTransportType(it) }
        }
        fun properties(name: String, ip: String) = LinkProperties().apply {
            interfaceName = name
            val address = LinkAddress::class.java.getConstructor(String::class.java).newInstance(ip)
            LinkProperties::class.java.getMethod("addLinkAddress", LinkAddress::class.java).invoke(this, address)
        }
        try {
            callback.onCapabilitiesChanged(cellular, caps(NetworkCapabilities.TRANSPORT_CELLULAR))
            callback.onLinkPropertiesChanged(cellular, properties("mobile", "192.0.2.1/24"))
            callback.onLost(cellular)
            callback.onCapabilitiesChanged(vpn, caps(NetworkCapabilities.TRANSPORT_VPN, NetworkCapabilities.TRANSPORT_WIFI))
            callback.onLinkPropertiesChanged(vpn, properties("vpn", "192.0.2.1/24"))
            assertEquals(0L, core.link.read("wokeAt"))

            callback.onCapabilitiesChanged(lan, caps(NetworkCapabilities.TRANSPORT_WIFI))
            val firstPath = properties("wifi", "192.0.2.2/24")
            callback.onLinkPropertiesChanged(lan, firstPath)
            assertTrue((core.link.read("wokeAt") as Long) > 0)
            core.link.write("wokeAt", 0L)
            callback.onLinkPropertiesChanged(lan, firstPath)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
            assertEquals(0L, core.link.read("wokeAt"))

            callback.onLinkPropertiesChanged(lan, properties("wifi", "192.0.2.3/24"))
            assertTrue((core.link.read("wokeAt") as Long) > 0)
            core.link.write("wokeAt", 0L)
            callback.onLinkPropertiesChanged(lan, properties("wifi", "192.0.2.4/24"))
            assertEquals(0L, core.link.read("wokeAt"))
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
            assertTrue((core.link.read("wokeAt") as Long) > 0)
        } finally {
            discovery.stop()
        }
    }

    @Test fun coreReconciliationArmsAndCancelsTimers() {
        val core = core()
        val refresh = Core::class.java.getDeclaredMethod("updateTimers").apply { isAccessible = true }
        try {
            refresh.invoke(core)
            assertNull(core.peer.read("ticker"))
            core.peer.write("tempUntil", System.currentTimeMillis() + 30_000L)
            refresh.invoke(core)
            val ticker = core.peer.read("ticker") as? ScheduledFuture<*>
            assertNotNull(ticker)
            core.peer.write("tempUntil", 0L)
            refresh.invoke(core)
            assertTrue(ticker!!.isCancelled)
            assertNull(core.peer.read("ticker"))

            rememberHost(core)
            core.write("returnAfter", System.currentTimeMillis() + 30_000)
            refresh.invoke(core)
            val returning = core.read("returnTimer") as ScheduledFuture<*>
            core.link.write("state", "connected")
            core.link.write("ble", true)
            refresh.invoke(core)
            assertTrue(returning.isCancelled)
            assertNull(core.read("returnTimer"))
            val bluetooth = core.read("bleTimer") as ScheduledFuture<*>
            core.link.write("ble", false)
            refresh.invoke(core)
            assertTrue(bluetooth.isCancelled)
            assertNull(core.read("bleTimer"))
        } finally {
            core.timers.shutdownNow()
        }
    }

    // A return tick can enqueue its own reconciliation on the other worker.
    // Wake after each completed task, including tasks that finish before we start waiting.
    private val completed = Semaphore(0)

    private fun returnCore(): Core = core().also { core ->
        val timers = core.timers as ScheduledThreadPoolExecutor
        timers.shutdownNow()
        core.write("timers", object : ScheduledThreadPoolExecutor(timers.corePoolSize, timers.threadFactory) {
            override fun afterExecute(task: Runnable, failure: Throwable?) {
                super.afterExecute(task, failure)
                completed.release()
            }
        })
    }

    private fun awaitCondition(condition: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
        while (!condition()) {
            val remaining = deadline - System.nanoTime()
            if (remaining <= 0 || !completed.tryAcquire(remaining, TimeUnit.NANOSECONDS)) break
        }
        assertTrue(condition())
    }

    @Test fun changedReconcilesAgainOnTheTimerExecutor() {
        val core = core()
        core.timers.shutdownNow()
        val timers = Executors.newSingleThreadScheduledExecutor()
        core.write("timers", timers)
        core.write("started", true)
        core.store.setFlag("ble", false)
        try {
            core.peer.write("tempUntil", System.currentTimeMillis() + 30_000)
            core.changed()
            timers.submit {}.get(3, TimeUnit.SECONDS)
            val ticker = core.peer.read("ticker") as? ScheduledFuture<*>
            assertNotNull(ticker)
            // Prevent Peer's own tick from reconciling before the second assertion.
            ticker!!.cancel(false)
            core.peer.write("tempUntil", 0L)
            core.changed()
            timers.submit {}.get(3, TimeUnit.SECONDS)
            assertNull(core.peer.read("ticker"))
        } finally {
            timers.shutdownNow()
        }
    }

    @Test fun returnTimerRearmsAfterItFires() {
        val core = returnCore()
        core.write("started", true)
        core.store.setFlag("ble", false)
        val host = rememberHost(core)
        // An older Mac suppresses real socket IO but still consumes and reschedules a return tick.
        core.discovery.found[host.id] = Found(host.id, "Mac", "mac", host.address, host.port, host.fp, 0, false)
        try {
            core.changed()
            val lock = checkNotNull(core.read("timerLock"))
            awaitCondition {
                synchronized(lock) {
                    (core.read("returnTimer") as? ScheduledFuture<*>)?.getDelay(TimeUnit.MILLISECONDS)?.let { it > 1_000 } == true
                }
            }
        } finally {
            core.timers.shutdownNow()
        }
    }

    @Test fun lanChangeRunsReturnImmediatelyDespiteExistingBackoff() {
        val core = returnCore()
        core.write("started", true)
        core.store.setFlag("ble", false)
        val host = rememberHost(core)
        core.discovery.found[host.id] = Found(host.id, "Mac", "mac", host.address, host.port, host.fp, 0, false)
        val backedOff = System.currentTimeMillis() + 60_000
        core.write("returnAfter", backedOff)
        try {
            core.discovery.onNetworkChange!!.invoke()
            awaitCondition { (core.read("returnAfter") as Long) in 1 until backedOff }
        } finally {
            core.timers.shutdownNow()
        }
    }

    @Test fun mobileReturnCutsAwayBackoffWithFullTunnelVpnPresent() {
        val core = returnCore()
        val discovery = core.discovery
        discovery.write("running", true)
        val callback = discovery.read("networkWatch") as ConnectivityManager.NetworkCallback
        val properties = LinkProperties().apply {
            val prefix = IpPrefix::class.java.getConstructor(String::class.java).newInstance("0.0.0.0/0")
            val route = RouteInfo::class.java.getConstructor(IpPrefix::class.java, InetAddress::class.java, String::class.java)
                .newInstance(prefix, InetAddress.getByName("192.0.2.1"), null)
            addRoute(route)
        }
        core.store.setFlag("ble", false)
        val host = rememberHost(core)
        core.discovery.found[host.id] = Found(host.id, "Mac", "mac", host.address, host.port, host.fp, 0, false)
        core.write("started", true)
        val mobile = ShadowNetwork.newInstance(1)
        val vpn = ShadowNetwork.newInstance(2)
        val backedOff = System.currentTimeMillis() + 60_000
        try {
            fun caps(transport: Int, internet: Boolean) = ShadowNetworkCapabilities.newInstance().also {
                shadowOf(it).addTransportType(transport)
                if (internet) shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            }
            val ims = ShadowNetwork.newInstance(3)
            val mobileCaps = caps(NetworkCapabilities.TRANSPORT_CELLULAR, true)
            val wifi = ShadowNetwork.newInstance(4)
            val onReturn = checkNotNull(discovery.onRouteAvailable)
            var returns = 0
            discovery.onRouteAvailable = { returns++ }
            var lanChanges = 0
            discovery.onNetworkChange = { lanChanges++ }
            core.write("awayAttempts", 3)
            core.write("returnAfter", backedOff)
            callback.onCapabilitiesChanged(vpn, caps(NetworkCapabilities.TRANSPORT_VPN, true))
            callback.onLinkPropertiesChanged(vpn, properties)
            assertEquals("VPN does not advertise a usable route", 0, returns)
            callback.onCapabilitiesChanged(ims, caps(NetworkCapabilities.TRANSPORT_CELLULAR, false))
            callback.onLinkPropertiesChanged(ims, properties)
            assertEquals("IMS does not advertise a usable route", 0, returns)
            callback.onLost(ims)

            callback.onCapabilitiesChanged(wifi, caps(NetworkCapabilities.TRANSPORT_WIFI, true))
            callback.onLinkPropertiesChanged(wifi, properties)
            val beforeChurn = lanChanges
            callback.onCapabilitiesChanged(mobile, mobileCaps)
            callback.onLinkPropertiesChanged(mobile, properties)
            callback.onLost(mobile)
            assertEquals("mobile churn does not wake the LAN path", beforeChurn, lanChanges)
            assertEquals("mobile churn cannot signal a return while Wi-Fi has a route", 0, returns)

            callback.onLost(wifi)
            val beforeMobile = discovery.read("beaconRevision")
            val wokeBeforeMobile = core.link.read("wokeAt")
            discovery.onRouteAvailable = onReturn
            callback.onLinkPropertiesChanged(mobile, properties)
            callback.onCapabilitiesChanged(mobile, mobileCaps)
            awaitCondition { (core.read("returnAfter") as Long) in 1 until backedOff }

            assertEquals(wokeBeforeMobile, core.link.read("wokeAt"))
            assertEquals(beforeMobile, discovery.read("beaconRevision"))
        } finally {
            core.timers.shutdownNow()
        }
    }

    @Test fun firstMobileReturnDialsImmediatelyAfterAwayBackoff() {
        val core = core()
        rememberHost(core)
        core.write("awayAttempts", 3)
        core.write("returnAfter", System.currentTimeMillis() + 60_000)
        var dials = 0
        core.retryRouteReturn { core.returnTick({ true }) { _, _ -> dials++ } }
        assertEquals(1, dials)
    }

    @Test fun mobileFlapsRespectCooldownAndFailureBackoff() {
        val core = core()
        core.store.setFlag("ble", false)
        val host = rememberHost(core)
        var dials = 0
        fun restore() {
            core.retryRouteReturn { core.returnTick({ true }) { _, _ -> dials++ } }
        }
        core.write("awayAttempts", 3)
        val awayDeadline = System.currentTimeMillis() + 60_000
        core.write("returnAfter", awayDeadline)
        restore()
        assertEquals(1, dials)

        core.write("awayAttempts", 3)
        core.write("returnAfter", awayDeadline)
        repeat(10) { restore() }
        assertEquals(1, dials)
        assertEquals(awayDeadline, core.read("returnAfter"))

        core.write("returnAfter", 1L)
        core.onClosed(host, null)
        val failureDeadline = core.read("returnFailureDeadline") as Long
        assertTrue(failureDeadline > System.currentTimeMillis())
        assertEquals(failureDeadline, core.read("returnAfter"))
        core.write("lastRouteReturn", SystemClock.elapsedRealtime() - 5000)
        restore()
        assertEquals(1, dials)
        assertEquals(failureDeadline, core.read("returnAfter"))
    }

    @Test fun wiredLanTransportsWakeTheLink() {
        for (transport in listOf(NetworkCapabilities.TRANSPORT_ETHERNET, NetworkCapabilities.TRANSPORT_USB)) {
            val core = core()
            val discovery = core.discovery
            discovery.write("running", true)
            val callback = discovery.read("networkWatch") as ConnectivityManager.NetworkCallback
            val network = ShadowNetwork.newInstance(transport)
            val caps = ShadowNetworkCapabilities.newInstance()
            shadowOf(caps).addTransportType(transport)
            callback.onCapabilitiesChanged(network, caps)
            callback.onLinkPropertiesChanged(network, LinkProperties().apply { interfaceName = "wired" })
            assertTrue("LAN transport $transport should wake Link", (core.link.read("wokeAt") as Long) > 0)
        }
    }

    @Test fun losingNetworkInvalidatesPrimedTargets() {
        val discovery = core().discovery
        discovery.write("running", true)
        Discovery::class.java.getDeclaredMethod("targets").apply { isAccessible = true }.invoke(discovery)
        assertNotNull(discovery.read("cachedTargets"))
        val callback = discovery.read("networkWatch") as ConnectivityManager.NetworkCallback
        callback.onLost(ShadowNetwork.newInstance(1))
        assertNull(discovery.read("cachedTargets"))
    }

    @Test fun failedHeartbeatRearmsAndRecovers() {
        val link = core().link
        val executor = link.read("exec") as ScheduledExecutorService
        val beat = Link::class.java.getDeclaredMethod("beat").apply { isAccessible = true }
        var failing = true
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { self, method, args ->
            when (method.name) {
                "hashCode" -> System.identityHashCode(self)
                "equals" -> self === args[0]
                "send" -> { check(!failing) { "socket send failed" }; true }
                else -> error(method.name)
            }
        } as WebSocket
        try {
            link.write("ws", socket)
            link.write("state", "connected")
            link.write("lastRx", System.currentTimeMillis())
            beat.invoke(link)
            val retry = link.read("pinger") as? ScheduledFuture<*>
            assertNotNull(retry)
            beat.invoke(link)
            assertTrue((link.read("pinger") as ScheduledFuture<*>).getDelay(TimeUnit.MILLISECONDS) > Proto.PING_MS)
            assertEquals(1, ShadowLog.getLogsForTag("TwinDesk").count { it.msg == "link heartbeat" })
            failing = false
            beat.invoke(link)
            assertEquals(0, link.read("beatFailures"))
            assertTrue((link.read("pinger") as ScheduledFuture<*>).getDelay(TimeUnit.MILLISECONDS) <= Proto.PING_MS)
        } finally {
            executor.shutdownNow()
        }
    }

    @Test fun fastFileHoldNudgesTheConnectedLink() {
        val core = core()
        val link = core.link
        val executor = link.read("exec") as ScheduledExecutorService
        val awake = core.files.read("awake") as Awake
        try {
            link.write("state", "connected")
            link.busyHere = { core.files.moving }
            awake.touch()
            executor.submit {}.get(3, TimeUnit.SECONDS)
            assertEquals("feature", link.read("lastQuietReason"))
        } finally {
            awake.release()
            (awake.read("timer") as ScheduledExecutorService).shutdownNow()
            executor.shutdownNow()
        }
    }

    @Test fun wantedHostingArmsRetryWithNoOtherPeerWork() {
        val core = core()
        try {
            core.store.setFlag("peer.on", true)
            core.store.setFlag("peer.host", true)
            core.peer.updateTicker()
            assertNotNull(core.peer.read("ticker"))
        } finally {
            core.timers.shutdownNow()
        }
    }

    @Test fun deviceControlArmsDeadlineAndClearsPendingOnClose() {
        val core = core()
        val builds = core.dev.read("stateBuilds") as DeviceStateBuilds<*>
        val worker = mutableListOf<Runnable>()
        builds.write("executor", Executor { worker.add(it) })
        core.link.write("state", "connected")
        core.link.write("ws", Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, _, _ -> error("unexpected socket operation") })
        builds.request(false)
        assertEquals(1, worker.size)
        val main = shadowOf(Looper.getMainLooper())
        main.idleFor(Duration.ofSeconds(20))
        assertTrue(ShadowLog.getLogsForTag("TwinDesk").any { it.msg == "Device state build timed out" })
        builds.request(true)
        assertEquals(true, builds.read("pending"))
        core.dev.onClosed()
        main.idle()
        assertNull(builds.read("pending"))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test fun setupTickerStopsWhenActivityStops() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val owner = object : LifecycleOwner {
                override val lifecycle = LifecycleRegistry(this)
            }
            owner.lifecycle.currentState = Lifecycle.State.RESUMED
            var ticks = 0
            backgroundScope.launch { refreshSetupWhileResumed(owner.lifecycle) { ticks++ } }
            advanceTimeBy(1501)
            assertEquals(1, ticks)
            owner.lifecycle.currentState = Lifecycle.State.CREATED
            advanceTimeBy(4500)
            assertEquals(1, ticks)
            owner.lifecycle.currentState = Lifecycle.State.RESUMED
            advanceTimeBy(1501)
            assertEquals(2, ticks)
            owner.lifecycle.currentState = Lifecycle.State.DESTROYED
            runCurrent()
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test fun queuedPointerMoveAndDisconnectLeaveOnlyTheReplacementOverlay() {
        val core = core()
        val pointer = core.pointer
        Pointer::class.java.getDeclaredField("worker").apply { isAccessible = true }
            .set(pointer, android.os.Handler.createAsync(Looper.getMainLooper()))
        val host = Host("mac", "Mac", "mac", "192.0.2.1", 8080, "pin", "test", 0)
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            error("Pointer dispatch must not use the fixture socket: ${method.name}")
        } as WebSocket
        val main = shadowOf(Looper.getMainLooper())
        fun queuePosition(x: Int, y: Int) {
            val m = JSONObject().put("t", Proto.T.PHONE_POINTER).put("x", x).put("y", y)
            core.onMessage(m, null, socket)
        }

        ShadowSettings.setCanDrawOverlays(true)
        try {
            ShadowSystemClock.advanceBy(Duration.ofSeconds(1))
            queuePosition(-1, -1)
            assertNull(pointer.read("view"))
            ShadowSystemClock.advanceBy(Duration.ofMillis(40))
            main.idle()
            val first = pointer.read("view") as View
            assertNotNull(first.parent)
            assertTrue((pointer.read("maxQueueMs") as Long) >= 40)

            // A queued move must not outlive the disconnect. The next session starts a new
            // overlay even when its first pointer event is already behind onClosed on main.
            queuePosition(10, 20)
            core.onClosed(host, "local")
            queuePosition(30, 40)
            main.idleFor(Duration.ofMillis(100))
            val replacement = pointer.read("view") as View
            assertNotSame(first, replacement)
            assertNotNull(replacement.parent)
            assertEquals(0, pointer.read("applied"))
            assertEquals(30, pointer.read("lastX"))
            assertEquals(40, pointer.read("lastY"))
        } finally {
            pointer.hide()
            main.idle()
            ShadowSettings.setCanDrawOverlays(false)
        }
    }
}
