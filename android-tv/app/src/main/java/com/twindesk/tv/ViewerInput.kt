// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who owns the remote's keys in the viewer (ViewerActivity): the bar while it is open, the picture
// otherwise. The WebView is never focusable here, so the Activity always receives the key, and this
// decides whether the bar or the picture side uses it.
//
// A key that opens or closes the bar owns its whole sequence: the repeats and the key-up go with the
// down that changed the bar. Otherwise one OK press would open the bar and then click its first
// button on the key-up, and one held Back would hide the bar and then close the picture.
package com.twindesk.tv

internal class ViewerInput(private val menuKeys: Set<Int>, private val backKey: Int) {
    var barShown = false
        private set

    // The key whose down changed the bar: its repeats and up are ours until it comes up.
    private var holding: Int? = null

    // true: this side used the key (do not pass it on). false: the focused view or the Activity gets it.
    fun key(down: Boolean, code: Int, repeat: Int): Boolean {
        val held = holding
        if (held != null) {
            if (code != held) return false
            if (down) return true // a repeat (or a second down) of the key we are holding
            holding = null
            return true
        }
        if (!down) return false
        if (!barShown && code in menuKeys) {
            barShown = true
            holding = code
            return true
        }
        if (barShown && code == backKey) {
            barShown = false
            holding = code
            return true
        }
        return false
    }

    // A bar button was picked (Mirror, Extend, Stop sharing): the bar closes with it.
    fun barAction() {
        barShown = false
        holding = null
    }

    // The window lost focus: a sequence cut in half must not swallow the next key when focus returns.
    fun focusLost() {
        holding = null
    }
}

// Whether a posted attach (ViewerActivity.onStart) may still run. Its WebView is only touched when
// the viewer is started, the WebView is open (destroy sets closed), and the post is the latest one
// asked for: onStop and onDestroy move the generation on, so a late post does nothing.
internal object ViewerAttach {
    fun mayAttach(started: Boolean, closed: Boolean, asked: Int, latest: Int): Boolean =
        started && !closed && asked == latest

    // Whether a page callback (WebHost's send or move) may act on the session. Only the host the
    // viewer is actually attached to may, not once its WebView closed, and only in the generation
    // of the offer it is playing: the JS API carries no generation for these, so WebHost captures
    // the generation of the offer it delivered when the callback arrives. Re-attaching the same
    // WebView moves the session's generation on (detach, then the new offer), so a callback from
    // the old attachment's offer is refused even though the host is attached again.
    fun mayServe(attachedHost: Boolean, closed: Boolean, generation: Int, latest: Int): Boolean =
        attachedHost && !closed && generation == latest

    // Whether a page callback (WebHost's videoState or detail) may publish to the session. Only the
    // host the viewer is actually attached to may, and only in the generation of the offer it is
    // playing: detach moves the generation on, so a detached host's late callback publishes nothing,
    // and after a restart the old generation's publishes nothing either.
    fun mayPublish(attachedHost: Boolean, closed: Boolean, generation: Int, latest: Int): Boolean =
        attachedHost && !closed && generation == latest

    // The session ended (Forget, or a refused token): the attached page's generation moves on at
    // once, so its input and publishes are refused until a new offer arrives, not at that offer.
    fun afterSessionEnd(latest: Int): Int = latest + 1
}

// Which session a file picker's result belongs to: the computer and pairing that opened it. A result
// that comes back after Forget, after a new pairing, or after the link dropped is dropped, never sent
// to whatever is connected now.
internal object PickerOwner {
    fun key(host: Host?): String? = host?.let { "${it.id}:${it.token}" }

    fun maySend(openedFor: String?, current: String?, connected: Boolean): Boolean =
        connected && openedFor != null && openedFor == current
}
