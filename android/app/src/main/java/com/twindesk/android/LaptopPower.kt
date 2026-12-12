// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Opt-in low laptop battery alerts from the paired Mac (Notifications › Low laptop battery).
// The Mac advertises laptopPowerV on its numeric heartbeat once it has confirmed a laptop battery;
// this phone adds laptopWatch to the matching pong only while the person has turned the alert on
// for that pair and Android may post it. The Mac then attaches a strict laptopPower sample to an
// already due ping. Everything after that is local: one alert at 20% or less while the Mac runs on
// battery and discharges, rearmed only by a fresh 25% or more.
package com.twindesk.android

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.util.UUID

internal data class LaptopPowerSample(
    val epoch: String,
    val seq: Long,
    val atMs: Long,
    val level: Int,
    val source: String,
    val charging: Boolean,
    val discharging: Boolean,
)

// The wire rules, kept apart from Android so they can be tested as plain JVM code.
internal object LaptopPowerProtocol {
    const val MAX_AGE_MS = 75_000L
    const val ALERT_AT = 20
    const val REARM_AT = 25
    private const val MAX_SAFE = 9_007_199_254_740_991L

    // Strict JSON integer: a Double (1.0), a Boolean or a string is not one.
    private fun int(v: Any?): Int? = when (v) {
        is Int -> v
        is Long -> if (v in Int.MIN_VALUE..Int.MAX_VALUE) v.toInt() else null
        else -> null
    }

    private fun long(v: Any?): Long? = when (v) {
        is Int -> v.toLong()
        is Long -> v
        else -> null
    }

    fun advertises(ping: JSONObject): Boolean = int(ping.opt("laptopPowerV")) == 1

    // Only a numeric heartbeat carries a watch or a sample: a Doctor token is a string.
    fun numericHeartbeat(ping: JSONObject): Boolean = advertises(ping) && ping.opt("ts") is Number

    fun parse(ping: JSONObject): LaptopPowerSample? {
        val o = ping.opt("laptopPower") as? JSONObject ?: return null
        if (int(o.opt("v")) != 1) return null
        val epoch = o.opt("epoch") as? String ?: return null
        if (epoch.isEmpty()) return null
        val seq = long(o.opt("seq")) ?: return null
        if (seq <= 0 || seq > MAX_SAFE) return null
        val atMs = long(o.opt("atMs")) ?: return null
        if (atMs <= 0) return null
        val level = int(o.opt("level")) ?: return null
        if (level !in 0..100) return null
        val source = o.opt("source") as? String ?: return null
        if (source != "battery" && source != "ac") return null
        val charging = o.opt("charging") as? Boolean ?: return null
        val discharging = o.opt("discharging") as? Boolean ?: return null
        if (source == "battery" && (charging || !discharging)) return null
        if (source == "ac" && discharging) return null
        return LaptopPowerSample(epoch, seq, atMs, level, source, charging, discharging)
    }

    // A sample from the future, or older than the queueing budget, is not evidence of now.
    fun fresh(sample: LaptopPowerSample, now: Long): Boolean =
        sample.atMs <= now && now - sample.atMs <= MAX_AGE_MS
}

internal enum class LaptopPowerAction { NONE, ALERT, CANCEL }

// The per-pair latch: one alert per low episode. A fresh 25% or more (also while charging) rearms
// it; a plug-in alone, jitter, an unknown level or an expired sample never does. The caller sets the
// fired bit only after the OS accepted the alert, so a failed post keeps the episode open.
internal class LaptopPowerLatch(private val fired: () -> Boolean, private val setFired: (Boolean) -> Unit) {
    fun decide(level: Int, source: String): LaptopPowerAction {
        if (level >= LaptopPowerProtocol.REARM_AT) {
            if (fired()) setFired(false)
            return LaptopPowerAction.CANCEL
        }
        if (source == "ac") return LaptopPowerAction.CANCEL
        if (level <= LaptopPowerProtocol.ALERT_AT && !fired()) return LaptopPowerAction.ALERT
        return LaptopPowerAction.NONE
    }
}

// What the alert does to the OS: a fake in tests reports whether the post was accepted.
internal interface LaptopPowerSink {
    fun post(name: String, percent: Int): Boolean
    fun cancel()
}

private class AndroidLaptopPowerSink(private val ctx: Context) : LaptopPowerSink {
    override fun post(name: String, percent: Int) = Notify.laptopPower(ctx, name, percent)
    override fun cancel() = Notify.cancelLaptopPower(ctx)
}

// Link asks these two while it answers a numeric heartbeat ping. watch() must stay cheap and
// lock-free: it only reads what the main thread already published for this route.
internal interface LaptopPowerHook {
    fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject?
    // receivedWall is when the frame arrived, before any link queueing: freshness starts there.
    fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long)
}

class LaptopPower internal constructor(
    private val core: Core,
    private val sink: LaptopPowerSink,
    private val now: () -> Long,
) : LaptopPowerHook {
    constructor(core: Core) : this(core, AndroidLaptopPowerSink(core.ctx), System::currentTimeMillis)
    private val main = Handler(Looper.getMainLooper())
    // Published by recompute() on the main thread, read by Link on its socket thread.
    @Volatile private var epoch: String? = null
    @Volatile private var watchMarker: Any? = null
    @Volatile private var watchRevision: Any? = null
    @Volatile private var watchId = ""
    @Volatile private var watchFp = ""
    @Volatile private var watchOn = false
    // The Mac advertised laptopPowerV on this route tenure: it has an internal battery.
    @Volatile private var supportedMarker: Any? = null
    @Volatile private var supportedRevision: Any? = null

    private var lastSeq = 0L
    private var seqEpoch: String? = null
    // The pair the posted card belongs to ("id|fp"), so an owner change can cancel it.
    private var notifiedOwner: String? = null
    // The newest valid sample seen on the socket thread; a queued older one is superseded.
    private val sampleLock = Any()
    private var latest: LaptopPowerSample? = null

    private fun consentKey(id: String) = "laptopPower.$id"
    private fun firedKey(id: String) = "laptopPower.fired.$id"

    // The saved switch for the connected pair, independent of delivery eligibility: it stays
    // readable (and revocable) while the module, channel, permission or support is missing.
    val enabled: Boolean get() = core.host?.let { h ->
        h.os == "mac" && core.store.prefsString(consentKey(h.id), "") == h.fp
    } == true

    // Support belongs to the route tenure that advertised it, not to the object.
    val supported: Boolean get() = core.link.currentTrustedRoute()?.let(::supportedFor) == true

    val canNotify: Boolean get() = canPost()

    private fun canPost(): Boolean =
        (Build.VERSION.SDK_INT < 33 ||
            core.ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            Notify.nm(core.ctx).areNotificationsEnabled() &&
            Notify.nm(core.ctx).getNotificationChannel(Notify.CH_LAPTOP_POWER)?.importance
                ?.let { it != NotificationManager.IMPORTANCE_NONE } == true

    private fun supportedFor(route: Link.TrustedRoute): Boolean =
        supportedMarker === route.marker && supportedRevision === route.revision

    // The exact saved pair (token included), serialized with pair replacement in Store.
    private fun currentPair(route: Link.TrustedRoute): Boolean {
        val h = core.host ?: return false
        if (h.os != "mac" || h.id != route.id || h.fp != route.fp) return false
        return synchronized(core.store) { core.store.savedPair(h) != null }
    }

    private fun approved(route: Link.TrustedRoute): Boolean =
        core.moduleOn("notifications") && "notifications" !in Modules.off(core.store) &&
            currentPair(route) &&
            core.store.prefsString(consentKey(route.id), "") == route.fp

    // The same socket tenure, no terminal callback, the same saved pair and still consenting.
    private fun live(route: Link.TrustedRoute): Boolean = core.link.live(route) && currentPair(route)

    fun setEnabled(route: Link.TrustedRoute?, host: Host?, on: Boolean): Boolean {
        if (route == null || host == null) return false
        if (host.os != "mac" || route.id != host.id || route.fp != host.fp) return false
        // The tap carries the row that was displayed. A grant needs that tenure; a revocation is
        // also allowed while nothing is connected, but never while a replacement is current.
        if (on && !core.link.live(route)) return false
        if (!on && core.host != null && !core.link.live(route)) return false
        if (on) {
            if (!core.moduleOn("notifications") || "notifications" in Modules.off(core.store)) return false
            if (!supportedFor(route)) return false
        }
        synchronized(core.store) {
            if (core.store.savedPair(host) == null) return false
            core.store.setPrefsString(consentKey(route.id), if (on) route.fp else "")
        }
        if (!on) cancel()
        recompute()
        core.changed()
        return true
    }

    fun modulesChanged() {
        if ("notifications" in Modules.off(core.store)) cancel()
        main.post { recompute() }
    }

    fun forget(id: String) {
        core.store.setPrefsString(consentKey(id), "")
        core.store.setFlag(firedKey(id), false)
        if (core.host?.id == id) cancel()
    }

    fun linkChanged() {
        main.post { recompute() }
    }

    private fun cancel() {
        sink.cancel()
        notifiedOwner = null
    }

    // Recomputes this route's watch: a fresh epoch per route tenure or consent generation, or none.
    private fun recompute() {
        val route = core.link.currentTrustedRoute()
        val ok = route != null && core.link.live(route) && approved(route) && canPost()
        if (!ok) {
            retire()
            return
        }
        // A coalesced owner change still cancels the previous pair's card.
        val owner = route.id + "|" + route.fp
        if (notifiedOwner != null && notifiedOwner != owner) cancel()
        if (!watchOn || watchMarker !== route.marker || watchRevision !== route.revision ||
            watchId != route.id || watchFp != route.fp
        ) {
            val fresh = UUID.randomUUID().toString()
            epoch = fresh
            seqEpoch = fresh
            lastSeq = 0
            synchronized(sampleLock) { latest = null }
            watchMarker = route.marker
            watchRevision = route.revision
            watchId = route.id
            watchFp = route.fp
            watchOn = true
        }
    }

    private fun retire() {
        watchOn = false
        epoch = null
        watchMarker = null
        watchRevision = null
        watchId = ""
        watchFp = ""
        lastSeq = 0
        seqEpoch = null
        synchronized(sampleLock) { latest = null }
        if (notifiedOwner != null) cancel()
    }

    override fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject? {
        if (!LaptopPowerProtocol.numericHeartbeat(ping)) return null
        if (!core.link.live(route)) return null
        if (!supportedFor(route)) main.post {
            if (!supportedFor(route) && core.link.live(route)) {
                supportedMarker = route.marker
                supportedRevision = route.revision
                core.changed()
            }
        }
        val e = epoch ?: return null
        if (!watchOn || watchMarker !== route.marker || watchRevision !== route.revision ||
            watchId != route.id || watchFp != route.fp
        ) return null
        return JSONObject().put("v", 1).put("on", true).put("epoch", e)
    }

    override fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long) {
        if (!LaptopPowerProtocol.numericHeartbeat(ping)) return
        val sample = LaptopPowerProtocol.parse(ping) ?: return
        // Freshness is judged at receipt, not after the link queue.
        if (!LaptopPowerProtocol.fresh(sample, receivedWall)) return
        if (sample.epoch != epoch) return
        if (!core.link.live(route)) return
        synchronized(sampleLock) {
            val current = latest
            if (current != null && current.epoch == sample.epoch && sample.seq <= current.seq) return
            latest = sample
        }
        main.post { decide(route, sample) }
    }

    // Runs on the main thread: the route, owner, consent and permission are checked again just
    // before posting, and the latch moves only after the OS accepted the alert.
    private fun decide(route: Link.TrustedRoute, sample: LaptopPowerSample) {
        if (sample.epoch != epoch) return
        synchronized(sampleLock) { if (latest !== sample) return }
        if (!live(route) || !approved(route)) return
        if (!LaptopPowerProtocol.fresh(sample, now())) return
        if (sample.epoch != seqEpoch) {
            seqEpoch = sample.epoch
            lastSeq = 0
        }
        if (sample.seq <= lastSeq) return
        val allowed = canPost()
        // Revalidate after the authorization read, before either latch or notification changes.
        if (!live(route) || !approved(route) || sample.epoch != epoch) return
        if (!allowed) {
            retire()
            return
        }
        lastSeq = sample.seq
        val id = route.id
        val latch = LaptopPowerLatch(
            { core.store.flag(firedKey(id), false) },
            { core.store.setFlag(firedKey(id), it) },
        )
        when (latch.decide(sample.level, sample.source)) {
            LaptopPowerAction.ALERT -> {
                val host = core.host ?: return
                if (host.id != route.id || host.fp != route.fp || host.os != "mac") return
                if (!sink.post(host.name, sample.level)) return
                core.store.setFlag(firedKey(id), true)
                notifiedOwner = route.id + "|" + route.fp
                // The owner changed while the post was in flight: withdraw it at once.
                if (!live(route) || sample.epoch != epoch) cancel()
            }
            LaptopPowerAction.CANCEL -> cancel()
            LaptopPowerAction.NONE -> {}
        }
    }
}
