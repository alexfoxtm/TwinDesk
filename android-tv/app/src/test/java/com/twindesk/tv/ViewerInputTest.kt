// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The viewer's pure policies (ViewerInput and ViewerAttach, used by ViewerActivity): which side of the
// viewer gets a remote key, what a key that changes the bar owns, whether a posted attach may still
// touch the WebView, whether a page callback may act on the session, and whether one may publish its
// playing state. Four input cases: cancel (Back), focus loss, a channel switch (a bar button), and
// repeated input stopped. The attach, serve and publish tables add the closed-WebView, late, and
// detached cases.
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

    // A posted attach (ViewerActivity.onStart): may it touch the WebView and the session?
    private class Attach(val name: String, val started: Boolean, val closed: Boolean, val asked: Int, val latest: Int, val may: Boolean)

    private val attachCases = listOf(
        Attach("the viewer is on screen and its WebView is open", started = true, closed = false, asked = 1, latest = 1, may = true),
        Attach("the WebView was closed first", started = true, closed = true, asked = 1, latest = 1, may = false),
        Attach("the viewer stopped first", started = false, closed = false, asked = 1, latest = 1, may = false),
        Attach("a newer onStart replaced the post", started = true, closed = false, asked = 1, latest = 2, may = false),
        Attach("stopped and started again: the newest post may", started = true, closed = false, asked = 2, latest = 2, may = true),
    )

    @Test
    fun attachPolicy() {
        for (c in attachCases) {
            assertEquals(c.name, c.may, ViewerAttach.mayAttach(c.started, c.closed, c.asked, c.latest))
        }
    }

    // A page callback (WebHost's send, move or detail): may it act on the session?
    private class Serve(val callback: String, val name: String, val attachedHost: Boolean, val closed: Boolean, val generation: Int = 0, val latest: Int = 0, val may: Boolean)

    private val serveCases = listOf(
        Serve("send", "the viewer is attached to that host", attachedHost = true, closed = false, may = true),
        Serve("send", "the host was detached first", attachedHost = false, closed = false, may = false),
        Serve("send", "the WebView was closed first", attachedHost = true, closed = true, may = false),
        Serve("move", "the viewer is attached to that host", attachedHost = true, closed = false, may = true),
        Serve("move", "the host was detached first", attachedHost = false, closed = false, may = false),
        Serve("move", "the WebView was closed first", attachedHost = true, closed = true, may = false),
        Serve("send", "stale offer after the same WebView re-attached", attachedHost = true, closed = false, generation = 7, latest = 8, may = false),
        Serve("move", "stale offer after the same WebView re-attached", attachedHost = true, closed = false, generation = 7, latest = 8, may = false),
        Serve("send", "current offer after re-attach", attachedHost = true, closed = false, generation = 9, latest = 9, may = true),
        Serve("move", "current offer after re-attach", attachedHost = true, closed = false, generation = 9, latest = 9, may = true),
        Serve("send", "detached, its offer generation is current", attachedHost = false, closed = false, generation = 9, latest = 9, may = false),
        Serve("move", "detached, its offer generation is current", attachedHost = false, closed = false, generation = 9, latest = 9, may = false),
        Serve("detail", "the viewer is attached to that host and its offer is current", attachedHost = true, closed = false, generation = 7, latest = 7, may = true),
        Serve("detail", "the host was detached first", attachedHost = false, closed = false, generation = 7, latest = 7, may = false),
        Serve("detail", "a late callback from the generation before the restart", attachedHost = true, closed = false, generation = 7, latest = 8, may = false),
        Serve("detail", "the WebView was closed first", attachedHost = true, closed = true, generation = 7, latest = 7, may = false),
    )

    @Test
    fun servePolicy() {
        for (c in serveCases) {
            val may = if (c.callback == "detail") ViewerAttach.mayPublish(c.attachedHost, c.closed, c.generation, c.latest)
            else ViewerAttach.mayServe(c.attachedHost, c.closed, c.generation, c.latest)
            assertEquals("${c.callback}: ${c.name}", c.may, may)
        }
    }

    // A page callback (WebHost's videoState): may it publish its playing state to the session?
    private class Publish(val name: String, val attachedHost: Boolean, val closed: Boolean, val generation: Int, val latest: Int, val may: Boolean)

    private val publishCases = listOf(
        Publish("the viewer is attached to that host and its offer is current", attachedHost = true, closed = false, generation = 7, latest = 7, may = true),
        Publish("the host was detached first", attachedHost = false, closed = false, generation = 7, latest = 7, may = false),
        Publish("a late callback from the generation before the restart", attachedHost = true, closed = false, generation = 7, latest = 8, may = false),
        Publish("the WebView was closed first", attachedHost = true, closed = true, generation = 7, latest = 7, may = false),
    )

    @Test
    fun publishPolicy() {
        for (c in publishCases) {
            assertEquals(c.name, c.may, ViewerAttach.mayPublish(c.attachedHost, c.closed, c.generation, c.latest))
        }
    }

    // The session ended (Forget or a refused token): the old offer's input and publishes stop at once.
    @Test
    fun sessionEndMovesTheGenerationOn() {
        val latest = ViewerAttach.afterSessionEnd(7)
        assertEquals(8, latest)
        assertEquals(false, ViewerAttach.mayServe(attachedHost = true, closed = false, generation = 7, latest = latest))
        assertEquals(false, ViewerAttach.mayPublish(attachedHost = true, closed = false, generation = 7, latest = latest))
    }

    // A file picker's result belongs to the computer and pairing that opened it.
    @Test
    fun pickerOwner() {
        val a = Host("pc-1", "Mac", "mac", "10.0.0.2", 47800, "fp", "tok-a")
        val rePaired = a.copy(token = "tok-b")
        val other = Host("pc-2", "Other", "mac", "10.0.0.3", 47800, "fp", "tok-c")
        val opened = PickerOwner.key(a)
        assertEquals(true, PickerOwner.maySend(opened, PickerOwner.key(a), connected = true))
        assertEquals(false, PickerOwner.maySend(opened, PickerOwner.key(rePaired), connected = true))
        assertEquals(false, PickerOwner.maySend(opened, PickerOwner.key(other), connected = true))
        assertEquals(false, PickerOwner.maySend(opened, PickerOwner.key(a), connected = false))
        assertEquals(false, PickerOwner.maySend(null, PickerOwner.key(a), connected = true))
    }
}
