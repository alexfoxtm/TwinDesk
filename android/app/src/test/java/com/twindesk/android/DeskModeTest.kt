package com.twindesk.android

import android.app.Activity
import android.content.Intent
import android.view.WindowManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class DeskModeTest {
    private fun awake(activity: Activity) =
        activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0

    private fun source(relative: String): String {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val file = File(dir, relative)
            if (file.isFile) return file.readText()
            dir = dir.parentFile
        }
        throw AssertionError("$relative not found")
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

    @Test fun deckOpensInThisTaskSoBackReturnsToDeskMode() {
        val intent = deckIntent(RuntimeEnvironment.getApplication())
        assertEquals(DeckActivity::class.java.name, intent.component?.className)
        assertEquals(0, intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    // The screen itself: the transport is drawn for a connected computer with Media on, not only
    // while a track exists, and every tap re-checks that same computer before it sends.
    @Test fun deskMediaControlsDoNotWaitForATrack() {
        val src = source("src/main/java/com/twindesk/android/DeskMode.kt")
        assertFalse("the media transport is not gated on a track", src.contains("if (playing != null)"))
        assertEquals("each transport tap re-checks the computer", 4, Regex("""DeskActions\.mediaAllowed\(""").findAll(src).count())
        assertTrue("a Deck tap re-checks the computer", src.contains("DeskActions.deckAllowed("))
        assertTrue("the Deck opens in this task", src.contains("deckIntent(context)"))
    }
}
