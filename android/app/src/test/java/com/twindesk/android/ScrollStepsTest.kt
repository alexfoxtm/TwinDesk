package com.twindesk.android

import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// A slow trackpad's wheel steps on the phone (ScrollSteps, InputService.scroll): each axis keeps
// whole floor swipes, so a series of 1.875 px steps moves while one step alone does not.
class ScrollStepsTest {
    private val nudge = 1.875f // 1/64 notch at density 2 (density * 60 px a notch)
    private val slop = 16f // 8 dp at density 2
    private val floor = slop + 1f // a list starts dragging only past the slop

    @Test fun oneNudgeUnderTheFloorDoesNotSwipe() {
        val step = ScrollSteps.take(0f, nudge, floor)
        assertEquals(0f, step.send, 0f)
        assertEquals(nudge, step.rest, 0f)
    }

    @Test fun severalNudgesSendOneSwipePastTheSlopAndKeepTheRest() {
        var rest = 0f
        var swipes = 0
        var moved = 0f
        repeat(10) {
            val step = ScrollSteps.take(rest, nudge, floor)
            rest = step.rest
            if (step.send != 0f) { swipes++; moved += step.send }
        }
        assertEquals(1, swipes)
        assertEquals(floor, moved, 0f) // 10 * 1.875 = 18.75 px in, a 17 px swipe
        assertEquals(1.75f, rest, 1e-6f)
        assertTrue(moved > slop)
    }

    @Test fun aMoveEqualToTheSlopDoesNotSwipe() {
        val atSlop = ScrollSteps.take(0f, slop, floor)
        assertEquals(0f, atSlop.send, 0f)
        assertEquals(slop, atSlop.rest, 0f)
        val past = ScrollSteps.take(0f, floor, floor)
        assertEquals(floor, past.send, 0f)
        assertEquals(0f, past.rest, 0f)
    }

    @Test fun aBiggerStepKeepsWhatIsLeft() {
        val step = ScrollSteps.take(0f, 50f, floor)
        assertEquals(34f, step.send, 0f)
        assertEquals(16f, step.rest, 0f)
    }

    @Test fun theOtherWayKeepsItsOwnRemainder() {
        val first = ScrollSteps.take(0f, -nudge, floor)
        assertEquals(0f, first.send, 0f)
        var rest = first.rest
        var send = 0f
        repeat(9) {
            val step = ScrollSteps.take(rest, -nudge, floor)
            rest = step.rest
            send += step.send
        }
        assertEquals(-floor, send, 0f)
        assertEquals(-1.75f, rest, 1e-6f)
    }

    @Test fun aMissingFloorSendsNothing() {
        for (bad in listOf(0f, -16f, Float.NaN, Float.POSITIVE_INFINITY)) {
            val step = ScrollSteps.take(0f, 100f, bad)
            assertEquals(0f, step.send, 0f)
            assertEquals(100f, step.rest, 0f)
        }
    }

    @Test fun sentAndKeptPixelsAddUp() {
        var rest = 0f
        var sent = 0f
        var input = 0f
        for (d in listOf(nudge, nudge, 0.5f, -3.2f, 7f, -0.1f)) {
            val step = ScrollSteps.take(rest, d, floor)
            rest = step.rest
            sent += step.send
            input += d
            assertEquals(input, sent + rest, 1e-3f)
            assertTrue(step.send == 0f || abs(step.send) >= floor)
        }
    }

    // The pure function above would still pass if Input.kt stopped calling it: fail on the call.
    @Test fun inputScrollPassesTheFloorAndStrokesTheSteps() {
        val input = source("src/main/java/com/twindesk/android/Input.kt")
        assertTrue(input.contains("val slop = ViewConfiguration.get(this).scaledTouchSlop.toFloat()"))
        assertTrue(input.contains("val floor = slop + 1f"))
        assertTrue(input.contains("ScrollSteps.take(scrollH, (h * px).toFloat(), floor)"))
        assertTrue(input.contains("ScrollSteps.take(scrollV, (v * px).toFloat(), floor)"))
        assertTrue(input.contains("x + sh.send"))
        assertTrue(input.contains("y + sv.send"))
        assertFalse(input.contains("x + h * px"))
    }

    private fun source(relative: String): String {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        repeat(8) {
            val current = dir ?: return@repeat
            val direct = File(current, relative)
            if (direct.isFile) return direct.readText()
            val nested = File(current, "android/app/$relative")
            if (nested.isFile) return nested.readText()
            dir = current.parentFile
        }
        throw AssertionError("no $relative from ${System.getProperty("user.dir")}")
    }
}
