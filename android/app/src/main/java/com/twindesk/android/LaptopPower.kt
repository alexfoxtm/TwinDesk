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

internal enum class LaptopPowerAction { NONE, ALERT, CANCEL, REARM }

// The per-pair latch: one alert per low episode. A fresh 25% or more (also while charging) rearms
// it; a plug-in alone, jitter, an unknown level or an expired sample never does. It only decides:
// the caller commits the REARM or the fired bit at the effect boundary, after the OS accepted the
// alert and while the pair is still the saved one, so a failed post keeps the episode open and a
// revoked pair cannot recreate its latch.
internal class LaptopPowerLatch(private val fired: () -> Boolean) {
    fun decide(level: Int, source: String): LaptopPowerAction {
        if (level >= LaptopPowerProtocol.REARM_AT)
            return if (fired()) LaptopPowerAction.REARM else LaptopPowerAction.CANCEL
        if (source == "ac") return LaptopPowerAction.CANCEL
        if (level <= LaptopPowerProtocol.ALERT_AT && !fired()) return LaptopPowerAction.ALERT
        return LaptopPowerAction.NONE
    }
}

// Finish preparation before the caller rechecks ownership. The returned function only submits.
internal interface LaptopPowerSink {
    fun prepare(name: String, percent: Int): (() -> Boolean)?
    fun cancel()
}

private class AndroidLaptopPowerSink(private val ctx: Context) : LaptopPowerSink {
    override fun prepare(name: String, percent: Int) = Notify.prepareLaptopPower(ctx, name, percent)
    override fun cancel() = Notify.cancelLaptopPower(ctx)
}

// Link asks these while it answers a numeric heartbeat ping. watch() must stay cheap and lock-free:
// it only reads what the main thread already published for this route.
internal interface LaptopPowerHook {
    fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject?
    // receivedWall is when the frame arrived, before any link queueing: freshness starts there.
    fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long)
    // The saved pair this watch belonged to is gone (Forget or a refused token): stop renewing it
    // now, synchronously, before the queued teardown runs.
    fun pairRemoved(host: Host) {}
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

    // Main thread only.
    private var lastSeq = 0L
    private var seqEpoch: String? = null
    // The pair and epoch the posted card belongs to, so a close or owner change cancels only its
    // own card and never a replacement's.
    private var notifiedOwner: String? = null
    private var notifiedEpoch: String? = null
    // The newest valid sample seen on the socket thread; a queued older one is superseded.
    private val sampleLock = Any()
    private var latest: LaptopPowerSample? = null

    private fun consentKey(id: String) = "laptopPower.$id"
    private fun firedKey(id: String) = "laptopPower.fired.$id"

    // The saved switch for one pair, independent of delivery eligibility: it stays readable (and
    // revocable) while the module, channel, permission or support is missing.
    fun enabledFor(host: Host?): Boolean = host != null && host.os == "mac" &&
        core.store.prefsString(consentKey(host.id), "") == host.fp

    val enabled: Boolean get() = enabledFor(core.host)

    // Support belongs to the route tenure that advertised it, not to the object.
    fun supportedFor(route: Link.TrustedRoute?): Boolean =
        route != null && supportedMarker === route.marker && supportedRevision === route.revision

    val supported: Boolean get() = supportedFor(core.link.currentTrustedRoute())

    val canNotify: Boolean get() = canPost()

    private fun canPost(): Boolean =
        (Build.VERSION.SDK_INT < 33 ||
            core.ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            Notify.nm(core.ctx).areNotificationsEnabled() &&
            Notify.nm(core.ctx).getNotificationChannel(Notify.CH_LAPTOP_POWER)?.importance
                ?.let { it != NotificationManager.IMPORTANCE_NONE } == true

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

    // The transport this feature may act on: live, and not a wireless path after USB-only.
    private fun admitted(route: Link.TrustedRoute): Boolean = core.link.admitted(route)

    fun setEnabled(route: Link.TrustedRoute?, host: Host?, on: Boolean): Boolean {
        if (host == null) return false
        if (host.os != "mac") return false
        if (route != null && (route.id != host.id || route.fp != host.fp)) return false
        // The tap carries the row that was displayed. A grant needs that tenure and its transport;
        // a revocation is also allowed while nothing is connected, but never while a replacement is.
        if (on && (route == null || !admitted(route))) return false
        if (!on && revokeBlocked(route, host)) return false
        if (on) {
            if (!core.moduleOn("notifications") || "notifications" in Modules.off(core.store)) return false
            if (!supportedFor(route)) return false
        }
        synchronized(core.store) {
            if (core.store.savedPair(host) == null) return false
            // Commit-time tenure: a promotion or cable-only switch may have happened while the row
            // was drawn, and a stale tap must not write the saved grant or launch recovery.
            if (on && (route == null || !admitted(route))) return false
            if (!on && revokeBlocked(route, host)) return false
            core.store.setPrefsString(consentKey(host.id), if (on) host.fp else "")
        }
        if (on) main.post { recompute() } else invalidateThenRecompute()
        core.uiChanged()
        return true
    }

    fun modulesChanged() {
        if ("notifications" in Modules.off(core.store)) invalidateThenRecompute()
        else main.post { recompute() }
    }

    // The USB-only policy just changed: a wireless watch has no admitted transport any more.
    fun transportChanged() {
        if (core.cableOnly && !core.link.wired) invalidateThenRecompute()
        else main.post { recompute() }
    }

    // An off tap is refused only when a replacement is current: the saved grant stays revocable
    // while disconnected (or while the same Mac is connected without a usable route).
    private fun revokeBlocked(route: Link.TrustedRoute?, host: Host): Boolean {
        val current = core.host ?: return false
        if (route == null) return current.id != host.id
        return !core.link.live(route)
    }

    fun forget(id: String) {
        core.store.setPrefsString(consentKey(id), "")
        core.store.setFlag(firedKey(id), false)
        if (watchId == id) invalidateThenRecompute() else main.post { recompute() }
    }

    fun linkChanged() {
        main.post { recompute() }
    }

    // Link's saved pair disappeared. Clear the authority synchronously, then retire its card.
    override fun pairRemoved(host: Host) {
        if (pairRemovedClears(watchId, watchFp, host)) invalidateThenRecompute()
    }

    // Clears every piece of watch authority without touching the OS. Returns the card identity so
    // the caller can retire exactly that card, if any.
    private fun invalidateWatch(): Pair<String, String?>? {
        val owner = if (watchId.isEmpty() && watchFp.isEmpty()) null else watchId + "|" + watchFp
        val e = epoch
        watchOn = false
        epoch = null
        watchMarker = null
        watchRevision = null
        watchId = ""
        watchFp = ""
        // lastSeq/seqEpoch are main-thread state and are reset when recompute() makes a fresh epoch.
        synchronized(sampleLock) { latest = null }
        return owner?.let { it to e }
    }

    private fun invalidateThenRecompute() {
        val retired = invalidateWatch()
        main.post {
            if (retired != null) cancelCardFor(retired.first, retired.second)
            recompute()
        }
    }

    private fun cancelCardFor(owner: String?, epoch: String?) {
        if (owner == null || notifiedOwner != owner) return
        if (epoch != null && notifiedEpoch != epoch) return
        sink.cancel()
        notifiedOwner = null
        notifiedEpoch = null
    }

    private fun retireNow() {
        val retired = invalidateWatch()
        if (retired != null) cancelCardFor(retired.first, retired.second)
    }

    // Recomputes this route's watch: a fresh epoch per route tenure or consent generation, or none.
    private fun recompute() {
        val route = core.link.currentTrustedRoute()
        if (route == null || !admitted(route) || !approved(route) || !supportedFor(route)) {
            retireNow()
            return
        }
        // The OS read is slow: it comes before the final cheap check, not after it.
        if (!canPost()) {
            retireNow()
            return
        }
        if (!admitted(route) || !approved(route) || !supportedFor(route)) {
            retireNow()
            return
        }
        val owner = route.id + "|" + route.fp
        val tenureChanged = !watchOn || watchMarker !== route.marker || watchRevision !== route.revision ||
            watchId != route.id || watchFp != route.fp
        if (tenureChanged) {
            // The old tenure's card is obsolete, but a replacement pair's card never is.
            cancelCardFor(watchId + "|" + watchFp, epoch)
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
        } else if (notifiedOwner != null && (notifiedOwner != owner || notifiedEpoch != epoch)) {
            cancelCardFor(notifiedOwner, notifiedEpoch)
        }
    }

    override fun watch(route: Link.TrustedRoute, ping: JSONObject): JSONObject? {
        if (!LaptopPowerProtocol.numericHeartbeat(ping)) return null
        if (!admitted(route)) return null
        if (!supportedFor(route)) {
            main.post { learnSupport(route) }
            return null
        }
        val e = epoch ?: return null
        if (!watchOn || watchMarker !== route.marker || watchRevision !== route.revision ||
            watchId != route.id || watchFp != route.fp
        ) return null
        // The OS can take the channel or permission away while the person is away from Settings:
        // re-read it while subscribed, and retire a known denial. This rides the ping we were
        // already answering, so it adds no packet.
        main.post { if (watchOn && !canPost()) retireNow() }
        return JSONObject().put("v", 1).put("on", true).put("epoch", e)
    }

    // A UI-only refresh: learning support must not nudge the link into another heartbeat.
    private fun learnSupport(route: Link.TrustedRoute) {
        if (supportedFor(route) || !admitted(route)) return
        supportedMarker = route.marker
        supportedRevision = route.revision
        core.uiChanged()
        recompute()
    }

    override fun observe(route: Link.TrustedRoute, ping: JSONObject, receivedWall: Long) {
        if (!LaptopPowerProtocol.numericHeartbeat(ping)) return
        val sample = LaptopPowerProtocol.parse(ping) ?: return
        // Freshness is judged at receipt, not after the link queue.
        if (!LaptopPowerProtocol.fresh(sample, receivedWall)) return
        if (sample.epoch != epoch) return
        if (!admitted(route)) return
        synchronized(sampleLock) {
            val current = latest
            if (current != null && current.epoch == sample.epoch && sample.seq <= current.seq) return
            latest = sample
        }
        main.post { decide(route, sample) }
    }

    // Runs on main. Neither preparation nor submission holds a Link or Store lock.
    private fun decide(route: Link.TrustedRoute, sample: LaptopPowerSample) {
        // The newest queued sample wins: an older queued one never re-arms, alerts or clears.
        synchronized(sampleLock) { if (latest !== sample) return }
        if (sample.epoch != epoch) return
        if (sample.epoch == seqEpoch && sample.seq <= lastSeq) return
        // The pair this decision started with, token included: a replacement is a different pair.
        val pair = core.host ?: return
        if (pair.os != "mac" || pair.id != route.id || pair.fp != route.fp) return
        val action = LaptopPowerLatch { core.store.flag(firedKey(route.id), false) }
            .decide(sample.level, sample.source)
        if (action == LaptopPowerAction.NONE) return

        val submit = if (action == LaptopPowerAction.ALERT) sink.prepare(pair.name, sample.level) else null
        val allowed = canPost()

        // Preparation and Android authorization can block. Check the saved pair and consent
        // before the final sample and transport checks, with no OS work left before notify.
        if (!approved(route) || core.host?.sameSavedPair(pair) != true) return
        if (!synchronized(sampleLock) { latest === sample }) return
        if (sample.epoch == seqEpoch && sample.seq <= lastSeq) return
        if (sample.epoch != epoch || !admitted(route) || !LaptopPowerProtocol.fresh(sample, now())) return
        if (!allowed) {
            retireNow()
            return
        }
        when (action) {
            LaptopPowerAction.ALERT -> {
                if (submit?.invoke() != true) {
                    // A channel or permission that just went away is known denial; a transient
                    // failure keeps the episode open for the next low.
                    if (!canPost()) retireNow()
                    return
                }
                // The post was valid when submitted. A normal disconnect after it keeps the latch
                // (so a reconnect is not a second alert); only a removed or replaced pair may not
                // recreate the bit that Store just cleared. The card itself dies with its tenure.
                var keepCard = false
                synchronized(core.store) {
                    if (core.store.savedPair(pair) != null) {
                        core.store.setFlag(firedKey(route.id), true)
                        if (sample.epoch == seqEpoch) lastSeq = sample.seq
                        if (sample.epoch == epoch && admitted(route) && core.host?.sameSavedPair(pair) == true) {
                            notifiedOwner = route.id + "|" + route.fp
                            notifiedEpoch = sample.epoch
                            keepCard = true
                        }
                    }
                }
                if (!keepCard) sink.cancel()
            }
            LaptopPowerAction.REARM, LaptopPowerAction.CANCEL -> {
                var cancel = false
                synchronized(core.store) {
                    if (core.store.savedPair(pair) != null && core.host?.sameSavedPair(pair) == true &&
                        sample.epoch == epoch
                    ) {
                        if (action == LaptopPowerAction.REARM) core.store.setFlag(firedKey(route.id), false)
                        lastSeq = sample.seq
                        cancel = true
                    }
                }
                if (cancel) cancelCardFor(route.id + "|" + route.fp, sample.epoch)
            }
            LaptopPowerAction.NONE -> {}
        }
    }
}

// A removal clears a watch only for the exact pairing that watch belongs to. A replacement saved
// under the same id with another certificate keeps its state.
internal fun pairRemovedClears(watchId: String, watchFp: String, host: Host): Boolean =
    watchId.isNotEmpty() && watchId == host.id && watchFp == host.fp
