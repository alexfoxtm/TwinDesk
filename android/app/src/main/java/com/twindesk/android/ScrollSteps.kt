// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A wheel's small steps add up before the phone swipes. InputService.scroll turns a notch into
// density * 60 px, so a slow trackpad's 1/64 notch is 1.875 px on a density-2 screen, and
// Accessibility drops a gesture under 2 px on both axes as noise. Each axis keeps whole 2 px
// steps: the rest waits for the next event.
package com.twindesk.android

object ScrollSteps {
    // The noise floor a swipe must clear on at least one axis (what InputService.scroll checked).
    const val FLOOR_PX = 2f

    // send: a whole number of FLOOR_PX steps, 0 while under one. rest: what stays for next time.
    data class Step(val send: Float, val rest: Float)

    // rest: what an earlier event kept on this axis. delta: this event's pixels.
    fun take(rest: Float, delta: Float): Step {
        val base = if (rest.isFinite()) rest else 0f
        if (!delta.isFinite()) return Step(0f, base)
        val total = base + delta
        if (!total.isFinite()) return Step(0f, base)
        // Truncate toward zero, so the other way keeps its own remainder.
        val steps = (total / FLOOR_PX).toInt()
        if (steps == 0) return Step(0f, total)
        val send = steps * FLOOR_PX
        return Step(send, total - send)
    }
}
