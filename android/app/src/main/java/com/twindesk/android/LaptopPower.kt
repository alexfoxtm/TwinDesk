// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Opt-in low laptop battery alerts from the paired Mac (Notifications › Low laptop battery).
// The Mac advertises laptopPowerV on its numeric heartbeat once it has confirmed a laptop battery;
// this phone adds laptopWatch to the matching pong only while the person has turned the alert on
// for that pair and Android may post it. The Mac then attaches a strict laptopPower sample to an
// already due ping. Everything after that is local: one alert at 20% or less while the Mac runs on
// battery and discharges, rearmed only by a fresh 25% or more.
package com.twindesk.android

import android.Manifest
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
// it; a plug-in alone, jitter, an unknown level or an expired sample never does.
internal class LaptopPowerLatch(private val fired: () -> Boolean, private val setFired: (Boolean) -> Unit) {
    fun decide(level: Int, source: String): LaptopPowerAction {
        if (level >= LaptopPowerProtocol.REARM_AT) {
            if (fired()) setFired(false)
            return LaptopPowerAction.CANCEL
        }
        if (source == "ac") return LaptopPowerAction.CANCEL
        if (level <= LaptopPowerProtocol.ALERT_AT && !fired()) {
            setFired(true)
            return LaptopPowerAction.ALERT
        }
        return LaptopPowerAction.NONE
    }
}

// Link asks these two while it answers a numeric heartbeat ping. watch() must stay cheap and
// lock-free: it only reads what the main thread already published for this route.
internal interface LaptopPowerHook {
    fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject?
    fun observe(route: Link.TrustedRoute, ping: JSONObject)
}

class LaptopPower(private val core: Core) : LaptopPowerHook {
    private val main = Handler(Looper.getMainLooper())
    // Published by recompute() on the main thread, read by Link on its socket thread.
    @Volatile private var epoch: String? = null
    @Volatile private var watchMarker: Any? = null
    @Volatile private var watchRevision: Any? = null
    @Volatile private var watchFp = ""
    @Volatile private var watchOn = false
    // The Mac advertised laptopPowerV: it has an internal battery. Only guides the setting's hint.
    @Volatile var supported = false
        private set

    private var lastSeq = 0L
    private var seqEpoch: String? = null
    private var notifiedMarker: Any? = null
    private val now: () -> Long = System::currentTimeMillis

    private fun consentKey(id: String) = "laptopPower.$id"
    private fun firedKey(id: String) = "laptopPower.fired.$id"

    private fun approved(route: Link.TrustedRoute): Boolean =
        core.moduleOn("notifications") && "notifications" !in Modules.off(core.store) &&
            core.host?.let { it.os == "mac" && it.id == route.id && it.fp == route.fp } == true &&
            core.store.hosts().any { it.id == route.id && it.fp == route.fp && it.os == "mac" } &&
            core.store.prefsString(consentKey(route.id), "") == route.fp

    val enabled: Boolean get() = core.link.currentTrustedRoute()?.let(::approved) == true

    val canNotify: Boolean get() = (Build.VERSION.SDK_INT < 33 ||
        core.ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
        Notify.nm(core.ctx).areNotificationsEnabled() &&
        Notify.nm(core.ctx).getNotificationChannel(Notify.CH_LAPTOP_POWER)?.importance != android.app.NotificationManager.IMPORTANCE_NONE

    fun setEnabled(route: Link.TrustedRoute?, on: Boolean) {
        if (route == null || !core.link.accepts(route) || core.host?.os != "mac") return
        if (on && (!core.moduleOn("notifications") || "notifications" in Modules.off(core.store))) return
        if (core.store.hosts().none { it.id == route.id && it.fp == route.fp && it.os == "mac" }) return
        core.store.setPrefsString(consentKey(route.id), if (on) route.fp else "")
        if (!on) cancel()
        recompute()
        core.changed()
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
        Notify.cancelLaptopPower(core.ctx)
        notifiedMarker = null
    }

    // Recomputes this route's watch: a fresh epoch per route tenure or consent generation, or none.
    private fun recompute() {
        val route = core.link.currentTrustedRoute()
        val ok = route != null && core.link.accepts(route) && approved(route) && canNotify
        if (!ok) {
            watchOn = false
            epoch = null
            watchMarker = null
            watchRevision = null
            watchFp = ""
            lastSeq = 0
            seqEpoch = null
            if (notifiedMarker != null) cancel()
            return
        }
        if (!watchOn || watchMarker !== route.marker || watchRevision !== route.revision || watchFp != route.fp) {
            val fresh = UUID.randomUUID().toString()
            epoch = fresh
            seqEpoch = fresh
            lastSeq = 0
            watchMarker = route.marker
            watchRevision = route.revision
            watchFp = route.fp
            watchOn = true
        }
    }

    override fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject? {
        if (!LaptopPowerProtocol.advertises(ping)) return null
        if (!supported) main.post {
            if (!supported) {
                supported = true
                core.changed()
            }
        }
        // Only a numeric heartbeat carries a watch: a Doctor token is a string.
        if (ping.opt("ts") !is Number) return null
        val e = epoch ?: return null
        if (!watchOn || watchMarker !== route.marker || watchRevision !== route.revision || watchFp != route.fp) return null
        return JSONObject().put("v", 1).put("on", true).put("epoch", e)
    }

    override fun observe(route: Link.TrustedRoute, ping: JSONObject) {
        if (ping.opt("laptopPower") == null) return
        val sample = LaptopPowerProtocol.parse(ping) ?: return
        if (!LaptopPowerProtocol.fresh(sample, now())) return
        if (sample.epoch != epoch) return
        main.post { decide(route, sample) }
    }

    // Runs on the main thread: the route and consent are checked again just before posting.
    private fun decide(route: Link.TrustedRoute, sample: LaptopPowerSample) {
        if (!current(route) || sample.epoch != epoch) return
        if (!LaptopPowerProtocol.fresh(sample, now())) return
        if (sample.epoch != seqEpoch) {
            seqEpoch = sample.epoch
            lastSeq = 0
        }
        if (sample.seq <= lastSeq) return
        lastSeq = sample.seq
        if (!approved(route) || !canNotify) return
        val id = route.id
        val latch = LaptopPowerLatch(
            { core.store.flag(firedKey(id), false) },
            { core.store.setFlag(firedKey(id), it) },
        )
        when (latch.decide(sample.level, sample.source)) {
            LaptopPowerAction.ALERT -> {
                Notify.laptopPower(core.ctx, core.host?.name ?: "", sample.level)
                notifiedMarker = route.marker
            }
            LaptopPowerAction.CANCEL -> cancel()
            LaptopPowerAction.NONE -> {}
        }
    }

    // The same socket tenure, the same saved pair, and still the session's primary route.
    private fun current(route: Link.TrustedRoute): Boolean =
        core.link.accepts(route) && core.link.widgetRouteRevision === route.revision &&
            core.host?.let { it.id == route.id && it.fp == route.fp && it.os == "mac" } == true &&
            core.store.hosts().any { it.id == route.id && it.fp == route.fp && it.os == "mac" }
}
