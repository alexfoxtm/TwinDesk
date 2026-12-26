// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import android.os.SystemClock
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.unit.dp
import java.time.Duration
import java.util.concurrent.Executor
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class OverviewDemandTest {
    private val main = shadowOf(Looper.getMainLooper())
    private val host = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "pin", "test", 0)
    private val core = core()
    private val socket = RecordingSocket()
    private val worker = ArrayDeque<Runnable>()
    private val phone = """{"t":"dev.state","can":{"ring":true},"asks":1,"qs":{"volume":0.5},"top":["test"]}"""

    private fun RecordingSocket.asks() = frames.map(::JSONObject).filter { it.optBoolean("ask") }
    private fun report(battery: Int) {
        core.onMessage(JSONObject("""{"t":"dev.state","asks":1,"can":{"ring":true,"bluetooth":true},"bluetooth":true,"battery":$battery,"charging":false,"volume":0.2}"""),
            core.link.currentTrustedRoute(), core.link.sessionMarker() as RecordingSocket)
    }
    private fun publish() {
        worker.removeFirst().run()
        main.idle()
    }

    // A test-owned frame source keeps recomposition independent of what other Compose fixtures
    // leave in this shared Robolectric sandbox (LauncherFoldLayoutTest uses the same isolation).
    // Each 16 ms pulse is deducted from the requested advance, so every product deadline (the
    // 60 s Overview tick, ask expiry) still lands at the same virtual time as before.
    private val frames = BroadcastFrameClock()

    private fun settle(ms: Long) {
        var left = ms
        repeat(5) {
            Snapshot.sendApplyNotifications()
            val delta = minOf(16L, left)
            main.idleFor(Duration.ofMillis(delta))
            left -= delta
            frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
            main.idle()
        }
        if (left > 0) main.idleFor(Duration.ofMillis(left))
    }

    @Before fun connect() {
        val builds = core.dev.read("stateBuilds")!!
        builds.write("executor", Executor { worker.add(it) })
        val capture: (Boolean) -> () -> Pair<String, JSONObject> = { ask ->
            { phone to JSONObject(phone).apply { if (ask) put("ask", true) } }
        }
        builds.write("capture", capture)
        core.link.write("host", host)
        core.link.write("ws", socket)
        core.link.write("state", "connected")
        core.dev.onWelcome(host)
        report(61)
        main.idle()
        publish()
        assertEquals(61, core.dev.computer?.optInt("battery"))
    }

    @After fun close() {
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    @OptIn(InternalComposeUiApi::class)
    private fun withOverview(content: @Composable () -> Unit, check: (ActivityController<ComponentActivity>) -> Unit) {
        val factory = WindowRecomposerFactory { view ->
            view.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
        }
        WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { activity ->
                // Robolectric leaves the window GONE even after it has focus.
                val info = ReflectionHelpers.getField<Any>(activity.get().window.decorView, "mAttachInfo")
                ReflectionHelpers.setField(info, "mWindowVisibility", android.view.View.VISIBLE)
                activity.get().setContent(content = content)
                settle(40)
                activity.windowFocusChanged(true)
                settle(100)
                check(activity)
            }
        }
    }

    @Test fun visibleShortcutsShareOneClockAndReplayTheCompletePhoneReport() {
        Tiles.save(core.store, Tiles.Layout(1, listOf(Tiles.Item("ring", "s"), Tiles.Item("bluetooth", "s"))))
        val offscreen = mutableStateOf(false)
        val showing = mutableStateOf(true)
        val card = mutableStateOf(false)
        withOverview({
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (offscreen.value) Spacer(Modifier.height(2000.dp))
                if (showing.value) TilesCard(core)
                if (card.value) ComputerCard(core, host.name)
            }
        }) { activity ->
            fun advance(ms: Long, expected: Int) {
                settle(ms)
                assertEquals(expected, socket.asks().size)
            }
            assertEquals(1, socket.asks().size)
            assertEquals(JSONObject(phone).put("ask", true).toString(), socket.asks().single().toString())
            card.value = true
            report(49)
            advance(59_800, 1)
            assertEquals(49, core.dev.computer?.optInt("battery"))
            showing.value = false
            advance(120_300, 4) // Just past the third minute tick.
            assertTrue(worker.isEmpty())
            offscreen.value = true
            advance(180_000, 4)
            offscreen.value = false
            advance(100, 5)
            activity.windowFocusChanged(false)
            advance(180_000, 5)
            activity.windowFocusChanged(true)
            advance(100, 6)
            activity.pause()
            advance(180_000, 6)
            activity.resume()
            advance(100, 7)
            card.value = false
            advance(180_000, 7)
        }
    }

    // The shortcut picked in Edit opens a Deck page. The computer deletes that page, or the session
    // starts over with no layout yet: the shortcut has nothing behind it, and the card says what to do.
    @Test fun anEditedDeckPageShortcutWhosePageIsGoneLeavesTheHint() {
        Tiles.save(core.store, Tiles.Layout(1, listOf(Tiles.Item("ring", "s"), Tiles.Item("deckpage:x", "s"))))
        @Suppress("UNCHECKED_CAST") val layout = core.deck.read("layout\$delegate") as MutableState<JSONObject?>
        layout.value = JSONObject("""{"spaces":[{"id":"s","kind":"tiles","pages":[{"id":"x","name":"Work"}]}]}""")
        withOverview({ TilesCard(core) }) { activity ->
            val compose = activity.get().findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup
            val owner = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner
            fun find(text: String, clickable: Boolean = false): SemanticsNode? {
                fun visit(node: SemanticsNode): SemanticsNode? {
                    if (node.prop(SemanticsProperties.Text)?.any { it.text == text } == true &&
                        (!clickable || node.prop(SemanticsActions.OnClick) != null)) return node
                    return node.children.firstNotNullOfOrNull(::visit)
                }
                return visit(owner.rootSemanticsNode)
            }
            fun shows(text: String) = find(text) != null
            fun tap(text: String) {
                val node = checkNotNull(find(text, clickable = true)) { "Missing action: $text" }
                node.config[SemanticsActions.OnClick].action!!.invoke()
                settle(100)
            }
            val hint = "Tap a shortcut to move or resize it, or − to remove it."
            tap("Edit")
            assertTrue(shows(hint))
            tap("Work")
            assertTrue("the shortcut is picked", shows("Size"))
            layout.value = null
            settle(100)
            assertTrue("nothing picked: the hint is back", shows(hint))
            assertFalse(shows("Size"))
        }
    }

    @Config(sdk = [35], qualifiers = "w800dp-h1000dp-mdpi")
    @Test fun handoffAndReplacementRetireQueuedMessagesBuildsAndDemand() {
        val fallback = RecordingSocket()
        withOverview({ ComputerCard(core, host.name) }) {
            core.dev.refreshComputer()
            main.idle() // independent media build in flight on the original socket
            report(12)
            core.link.write("alt", fallback)
            assertTrue(ReflectionHelpers.callInstanceMethod<Boolean>(core.link, "fallBack"))
            main.idle()
            assertEquals(61, core.dev.computer?.optInt("battery"))
            publish() // stale media build
            assertTrue(fallback.asks().isEmpty())
            publish() // first ordinary report on the resumed route
            assertEquals(1, fallback.asks().size)
            core.link.write("parting", true)
            settle(180_000)
            assertEquals(1, fallback.asks().size)
            assertEquals(1, socket.asks().size)

            core.dev.onClosed()
            core.link.write("parting", false)
            val replacement = RecordingSocket()
            core.link.write("ws", replacement)
            core.link.write("widgetRouteRevision", Any())
            core.dev.onWelcome(host)
            main.idle()
            publish()
            assertNull(core.dev.computer)
            assertTrue(replacement.asks().isEmpty())
            core.onMessage(JSONObject("""{"t":"dev.state","can":{"ring":true}}"""),
                core.link.currentTrustedRoute(), replacement)
            settle(120_000)
            assertTrue(replacement.asks().isEmpty()) // legacy peer
            report(35)
            settle(100)
            assertEquals(1, replacement.asks().size)
            core.link.write("state", "idle")
            core.dev.onClosed()
            settle(120_000)
            assertEquals(1, replacement.asks().size)
        }
    }
}
