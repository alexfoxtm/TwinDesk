// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on the computer (shared/pcnow.js): on the Media page, and as a media notification here
// (Media › Show in the notification shade) — Android puts it in the shade's media player, with
// Play/Pause, Next, Previous and computer volume. Asked for (pc.media.want) only while one
// of them wants it; the computer reads its player every few seconds while asked, nothing otherwise.
package com.twindesk.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.util.UUID
import kotlin.math.roundToInt

class PcMedia(core: Core) : Feature(core) {
    companion object {
        private const val CH = "pcmedia"
        private const val ID = 20
        private const val VOLUME_DOWN = "volumeDown"
        private const val VOLUME_UP = "volumeUp"
        internal const val TARGET_MS = 5_000L
        internal const val PENDING_MS = 8_000L
    }

    data class Now(
        val title: String,
        val artist: String,
        val album: String,
        val app: String,
        val playing: Boolean,
        val timeline: Timeline?,
    )

    data class Timeline(val position: Double, val duration: Double, val rate: Double, val sampledAt: Long) {
        fun positionAt(at: Long, playing: Boolean): Double =
            (position + if (playing) (at - sampledAt).coerceAtLeast(0L) / 1000.0 * rate else 0.0)
                .coerceAtMost(duration)

        companion object {
            fun from(message: JSONObject): Timeline? {
                val position = message.optDouble("position")
                val duration = message.optDouble("duration")
                if (!position.isFinite() || position < 0 || !duration.isFinite() || duration <= 0 || duration > 9_007_199_254_740.0) return null
                val rate = message.optDouble("rate").takeIf { it.isFinite() && it > 0 && it <= 16 } ?: 1.0
                return Timeline(position.coerceAtMost(duration), duration, rate, SystemClock.elapsedRealtime())
            }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    @Volatile var now: Now? = null; private set
    // The cover, when the computer sends one (a data: URL, only when it changed): the Deck's media widget.
    @Volatile var art: android.graphics.Bitmap? = null; private set
    private var session: MediaSession? = null
    private var notificationId: String? = null
    private var nowConnection: Any? = null
    // The levels sent by the phone's taps, in order (not the baseline they stepped from). The
    // target is the last one while the chain is live, five seconds from the last send. A frame
    // without ask:true. A cached resend always carries ask:true. The session's first reply can
    // also carry ask:true and still have been read; the phone cannot tell them apart, so both are
    // excluded. Only a frame without ask:true reconciles the chain.
    // A hand-set level can match one of our own earlier levels inside the five-second window while
    // the phone is tapped; that costs one step, and raising the computer then needs a hand change
    // to one of our levels two or more steps below the target in the same window.
    private var chainSent: MutableList<Int> = mutableListOf()
    private var chainEchoed = -1
    private var chainSentAt = 0L
    // A tap with no sent level to step from asks for a fresh report instead: its age proves
    // nothing, since the computer can change locally right after any report and stops reporting
    // unless recently asked. The tap applies its waiting steps when that report arrives.
    private var pendingVolume: Int? = null
    private var pendingConnection: Any? = null
    private var pendingAt = 0L
    private var volumeActionsShown = false
    private var asked = false
    @Volatile var pageOpen = false; private set
    private var deskOpen = false

    // Media › Show in the notification shade (on unless switched off).
    val notifOn: Boolean get() = core.store.flag("pcmedia.notif", true)
    fun setNotif(on: Boolean) { core.store.setFlag("pcmedia.notif", on); main.post { want(); show() }; core.changed() }

    // The Media page in front: it shows what plays even with the notification off.
    fun page(open: Boolean) { pageOpen = open; main.post { want() } }

    fun desk(open: Boolean) { main.post { deskOpen = open; want() } }

    private fun want() {
        val w = core.link.connected && (notifOn || pageOpen || deskOpen)
        if (w == asked) return
        asked = w
        if (core.link.connected) core.send(msg(Proto.T.PC_MEDIA_WANT, "on" to w))
        if (!w) { now = null; show(); core.changed() }
    }

    override fun onWelcome(host: Host) { main.post { asked = false; want() } }

    override fun onClosed() {
        main.post {
            asked = false
            now = null
            nowConnection = null
            art = null
            show()
            core.changed()
        }
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.PC_MEDIA) return false
        val n = if (m.optBoolean("none") || m.optString("title").isEmpty()) null
        else Now(m.str("title", 200), m.str("artist", 200), m.str("album", 200), m.str("app", 100), m.optBoolean("playing", true), Timeline.from(m))
        val a: android.graphics.Bitmap? = when {
            n == null -> null
            !m.has("art") -> art // unchanged
            else -> m.optString("art").substringAfter("base64,", "").takeIf { it.isNotEmpty() && it.length < 3_000_000 }?.let {
                runCatching { android.util.Base64.decode(it, android.util.Base64.DEFAULT).let { b -> android.graphics.BitmapFactory.decodeByteArray(b, 0, b.size) } }.getOrNull()
            }
        }
        val connection = core.link.sessionMarker()
        main.post {
            if (core.link.sessionMarker() !== connection) return@post
            if (nowConnection !== connection) {
                releaseSession()
                nowConnection = connection
            }
            now = n
            art = a
            show()
            core.changed()
        }
        return true
    }

    // Transport and volume actions go to the computer. A caller that shows one paired session
    // (Desk mode) passes its captured route, so a transport action is sent only on that exact
    // session; the notification and the phone's volume keys keep the unbound path.
    fun control(a: String, route: Link.TrustedRoute? = null) {
        if (a == VOLUME_DOWN || a == VOLUME_UP) {
            val direction = if (a == VOLUME_UP) 1 else -1
            val connection = nowConnection ?: return
            if (connection !== core.link.sessionMarker()) return
            val now = SystemClock.elapsedRealtime()
            if (chainSent.isNotEmpty() && now - chainSentAt > TARGET_MS) {
                chainSent.clear()
                chainEchoed = -1
            }
            // A quick second tap steps from what was just sent, even before its report arrives.
            val target = if (chainSent.isNotEmpty() && now - chainSentAt <= TARGET_MS) chainSent.last() / 100.0 else null
            if (target != null) {
                val next = nextComputerVolume(target, direction) ?: return
                if (next != target && core.dev.ask("volume", "level" to next, connection = connection)) {
                    chainSent.add(next.percent())
                    chainSentAt = SystemClock.elapsedRealtime()
                }
                return
            }
            rawReportedVolume() ?: return
            // No sent level to chain from, and a report's age proves nothing: the desktop can be
            // lowered locally after any report, including one from three seconds ago. Ask for a fresh
            // report and send nothing until it arrives; a second tap while waiting adds to the steps.
            // An expired waiting tap counts as none: the new tap asks again. Later taps while one
            // waits add steps without extending the deadline, which runs from the first press.
            var waiting = pendingVolume
            if (waiting != null && now - pendingAt > PENDING_MS) {
                waiting = null
                pendingVolume = null
                pendingConnection = null
            }
            if (waiting != null) {
                val steps = waiting + direction
                pendingVolume = steps.takeIf { it != 0 }
                pendingConnection = if (pendingVolume == null) null else connection
                return
            }
            pendingVolume = direction
            pendingConnection = connection
            pendingAt = now
            core.dev.refreshComputer()
            return
        }
        val sent = if (route == null) core.send(msg(Proto.T.PC_MEDIA_CTL, "a" to a))
            else core.link.sendFor(route, msg(Proto.T.PC_MEDIA_CTL, "a" to a))
        if (!sent) return
        // Shown at once (the computer's answer follows in a moment).
        val n = now ?: return
        if (a == "toggle" || a == "play" || a == "pause") main.post {
            if (now !== n) return@post
            val at = SystemClock.elapsedRealtime()
            val timeline = n.timeline?.let { it.copy(position = it.positionAt(at, n.playing), sampledAt = at) }
            now = n.copy(playing = if (a == "toggle") !n.playing else a == "play", timeline = timeline)
            show()
            core.changed()
        }
    }

    private fun reportedVolumeOf(state: JSONObject?): Double? {
        if (now == null || !notifOn || nowConnection !== core.link.sessionMarker()) return null
        val s = state ?: return null
        val level = s.optDouble("volume", -1.0)
        return reportedComputerVolume(core.link.connected, level, s.optJSONObject("can")?.optBoolean("volume", level >= 0))
    }

    private fun rawReportedVolume(): Double? = reportedVolumeOf(core.dev.computer)

    // Apply the waiting taps, one five-point step at a time, to the fresh report.
    private fun steppedComputerVolume(level: Double, steps: Int): Double? {
        var at = level
        var left = steps
        while (left != 0) {
            val direction = if (left > 0) 1 else -1
            at = nextComputerVolume(at, direction) ?: return null
            left -= direction
        }
        return at
    }

    internal fun computerVolumeChanged(state: JSONObject?, read: Boolean) {
        val reported = reportedVolumeOf(state)
        val now = SystemClock.elapsedRealtime()
        if (reported == null) {
            // Losing the level clears the chain and the waiting tap; the next tap asks again.
            // A replay with no level is still the desktop's last real state, so clearing on it
            // is safe.
            chainSent.clear()
            chainEchoed = -1
            pendingVolume = null
            pendingConnection = null
        } else if (!read) {
            // A replay is neither a baseline for a waiting tap nor an echo of a target.
        } else {
            val pending = pendingVolume
            val pendingConn = pendingConnection
            val waiting = pending != null && pendingConn != null &&
                pendingConn === core.link.sessionMarker() && nowConnection === pendingConn
            if (waiting) {
                if (now - pendingAt > PENDING_MS) {
                    // The answer came too late to step from: drop it and send nothing. The frame
                    // then reconciles as if nothing had been waiting.
                    pendingVolume = null
                    pendingConnection = null
                    reconcileChain(reported, now)
                } else {
                    // Apply the waiting taps, one five-point step at a time, to the fresh report.
                    val next = steppedComputerVolume(reported, pending)
                    pendingVolume = null
                    pendingConnection = null
                    if (next != null && next != reported &&
                        core.dev.ask("volume", "level" to next, connection = pendingConn)
                    ) {
                        chainSent.clear()
                        chainEchoed = -1
                        chainSent.add(next.percent())
                        chainSentAt = SystemClock.elapsedRealtime()
                    }
                }
            } else {
                reconcileChain(reported, now)
            }
        }
        // The buttons stay while the computer can do volume: an old report still asks for a fresh
        // one when tapped, so its age is no reason to remove them.
        if (session != null && volumeActionsShown != (rawReportedVolume() != null)) show()
    }

    private fun reconcileChain(reported: Double, now: Long) {
        if (chainSent.isEmpty()) return
        val p = reported.percent()
        if (p == chainSent.last()) {
            // The desktop reached what was sent: the chain's echo.
            chainSent.clear()
            chainEchoed = -1
            return
        }
        val k = chainSent.lastIndexOf(p)
        if (k >= 0 && k < chainSent.size - 1 && k >= chainEchoed) {
            // The late echo of an earlier step of this chain, while the desktop has not reached
            // the later one yet: keep the target.
            chainEchoed = k
            return
        }
        // Anything else clears the chain: a level this chain never sent, the baseline it stepped
        // from, or an echo that runs backwards. The next tap then asks for a fresh reading.
        chainSent.clear()
        chainEchoed = -1
    }

    internal fun notificationVolume(id: String?, action: String) {
        if (id == null || id != notificationId) return
        if (action == VOLUME_DOWN || action == VOLUME_UP) control(action)
    }

    private fun releaseSession() {
        notificationId = null
        chainSent.clear()
        chainEchoed = -1
        pendingVolume = null
        pendingConnection = null
        volumeActionsShown = false
        session?.run { isActive = false; release() }
        session = null
    }

    private fun Double.percent(): Int = (this * 100).roundToInt()

    // ---- the media notification ----

    private fun show() {
        val n = now
        val nm = Notify.nm(core.ctx)
        if (n == null || !notifOn || !core.link.connected) {
            runCatching { nm.cancel(ID) }
            releaseSession()
            return
        }
        val s = session ?: MediaSession(core.ctx, "TwinDesk computer").also { ms ->
            val id = UUID.randomUUID().toString()
            ms.setCallback(object : MediaSession.Callback() {
                override fun onPlay() = control("play")
                override fun onPause() = control("pause")
                override fun onSkipToNext() = control("next")
                override fun onSkipToPrevious() = control("previous")
                override fun onStop() = control("pause")
                override fun onCustomAction(action: String, extras: Bundle?) = notificationVolume(id, action)
            }, main)
            session = ms
            notificationId = id
        }
        val name = core.host?.name ?: "Computer"
        s.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, n.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, n.artist.ifEmpty { n.app })
                .putString(MediaMetadata.METADATA_KEY_ALBUM, n.album)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, n.artist.ifEmpty { n.app })
                .build(),
        )
        val playback = PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS)
            .setState(if (n.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (n.playing) 1f else 0f)
        nm.createNotificationChannel(NotificationChannel(CH, tr("Computer’s media"), NotificationManager.IMPORTANCE_LOW).apply {
            description = tr("What plays on your computer, with its controls")
            setShowBadge(false)
        })
        val act = { icon: Int, label: String, a: String, req: Int ->
            Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(core.ctx, icon), label, Notify.action(core.ctx, ActionReceiver.PC_MEDIA, req, a)).build()
        }
        val open = PendingIntent.getActivity(core.ctx, 20, Intent(core.ctx, MainActivity::class.java).putExtra("tab", "Media").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = Notification.Builder(core.ctx, CH)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(n.title)
            .setContentText(n.artist.ifEmpty { n.app })
            .setSubText(name)
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(n.playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(act(android.R.drawable.ic_media_previous, tr("Previous"), "previous", 21))
            .addAction(if (n.playing) act(android.R.drawable.ic_media_pause, tr("Pause"), "pause", 22) else act(android.R.drawable.ic_media_play, tr("Play"), "play", 22))
            .addAction(act(android.R.drawable.ic_media_next, tr("Next"), "next", 23))
            .setStyle(Notification.MediaStyle().setMediaSession(s.sessionToken).setShowActionsInCompactView(0, 1, 2))
        volumeActionsShown = rawReportedVolume() != null
        if (volumeActionsShown) {
            // Android 13+ reads the session actions; older releases read the notification actions.
            val id = checkNotNull(notificationId)
            fun addVolumeAction(action: String, title: String, icon: Int) {
                playback.addCustomAction(action, title, icon)
                val intent = Intent(core.ctx, ActionReceiver::class.java)
                    .setAction(ActionReceiver.PC_MEDIA_VOLUME).setIdentifier("$id/$action")
                    .putExtra("notificationId", id).putExtra("arg", action)
                val press = PendingIntent.getBroadcast(core.ctx, 0, intent, PendingIntent.FLAG_IMMUTABLE)
                b.addAction(Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(core.ctx, icon), title, press).build())
            }
            addVolumeAction(VOLUME_DOWN, tr("Volume down"), R.drawable.ic_pc_volume_down)
            addVolumeAction(VOLUME_UP, tr("Volume up"), R.drawable.ic_pc_volume_up)
        }
        s.setPlaybackState(playback.build())
        s.isActive = true
        runCatching { nm.notify(ID, b.build()) }
    }
}
