// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A wheel's small steps add up before the phone swipes. InputService.scroll turns a notch into
// density * 60 px, so a slow trackpad's 1/64 notch is 1.875 px on a density-2 screen. Android
// treats a touch no longer than the touch slop (8 dp, 16 px at density 2) as a tap: a list starts
// dragging only past it. The service passes one pixel more than that slop as the floor, and each
// axis keeps whole floor steps: the rest waits.
package com.twindesk.android

object ScrollSteps {
    // send: a whole number of floor steps, 0 while under one. rest: what stays for next time.
    data class Step(val send: Float, val rest: Float)

    // rest: what an earlier event kept on this axis. delta: this event's pixels.
    // floor: the scaled touch slop in pixels.
    fun take(rest: Float, delta: Float, floor: Float): Step {
        val base = if (rest.isFinite()) rest else 0f
        if (!delta.isFinite()) return Step(0f, base)
        val total = base + delta
        if (!total.isFinite()) return Step(0f, base)
        if (!floor.isFinite() || floor <= 0f) return Step(0f, total)
        // Truncate toward zero, so the other way keeps its own remainder.
        val steps = (total / floor).toInt()
        if (steps == 0) return Step(0f, total)
        val send = steps * floor
        return Step(send, total - send)
    }
}
