// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Play one at a time (the computer's Audio setting, sent as phone.media.ctl {solo: true}): which of the
// phone's other media sessions to pause before TwinDesk plays the one it shows (NowPlaying.kt). Pure,
// so a JVM test calls it without MediaSessionManager. A player started in its own app never comes here.
package com.twindesk.android

import android.media.session.PlaybackState

object PlayOne {
    // One media session as this choice sees it: its id (the session token in the app), app and state.
    data class Session<K>(val id: K, val pkg: String, val state: Int?)

    // Counted as playing the way NowPlaying.send() counts it.
    fun playing(state: Int?) = state == PlaybackState.STATE_PLAYING || state == PlaybackState.STATE_BUFFERING

    // Whether the command TwinDesk got will start playback of the target (state: the target's).
    // Matches NowPlaying.control(): toggle plays unless the target is STATE_PLAYING.
    fun willPlay(a: String, state: Int?) = a == "play" || (a == "toggle" && state != PlaybackState.STATE_PLAYING)

    // The sessions to pause first: none unless solo is on and the command will play; never the target,
    // never this app's own (the computer's sound playing here), only the ones playing now.
    fun <K> toPause(solo: Boolean, willPlay: Boolean, target: K?, ownPkg: String, all: List<Session<K>>): List<K> {
        if (!solo || !willPlay || target == null) return emptyList()
        return all.filter { it.id != target && it.pkg != ownPkg && playing(it.state) }.map { it.id }
    }
}
