package com.twindesk.android

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// A slow trackpad's wheel steps on the phone (ScrollSteps, InputService.scroll): each axis keeps
// whole 2 px swipes, so a series of 1.875 px steps moves while one step alone does not.
class ScrollStepsTest {
    private val nudge = 1.875f // 1/64 notch at density 2 (density * 60 px a notch)

    @Test fun oneNudgeUnderTheFloorDoesNotSwipe() {
        val step = ScrollSteps.take(0f, nudge)
        assertEquals(0f, step.send, 0f)
        assertEquals(nudge, step.rest, 0f)
    }

    @Test fun aSeriesOfNudgesSwipesAndKeepsTheRest() {
        var rest = 0f
        var swipes = 0
        var moved = 0f
        repeat(4) {
            val step = ScrollSteps.take(rest, nudge)
            rest = step.rest
            if (step.send != 0f) { swipes++; moved += step.send }
        }
        assertEquals(3, swipes)
        assertEquals(6f, moved, 0f) // three 2 px swipes
        assertEquals(1.5f, rest, 1e-6f) // 4 * 1.875 px in, 6 px sent
    }

    @Test fun theFloorItselfSwipes() {
        assertEquals(2f, ScrollSteps.take(0f, 2f).send, 0f)
        assertEquals(0f, ScrollSteps.take(0f, 2f).rest, 0f)
        assertEquals(0f, ScrollSteps.take(0f, 1.999f).send, 0f)
        assertEquals(1.999f, ScrollSteps.take(0f, 1.999f).rest, 0f)
    }

    @Test fun theOtherWayKeepsItsOwnRemainder() {
        val first = ScrollSteps.take(0f, -nudge)
        assertEquals(0f, first.send, 0f)
        val second = ScrollSteps.take(first.rest, -nudge)
        assertEquals(-2f, second.send, 0f)
        assertEquals(-1.75f, second.rest, 1e-6f)
    }

    @Test fun sentAndKeptPixelsAddUp() {
        var rest = 0f
        var sent = 0f
        var input = 0f
        for (d in listOf(nudge, nudge, 0.5f, -3.2f, 7f, -0.1f)) {
            val step = ScrollSteps.take(rest, d)
            rest = step.rest
            sent += step.send
            input += d
            assertEquals(input, sent + rest, 1e-3f)
            assertTrue(step.send == 0f || abs(step.send) >= ScrollSteps.FLOOR_PX)
        }
    }
}
