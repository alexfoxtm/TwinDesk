// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Play one at a time (PlayOne.kt): which sessions a Play with solo pauses first.
package com.twindesk.android

import android.media.session.PlaybackState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayOneTest {
    private val own = "io.github.alexfoxtm.twindesk"
    private val target = PlayOne.Session("t", "com.example.music", PlaybackState.STATE_PAUSED)
    private val all = listOf(
        target,
        PlayOne.Session("own", own, PlaybackState.STATE_PLAYING),
        PlayOne.Session("video", "com.example.video", PlaybackState.STATE_PLAYING),
        PlayOne.Session("pod", "com.example.pod", PlaybackState.STATE_BUFFERING),
        PlayOne.Session("paused", "com.example.radio", PlaybackState.STATE_PAUSED),
        PlayOne.Session("stopped", "com.example.book", PlaybackState.STATE_STOPPED),
        PlayOne.Session("none", "com.example.idle", null),
    )

    @Test fun soloOffPausesNothing() {
        assertEquals(emptyList<String>(), PlayOne.toPause(false, true, "t", own, all))
    }

    @Test fun aCommandThatWillNotPlayPausesNothing() {
        assertEquals(emptyList<String>(), PlayOne.toPause(true, false, "t", own, all))
    }

    @Test fun noTargetPausesNothing() {
        assertEquals(emptyList<String>(), PlayOne.toPause(true, true, null, own, all))
    }

    @Test fun onlyOtherPlayingSessionsAreReturned() {
        assertEquals(listOf("video", "pod"), PlayOne.toPause(true, true, "t", own, all))
    }

    @Test fun theTargetIsNeverReturnedEvenWhilePlaying() {
        val playingTarget = listOf(PlayOne.Session("t", "com.example.music", PlaybackState.STATE_PLAYING)) + all.drop(1)
        assertFalse(PlayOne.toPause(true, true, "t", own, playingTarget).contains("t"))
    }

    @Test fun thisAppsOwnPackageIsNeverReturned() {
        val ownOnly = listOf(target, PlayOne.Session("own2", own, PlaybackState.STATE_BUFFERING), PlayOne.Session("own", own, PlaybackState.STATE_PLAYING))
        assertEquals(emptyList<String>(), PlayOne.toPause(true, true, "t", own, ownOnly))
    }

    @Test fun aPausedSessionIsNotReturned() {
        val r = PlayOne.toPause(true, true, "t", own, all)
        assertFalse(r.contains("paused"))
        assertFalse(r.contains("stopped"))
        assertFalse(r.contains("none"))
    }

    // The computer sends solo with every toggle (buffering and playing both reach it as playing:true).
    // A toggle while the target buffers plays, so the other buffering session pauses, not the target.
    @Test fun toggleWhileBufferingPausesTheOtherBufferingSession() {
        val both = listOf(
            PlayOne.Session("t", "com.example.music", PlaybackState.STATE_BUFFERING),
            PlayOne.Session("other", "com.example.video", PlaybackState.STATE_BUFFERING),
        )
        val willPlay = PlayOne.willPlay("toggle", PlaybackState.STATE_BUFFERING)
        assertTrue(willPlay)
        assertEquals(listOf("other"), PlayOne.toPause(true, willPlay, "t", own, both))
    }

    // A toggle while the target is STATE_PLAYING pauses it, and nobody else.
    @Test fun toggleWhilePlayingPausesNothingElse() {
        val both = listOf(
            PlayOne.Session("t", "com.example.music", PlaybackState.STATE_PLAYING),
            PlayOne.Session("other", "com.example.video", PlaybackState.STATE_BUFFERING),
        )
        val willPlay = PlayOne.willPlay("toggle", PlaybackState.STATE_PLAYING)
        assertFalse(willPlay)
        assertEquals(emptyList<String>(), PlayOne.toPause(true, willPlay, "t", own, both))
    }

    @Test fun willPlayMatchesTheToggle() {
        assertTrue(PlayOne.willPlay("play", PlaybackState.STATE_PLAYING))
        assertTrue(PlayOne.willPlay("toggle", PlaybackState.STATE_PAUSED))
        assertTrue(PlayOne.willPlay("toggle", null))
        assertFalse(PlayOne.willPlay("toggle", PlaybackState.STATE_PLAYING))
        for (a in listOf("pause", "next", "prev", "seek", "")) assertFalse(a, PlayOne.willPlay(a, PlaybackState.STATE_PAUSED))
    }
}
