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
    private var volumeTarget: Double? = null
    // The last level sent (volumeTarget) stays the baseline while a report behind it arrives. A first
    // step with no target never steps from the cached report: its age does not prove the level, since
    // the computer can change locally right after any report and stops reporting unless recently
    // asked. The tap asks for a fresh report and applies its waiting steps when that report arrives.
    private var pendingVolume: Int? = null
    private var pendingConnection: Any? = null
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

    // Transport and volume actions go to the computer.
    fun control(a: String) {
        if (a == VOLUME_DOWN || a == VOLUME_UP) {
            val direction = if (a == VOLUME_UP) 1 else -1
            val connection = nowConnection ?: return
            if (connection !== core.link.sessionMarker()) return
            // A quick second tap steps from what was just sent, even before its report arrives.
            val target = volumeTarget
            if (target != null) {
                val next = nextComputerVolume(target, direction) ?: return
                if (next != target && core.dev.ask("volume", "level" to next, connection = connection)) volumeTarget = next
                return
            }
            rawReportedVolume() ?: return
            // No sent level to chain from, and a report's age proves nothing: the desktop can be
            // lowered locally after any report, including one from three seconds ago. Ask for a fresh
            // report and send nothing until it arrives; a second tap while waiting adds to the steps.
            val waiting = pendingVolume
            if (waiting != null) {
                val steps = waiting + direction
                pendingVolume = steps.takeIf { it != 0 }
                pendingConnection = if (pendingVolume == null) null else connection
                return
            }
            pendingVolume = direction
            pendingConnection = connection
            core.dev.refreshComputer()
            return
        }
        core.send(msg(Proto.T.PC_MEDIA_CTL, "a" to a))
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

    private fun rawReportedVolume(): Double? {
        if (now == null || !notifOn || nowConnection !== core.link.sessionMarker()) return null
        val state = core.dev.computer ?: return null
        val level = state.optDouble("volume", -1.0)
        return reportedComputerVolume(core.link.connected, level, state.optJSONObject("can")?.optBoolean("volume", level >= 0))
    }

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

    internal fun computerVolumeChanged() {
        val reported = rawReportedVolume()
        val pending = pendingVolume
        val pendingConn = pendingConnection
        if (pending != null && reported != null && pendingConn != null &&
            pendingConn === core.link.sessionMarker() && nowConnection === pendingConn
        ) {
            val next = steppedComputerVolume(reported, pending)
            pendingVolume = null
            pendingConnection = null
            if (next != null && next != reported &&
                core.dev.ask("volume", "level" to next, connection = pendingConn)
            ) volumeTarget = next
        } else {
            // A report behind what was last sent is not the next baseline (ComputerVolume.report).
            // Only its echo, or losing the level, clears the target.
            if (reported == null || volumeTarget?.percent() == reported.percent()) volumeTarget = null
            if (reported == null || pendingConn !== core.link.sessionMarker()) {
                pendingVolume = null
                pendingConnection = null
            }
        }
        // The buttons stay while the computer can do volume: an old report still asks for a fresh
        // one when tapped, so its age is no reason to remove them.
        if (session != null && volumeActionsShown != (rawReportedVolume() != null)) show()
    }

    internal fun notificationVolume(id: String?, action: String) {
        if (id == null || id != notificationId) return
        if (action == VOLUME_DOWN || action == VOLUME_UP) control(action)
    }

    private fun releaseSession() {
        notificationId = null
        volumeTarget = null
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
