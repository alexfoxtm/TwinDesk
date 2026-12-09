package com.twindesk.android

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test

// The computer's keys on the phone with no editable field: Space / Enter tap and the arrows swipe
// at the shown arrow, else the last touch (GameKeys.kt, InputService.key).
class GameKeysTest {
    private val density = 2f
    private val w = 1080
    private val h = 2400
    private val swipe = 2f * GameKeys.SWIPE_DP // 120 px at density 2

    private fun plan(code: Int, editable: Boolean = false, x: Float? = 500f, y: Float? = 900f, meta: Int = 0) =
        GameKeys.plan(code, meta, editable, x, y, density, w, h)

    @Test fun systemKeysStayGlobalActionsWithOrWithoutAFieldOrPointer() {
        for (code in listOf(KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_HOME,
            KeyEvent.KEYCODE_APP_SWITCH, KeyEvent.KEYCODE_NOTIFICATION, KeyEvent.KEYCODE_ALL_APPS)) {
            assertEquals(KeyPlan.Global, plan(code, editable = true))
            assertEquals(KeyPlan.Global, plan(code, editable = false))
            assertEquals(KeyPlan.Global, plan(code, x = null, y = null))
        }
    }

    @Test fun aFocusedEditableFieldKeepsTyping() {
        for (code in listOf(KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER,
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_DEL)) {
            assertEquals(KeyPlan.Typing, plan(code, editable = true))
            assertEquals(KeyPlan.Typing, plan(code, editable = true, x = null, y = null))
        }
        assertEquals(KeyPlan.Typing, plan(KeyEvent.KEYCODE_V, editable = true, meta = KeyEvent.META_CTRL_ON))
    }

    @Test fun spaceAndEnterTapAtTheLastPointer() {
        for (code in listOf(KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER)) {
            assertEquals(KeyPlan.Tap(500f, 900f, GameKeys.TAP_MS), plan(code))
        }
        assertEquals(40L, GameKeys.TAP_MS)
    }

    @Test fun arrowsSwipeSixtyDpFromTheLastPointer() {
        assertEquals(KeyPlan.Swipe(500f, 900f, 500f, 900f - swipe, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_UP))
        assertEquals(KeyPlan.Swipe(500f, 900f, 500f, 900f + swipe, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_DOWN))
        assertEquals(KeyPlan.Swipe(500f, 900f, 500f - swipe, 900f, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_LEFT))
        assertEquals(KeyPlan.Swipe(500f, 900f, 500f + swipe, 900f, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_RIGHT))
    }

    @Test fun aSwipeStaysInsideTheScreen() {
        assertEquals(KeyPlan.Swipe(50f, 900f, 1f, 900f, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_LEFT, x = 50f))
        assertEquals(KeyPlan.Swipe(500f, 2350f, 500f, h - 1f, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_DOWN, y = 2350f))
        // Already at the edge: no room, so nothing.
        assertEquals(KeyPlan.Ignore, plan(KeyEvent.KEYCODE_DPAD_UP, y = 1f))
        assertEquals(KeyPlan.Ignore, plan(KeyEvent.KEYCODE_DPAD_RIGHT, x = w - 1f))
    }

    @Test fun noPointerYetMeansNoTapAtZeroZero() {
        for (code in listOf(KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_RIGHT)) {
            assertEquals(KeyPlan.Ignore, plan(code, x = null, y = null))
            assertEquals(KeyPlan.Ignore, plan(code, x = Float.NaN, y = 900f))
        }
    }

    // Click at A, move the shown arrow to B with the button up (hover never reaches phone.in): B wins.
    @Test fun theShownArrowWinsOverTheLastTouch() {
        assertEquals(800f to 1500f, GameKeys.anchor(800f, 1500f, 100f, 200f))
        val at = GameKeys.anchor(800f, 1500f, 100f, 200f)!!
        assertEquals(KeyPlan.Tap(800f, 1500f, GameKeys.TAP_MS), plan(KeyEvent.KEYCODE_SPACE, x = at.first, y = at.second))
        assertEquals(KeyPlan.Swipe(800f, 1500f, 800f, 1500f - swipe, GameKeys.SWIPE_MS), plan(KeyEvent.KEYCODE_DPAD_UP, x = at.first, y = at.second))
        // Shown with no touch yet: still the arrow.
        assertEquals(800f to 1500f, GameKeys.anchor(800f, 1500f, null, null))
    }

    @Test fun noArrowShownFallsBackToTheLastTouch() {
        assertEquals(100f to 200f, GameKeys.anchor(null, null, 100f, 200f))
        assertEquals(100f to 200f, GameKeys.anchor(Float.NaN, 1500f, 100f, 200f))
        val at = GameKeys.anchor(null, null, 100f, 200f)!!
        assertEquals(KeyPlan.Tap(100f, 200f, GameKeys.TAP_MS), plan(KeyEvent.KEYCODE_ENTER, x = at.first, y = at.second))
    }

    @Test fun neitherArrowNorTouchIsNothing() {
        assertEquals(null, GameKeys.anchor(null, null, null, null))
        assertEquals(null, GameKeys.anchor(null, null, Float.NaN, 200f))
        val at = GameKeys.anchor(null, null, null, null)
        assertEquals(KeyPlan.Ignore, plan(KeyEvent.KEYCODE_SPACE, x = at?.first, y = at?.second))
        assertEquals(KeyPlan.Ignore, plan(KeyEvent.KEYCODE_DPAD_LEFT, x = at?.first, y = at?.second))
    }

    @Test fun otherKeysAndCtrlChordsDoNothingWithoutAField() {
        for (code in listOf(KeyEvent.KEYCODE_W, KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_TAB, KeyEvent.KEYCODE_1)) {
            assertEquals(KeyPlan.Ignore, plan(code))
        }
        for (code in listOf(KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_C, KeyEvent.KEYCODE_X, KeyEvent.KEYCODE_V, KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_DPAD_UP)) {
            assertEquals(KeyPlan.Ignore, plan(code, meta = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON))
        }
    }
}
