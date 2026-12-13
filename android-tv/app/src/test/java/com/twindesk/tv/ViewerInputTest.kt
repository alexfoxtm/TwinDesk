// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The viewer's input owner (ViewerInput, used by ViewerActivity): which side of the viewer gets a remote
// key, and what a key that changes the bar owns. Four cases: cancel (Back), focus loss, a channel
// switch (a bar button), and repeated input stopped.
package com.twindesk.tv

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test

class ViewerInputTest {
    private val menu = setOf(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_UP)

    private class Step(
        val label: String,
        val down: Boolean? = null,
        val code: Int = 0,
        val repeat: Int = 0,
        val call: String? = null, // focusLost | barAction
        val used: Boolean? = null,
        val bar: Boolean,
    )

    private class Case(val name: String, val what: String, val steps: List<Step>)

    private fun key(label: String, code: Int, down: Boolean, used: Boolean, bar: Boolean, repeat: Int = 0) =
        Step(label, down = down, code = code, repeat = repeat, used = used, bar = bar)

    private fun call(label: String, call: String, bar: Boolean) = Step(label, call = call, bar = bar)

    private val cases = listOf(
        Case("cancel", "Back closes the bar, and only the next Back closes the picture", listOf(
            key("OK opens the bar", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = true, bar = true),
            key("OK up", KeyEvent.KEYCODE_DPAD_CENTER, down = false, used = true, bar = true),
            key("Back closes the bar", KeyEvent.KEYCODE_BACK, down = true, used = true, bar = false),
            key("Back repeat stays with the closed bar", KeyEvent.KEYCODE_BACK, down = true, used = true, bar = false, repeat = 1),
            key("Back repeat stays with the closed bar", KeyEvent.KEYCODE_BACK, down = true, used = true, bar = false, repeat = 2),
            key("Back up stays with the closed bar", KeyEvent.KEYCODE_BACK, down = false, used = true, bar = false),
            key("a new Back is the picture's (it closes the viewer)", KeyEvent.KEYCODE_BACK, down = true, used = false, bar = false),
        )),
        Case("focus loss", "another window drops a half-sent sequence but keeps the bar", listOf(
            key("OK opens the bar", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = true, bar = true),
            call("the window loses focus", "focusLost", bar = true),
            key("the OK up is not swallowed", KeyEvent.KEYCODE_DPAD_CENTER, down = false, used = false, bar = true),
            key("the next OK reaches the bar's button", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = false, bar = true),
        )),
        Case("channel switch", "a bar button closes the bar, and the picture owns the keys after it", listOf(
            key("Up opens the bar", KeyEvent.KEYCODE_DPAD_UP, down = true, used = true, bar = true),
            key("Up up", KeyEvent.KEYCODE_DPAD_UP, down = false, used = true, bar = true),
            call("Mirror or Extend is picked", "barAction", bar = false),
            key("the next Left is the picture's", KeyEvent.KEYCODE_DPAD_LEFT, down = true, used = false, bar = false),
        )),
        Case("repeated input stopped", "holding the key that opened the bar does not act again", listOf(
            key("OK opens the bar", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = true, bar = true),
            key("OK repeat is swallowed", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = true, bar = true, repeat = 1),
            key("OK repeat is swallowed", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = true, bar = true, repeat = 2),
            key("OK up is swallowed", KeyEvent.KEYCODE_DPAD_CENTER, down = false, used = true, bar = true),
            key("a fresh OK reaches the bar's button", KeyEvent.KEYCODE_DPAD_CENTER, down = true, used = false, bar = true),
        )),
    )

    @Test
    fun inputOwner() {
        for (c in cases) {
            val input = ViewerInput(menu, KeyEvent.KEYCODE_BACK)
            for (s in c.steps) {
                when (s.call) {
                    "focusLost" -> input.focusLost()
                    "barAction" -> input.barAction()
                    else -> assertEquals("${c.name} (${c.what}): ${s.label} used", s.used, input.key(s.down!!, s.code, s.repeat))
                }
                assertEquals("${c.name} (${c.what}): ${s.label} bar", s.bar, input.barShown)
            }
        }
    }
}
