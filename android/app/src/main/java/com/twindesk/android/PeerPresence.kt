// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Connect with Android says about a phone beyond its name: a session now, one that just left,
// one not heard for a while, or a saved pairing not used for months. Every line comes from data the
// app already keeps (the session, Discovery's beacon time, the saved pairing's last welcome), so a
// stale row reads as old instead of looking as ready as a live one.
//
// A pairing does not expire on its own: its token works until Forget. So an old one is shown with
// its age, never called "offline" or "expired".
package com.twindesk.android

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable

// What one row knows about one phone.
internal data class PeerMark(
    val connected: Boolean = false,
    val paired: Boolean = false,
    val lastSeen: Long = 0L, // a beacon now, or the saved pairing's last welcome
    val endedAt: Long = 0L,  // when this run's session with it ended (Peer.endedAt)
)

internal enum class PeerPresence { Live, Recent, Stale, Dormant }

// "Just now" lasts this long: a beacon or a session that ended inside it is still current.
internal const val PEER_RECENT_MS = 2 * 60 * 1000L
// A saved pairing not used for this long reads as dormant. It is not expired: Connect stays.
internal const val PEER_DORMANT_MS = 30L * 24 * 60 * 60 * 1000

// The session first (it is the strongest fact), then a session that just ended, then the saved
// pairing's age. A stamp in the future (a clock that moved back) is not an age either.
internal fun peerPresence(mark: PeerMark, now: Long): PeerPresence = when {
    mark.connected -> PeerPresence.Live
    mark.endedAt > 0 && now - mark.endedAt in 0..PEER_RECENT_MS -> PeerPresence.Recent
    mark.paired && (mark.lastSeen <= 0 || now - mark.lastSeen > PEER_DORMANT_MS) -> PeerPresence.Dormant
    mark.lastSeen > 0 && now - mark.lastSeen <= PEER_RECENT_MS -> PeerPresence.Recent
    else -> PeerPresence.Stale
}

// The second line's extra words, or "" when the base hint already says it all.
internal fun peerFreshness(mark: PeerMark, now: Long): String = when (peerPresence(mark, now)) {
    PeerPresence.Live -> ""
    PeerPresence.Recent -> if (mark.endedAt > 0 && now - mark.endedAt in 0..PEER_RECENT_MS) tr("Disconnected just now") else ""
    PeerPresence.Stale, PeerPresence.Dormant ->
        if (mark.lastSeen <= 0) tr("Not seen yet") else tr("Last seen {ago}", "ago" to peerSeenAgo(mark.lastSeen, now))
}

// "just now", "5 min ago", "3 h ago", "1 day ago", "40 days ago".
internal fun peerSeenAgo(lastSeen: Long, now: Long): String {
    val minutes = (now - lastSeen).coerceAtLeast(0) / 60_000
    return when {
        minutes < 1 -> tr("just now")
        minutes < 60 -> tr("{count} min ago", "count" to minutes)
        minutes < 24 * 60 -> tr("{count} h ago", "count" to minutes / 60)
        minutes < 2 * 24 * 60 -> tr("1 day ago")
        else -> tr("{count} days ago", "count" to minutes / (24 * 60))
    }
}

// One phone in Connect with Android: its name, how it stands now, and its controls.
@Composable
internal fun PeerMarkRow(name: String, baseHint: String, mark: PeerMark, now: Long, first: Boolean = false, controls: @Composable RowScope.() -> Unit = {}) {
    val hint = listOf(baseHint, peerFreshness(mark, now)).filter { it.isNotEmpty() }.joinToString(" · ")
    MacRow(name, hint, first, controls = controls)
}
