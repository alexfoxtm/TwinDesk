package com.twindesk.android

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.view.View
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DeskModeTest {
    private fun awake(activity: Activity) =
        activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0

    // Draws one frame on this test's own recomposer; set by withCompose.
    private lateinit var frame: (Long) -> Unit

    private fun settle() = repeat(5) { frame(20) }

    private fun withCompose(content: @Composable () -> Unit, check: () -> Unit) {
        withOwnRecomposer { draw ->
            frame = draw
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { activity ->
                // Robolectric leaves the window GONE even after it has focus.
                val info = ReflectionHelpers.getField<Any>(activity.get().window.decorView, "mAttachInfo")
                ReflectionHelpers.setField(info, "mWindowVisibility", View.VISIBLE)
                activity.get().setContent(content = content)
                settle()
                check()
            }
        }
    }

    private fun contrast(a: Color, b: Color): Double {
        val x = a.luminance().toDouble()
        val y = b.luminance().toDouble()
        return (maxOf(x, y) + 0.05) / (minOf(x, y) + 0.05)
    }

    @Test fun optInKeepsScreenOnOnlyWhilePluggedAndResumed() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val screen = DeskScreenAwake(activity.window)
        screen.update(enabled = false, plugged = true, resumed = true)
        assertFalse(awake(activity))
        screen.update(enabled = true, plugged = true, resumed = true)
        assertTrue(awake(activity))
        screen.update(enabled = true, plugged = false, resumed = true)
        assertFalse(awake(activity))
        screen.update(enabled = true, plugged = true, resumed = true)
        screen.update(enabled = true, plugged = true, resumed = false)
        assertFalse(awake(activity))
    }

    @Test fun leavingDeskModePreservesAnExistingWindowAwakePolicy() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val screen = DeskScreenAwake(activity.window)
        screen.update(enabled = false, plugged = false, resumed = false)
        assertTrue(awake(activity))
    }

    // The main case: a connected computer with Media on keeps Previous, Play/Pause and Next, even
    // when it sends no track at all.
    @Test fun mediaControlsStayWhileConnectedWithoutATrack() {
        assertTrue(DeskActions.mediaReady(connected = true, mediaOn = true))
        assertFalse(DeskActions.mediaReady(connected = false, mediaOn = true))
        assertFalse(DeskActions.mediaReady(connected = true, mediaOn = false))
        assertEquals("Nothing playing", DeskActions.mediaTitle(null))
        assertEquals("Play", DeskActions.toggleLabel(null))
        val playing = PcMedia.Now("Song", "Artist", "Album", "App", playing = true, timeline = null)
        assertEquals("Song", DeskActions.mediaTitle(playing))
        assertEquals("Pause", DeskActions.toggleLabel(playing))
        assertEquals("Play", DeskActions.toggleLabel(playing.copy(playing = false)))
        assertEquals("Nothing playing", DeskActions.mediaTitle(playing.copy(title = "")))
    }

    // The line under the title: the idle one names the computer in front.
    @Test fun theIdleLineNamesTheComputer() {
        assertEquals("No music is playing on Mac A", DeskActions.mediaSubtitle(null, "Mac A"))
        val playing = PcMedia.Now("Song", "Artist", "Album", "App", playing = true, timeline = null)
        assertEquals("Artist · App", DeskActions.mediaSubtitle(playing, "Mac A"))
        assertEquals("Mac A", DeskActions.mediaSubtitle(playing.copy(artist = "", app = ""), "Mac A"))
    }

    // Each transport control sends its own command through the route captured for the shown
    // computer, and only while that computer is still the one in front.
    @Test fun eachTransportTapCarriesTheShownRouteOnly() {
        val route = Link.TrustedRoute(Any(), "mac-a", "fp-a")
        val sent = mutableListOf<Pair<Link.TrustedRoute, String>>()
        fun tap(command: String, shown: String? = "mac-a", current: String? = "mac-a", connected: Boolean = true, mediaOn: Boolean = true, shownRoute: Link.TrustedRoute? = route) =
            DeskActions.mediaCommand(shown, current, connected, mediaOn, shownRoute, command) { r, c -> sent += r to c; true }

        assertTrue(tap("previous"))
        assertTrue(tap("toggle"))
        assertTrue(tap("next"))
        assertEquals(listOf("previous", "toggle", "next"), sent.map { it.second })
        assertTrue("the captured route is carried, not re-read", sent.all { it.first === route })
        sent.clear()
        assertFalse("another computer", tap("next", current = "mac-b"))
        assertFalse("disconnected", tap("next", connected = false))
        assertFalse("Media off", tap("next", mediaOn = false))
        assertFalse("no computer", tap("next", shown = null))
        assertFalse("no route", tap("next", shownRoute = null))
        assertTrue(sent.isEmpty())
    }

    // The race the review found: Desk shows Mac A, then a paired Mac B takes the link before
    // the tap is dispatched. The unbound send reaches B; the shown route's command does not.
    @Test fun aTransportTapForTheShownComputerNeverReachesItsReplacement() {
        val core = core()
        try {
            val first = RecordingSocket()
            val second = RecordingSocket()
            core.link.write("ws", first)
            core.link.write("host", Host("mac-a", "Mac A", "mac", "192.0.2.1", 47800, "fp-a", "token-a", 0))
            core.link.write("state", "connected")
            val shown = requireNotNull(core.link.currentTrustedRoute())
            // The shown route still owns the link: its command goes out once.
            core.pcMedia.control("next", shown)
            assertEquals(1, mediaCommands(first).size)
            // A paired replacement takes the link.
            core.link.write("ws", second)
            core.link.write("host", Host("mac-b", "Mac B", "mac", "192.0.2.2", 47800, "fp-b", "token-b", 0))
            // The previous unbound send would reach the replacement...
            core.pcMedia.control("previous")
            assertEquals(1, mediaCommands(second).size)
            // ...but the shown route's command is refused.
            core.pcMedia.control("toggle", shown)
            assertEquals(1, mediaCommands(second).size)
            assertEquals(1, mediaCommands(first).size)
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun mediaCommands(socket: RecordingSocket): List<JSONObject> =
        socket.frames.map { JSONObject(it) }.filter { it.optString("t") == Proto.T.PC_MEDIA_CTL }

    // The failure case: a tap for another computer, a lost connection or a feature turned off
    // sends nothing.
    @Test fun aChangedOrGoneComputerCannotDispatch() {
        assertTrue(DeskActions.mediaAllowed("mac-a", "mac-a", connected = true, mediaOn = true))
        assertFalse("another computer", DeskActions.mediaAllowed("mac-a", "mac-b", connected = true, mediaOn = true))
        assertFalse("disconnected", DeskActions.mediaAllowed("mac-a", "mac-a", connected = false, mediaOn = true))
        assertFalse("Media off", DeskActions.mediaAllowed("mac-a", "mac-a", connected = true, mediaOn = false))
        assertFalse("no computer", DeskActions.mediaAllowed(null, null, connected = true, mediaOn = true))
        assertTrue(DeskActions.deckAllowed("mac-a", "mac-a", connected = true, offered = true, deckOn = true))
        assertFalse("another computer", DeskActions.deckAllowed("mac-a", "mac-b", connected = true, offered = true, deckOn = true))
        assertFalse("Deck withdrawn", DeskActions.deckAllowed("mac-a", "mac-a", connected = true, offered = false, deckOn = true))
        assertFalse("Deck off", DeskActions.deckAllowed("mac-a", "mac-a", connected = true, offered = true, deckOn = false))
        assertFalse("disconnected", DeskActions.deckAllowed("mac-a", "mac-a", connected = false, offered = true, deckOn = true))
    }

    @Test fun deckQuickActionNeedsTheComputerTheOfferAndTheModule() {
        assertTrue(DeskActions.deckReady(connected = true, offered = true, deckOn = true))
        assertFalse(DeskActions.deckReady(connected = false, offered = true, deckOn = true))
        assertFalse(DeskActions.deckReady(connected = true, offered = false, deckOn = true))
        assertFalse(DeskActions.deckReady(connected = true, offered = true, deckOn = false))
    }

    @Test fun deskDeckOpensInThisTaskSoBackReturnsToDeskMode() {
        val intent = deckIntent(RuntimeEnvironment.getApplication())
        assertEquals(DeskDeckActivity::class.java.name, intent.component?.className)
        assertEquals(0, intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    // Desk's Deck is its own ordinary activity, so a Deck already open elsewhere in the task
    // cannot clear Desk; the shared Deck keeps the singleTask behavior every other caller uses.
    @Config(sdk = [34], manifest = Config.DEFAULT_MANIFEST_NAME)
    @Test fun deskDeckHasItsOwnEntryWhileTheSharedDeckStaysSingleTask() {
        val ctx = RuntimeEnvironment.getApplication()
        fun info(of: Class<*>) = ctx.packageManager.getActivityInfo(ComponentName(ctx, of), 0)
        assertTrue(DeckActivity::class.java.isAssignableFrom(DeskDeckActivity::class.java))
        assertEquals(ActivityInfo.LAUNCH_MULTIPLE, info(DeskDeckActivity::class.java).launchMode)
        assertFalse(info(DeskDeckActivity::class.java).exported)
        assertEquals(ActivityInfo.LAUNCH_SINGLE_TASK, info(DeckActivity::class.java).launchMode)
    }

    // The screen's snapshot follows the live revision, including idle → playing → disconnected:
    // a plain getter change alone is skipped by Compose, and the revision is what redraws it.
    @Test fun theScreenFollowsTheLiveRevisionFromIdleToPlayingToDisconnected() {
        val core = core()
        try {
            val host = Host("mac-a", "Mac A", "mac", "192.0.2.1", 47800, "pin", "token", 0)
            core.link.write("host", host)
            core.link.write("state", "connected")
            val seen = mutableListOf<DeskSnapshot>()
            withCompose({ seen += deskSnapshot(core) }) {
                assertEquals("Mac A", seen.last().host?.name)
                assertTrue(seen.last().connected)
                assertTrue(seen.last().mediaReady)
                assertNull(seen.last().track)
                val idle = seen.size
                core.pcMedia.write("now", PcMedia.Now("Song", "Artist", "Album", "App", playing = true, timeline = null))
                settle()
                assertEquals("a plain getter change alone does not redraw", idle, seen.size)
                core.version.value++
                settle()
                assertEquals("Song", seen.last().track?.title)
                assertEquals("Pause", DeskActions.toggleLabel(seen.last().track))
                core.link.write("state", "idle")
                core.version.value++
                settle()
                assertFalse(seen.last().connected)
                assertFalse(seen.last().mediaReady)
                assertNull(seen.last().track)
                assertNull(seen.last().host)
            }
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // White is only about 2:1 on the green, orange and teal accents: the icon must pick a
    // foreground that stays readable on every selectable accent.
    @Test fun theAccentIconStaysReadableOnEverySelectableAccent() {
        for (accent in Look.ACCENTS) {
            val fill = Color(accent)
            val ratio = contrast(DeskActions.onAccent(fill), fill)
            assertTrue("accent ${accent.toString(16)} is $ratio:1", ratio >= 3.0)
        }
    }

    // Touchpad, Files and Open Deck are the same Material button: one colour for their labels, the
    // scheme's own pair for primary. A label is small text: every accent needs 4.5:1.
    @Test fun theButtonLabelsShareOneReadableColour() {
        val screen = File(appDir(), "src/main/java/com/twindesk/android/DeskMode.kt").readText()
        assertFalse("a Desk mode button picks its own label colour", screen.contains("buttonColors("))
        for (accent in Look.ACCENTS) for (dark in listOf(false, true)) {
            val scheme = seedScheme(Color(accent), dark)
            val ratio = contrast(scheme.onPrimary, scheme.primary)
            assertTrue("accent ${accent.toString(16)}, dark $dark, is $ratio:1", ratio >= 4.5)
        }
    }

    private fun appDir(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        repeat(8) {
            val current = dir ?: return@repeat
            if (File(current, "proguard-rules.pro").isFile && File(current, "build.gradle.kts").isFile) return current
            dir = current.parentFile
        }
        error("app module not found from ${System.getProperty("user.dir") ?: ""}")
    }
}
