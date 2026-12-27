// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Everything the phone does, in one place: discovery, the link and the features on it. The
// foreground service (TwinService) keeps it alive; the UI reads it and bumps on `version`.
//
// When to connect: only when asked — the Mac's phone tile (an invite from a paired computer),
// Connect here, or Pair — and to resume a session that dropped by accident (for
// PHONE_GRACE_MS, while the Mac keeps the session for us). A capable paired Mac also allows a
// durable, non-takeover return after sleep, outages and restarts. Disconnect and Forget end it.
package com.twindesk.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.InetAddresses
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.twindesk.android.embedded.EmbeddedNetwork
import com.twindesk.android.embedded.EmbeddedOffer
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import java.net.Inet4Address
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

abstract class Feature(val core: Core) {
    open fun onWelcome(host: Host) {}
    open fun onClosed() {}
    // Return true when the message was this feature's.
    open fun onMessage(t: String, m: JSONObject): Boolean = false
}

internal fun homeBeaconAddress(host: Host, seen: Found, now: Long): Inet4Address? {
    if (host.os != "mac" || seen.os != "mac" || host.id != seen.id ||
        host.fp.isBlank() || host.fp != seen.fp || !seen.rc || seen.port !in 1..65535 ||
        now - seen.lastSeen !in 0..Proto.DEVICE_STALE_MS) return null
    return localWifiAddress(seen.address)
}

private fun localWifiAddress(literal: String): Inet4Address? {
    val address = runCatching { InetAddresses.parseNumericAddress(literal) }.getOrNull() as? Inet4Address
    return address?.takeIf { it.hostAddress == literal && (it.isSiteLocalAddress || it.isLinkLocalAddress) }
}

class Core private constructor(val ctx: Context) : Link.Events {
    val store = Store(ctx)
    init { I18n.init(ctx, store) }
    val version = MutableStateFlow(0)
    val bg = Executors.newScheduledThreadPool(2) { r -> Thread(r, "td-core").apply { isDaemon = true } }
    private val main = Handler(Looper.getMainLooper())

    val discovery = Discovery(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName) }, ::changed, ::onInvite)
    val link = Link(store, this, context = ctx)
    internal val embeddedNetwork = EmbeddedNetwork(ctx, store) {
        link.networkChanged()
        changed()
        if (started && link.connected) adb.sendState()
        if (MainActivity.shown && returnHost()?.let { embeddedCandidates(it).isNotEmpty() } == true) {
            timers.execute { retryRouteReturn() }
        }
    }
    @Volatile private var embeddedTargetId: String? = null
    private val embeddedCandidateOffsets = mutableMapOf<String, Int>()
    // Computers that aren't on this phone's network, through Bluetooth (Ble.kt).
    val ble = Ble(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName).put("os", Proto.OS) },
        { id -> store.hosts().any { it.id == id } }, ::changed, ::onInvite)
    val bleOn get() = store.flag("ble", true)
    val bleWifiOff get() = store.flag("bleWifiOff", true) // General's Turn off Bluetooth on Wi-Fi connections (bleTick)
    // … and PCs that connect to us: this phone advertises (BleServe.kt), as a PC's Bluetooth often can't.
    val serve = BleServe(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName).put("os", Proto.OS) }, ::changed, ::onServeOpen)
    init {
        link.routeNetwork = embeddedNetwork
        link.macNodeChanged = ::changed
        link.cableOnly = { store.flag(CABLE_ONLY, false) }
        link.bleRx = { maxOf(ble.lastDown, serve.lastRx) }
        discovery.onBeaconCycle = { link.checkBeatDeadline(); peer.link.checkBeatDeadline() }
        discovery.onHost = { seen, changed ->
            if (!cableOnly) {
                if (link.embedded && link.host?.id == seen.id) preferHomeWifi()
                if (changed && canReturn() && returnHost()?.let { it.id == seen.id && it.fp == seen.fp } == true) {
                    retryReturnNow()
                } else returnTick()
                lateResume()
            }
        }
        discovery.onRouteAvailable = {
            if (started && !cableOnly) timers.execute { retryRouteReturn() }
        }
        discovery.onNetworkChange = {
            embeddedNetwork.wakePoll()
            link.wake()
            if (started && !cableOnly) {
                fastAdvertisingUntil = android.os.SystemClock.elapsedRealtime() + 15_000L
                main.removeCallbacks(advertisingSettled)
                main.postDelayed(advertisingSettled, 15_000L)
                requestTimers()
                timers.execute { preferHomeWifi(); retryReturnNow() }
            }
        }
    }

    // An unpaired computer asked us to pair (shown until acted on).
    @Volatile var invite: Found? = null; private set
    // Resume: until when we try to get a dropped session back.
    @Volatile private var resumeUntil = 0L
    @Volatile private var resumeHost: Host? = null
    private val returnPrefs = ctx.getSharedPreferences("phone-return", Context.MODE_PRIVATE)
    @Volatile private var returnGeneration = 0
    @Volatile private var returnAfter = 0L
    private var returnFailures = 0
    private var returnFailureDeadline = 0L
    private var lastRouteReturn = -ROUTE_RETURN_COOLDOWN_MS
    private var returnTailTurn = false
    private enum class ReturnRoute { IP, EMBEDDED }
    private var lastReturnRoute: ReturnRoute? = null
    @Volatile private var manualEmbeddedWifi: Network? = null
    private var nextLanHandoff = 0L
    @Volatile private var awayAttempts = 0
    @Volatile private var fastAdvertisingUntil = 0L
    private val interactive get() = ctx.getSystemService(android.os.PowerManager::class.java)?.isInteractive != false

    val sync = PairSync(this)
    val clip = Clip(this)
    val notifs = Notifs(this)
    val companion = CompanionApproval(this)
    val history by lazy { History(this) } // the clipboard's and notifications' history, kept encrypted when asked (History.kt)
    val files = Files(this)
    val folderSync = FolderSync(this) // one folder copied into a folder on the paired Mac
    val localSend = LocalSend(this) // files with LocalSend-compatible apps: off until turned on (LocalSend.kt)
    val fclip = FileClip(this)
    val debugLog = DebugLog(this)
    val info = PhoneInfo(this)
    val apps = Apps(this)
    val wake = Wake(this)
    val adb = Adb(this)
    val pointer = Pointer(this)
    val input = Input(this)
    val drive = Drive(this)
    val screen = Screen(this)
    val lockView = LockView(this)
    val macSound = MacSound(this)
    val shortcuts = Shortcuts(this)
    val kvm = Kvm(this)
    val deck = Deck(this) // the Deck: buttons here the computer runs (only when it offers it)
    val remote = Remote(this) // this phone as the computer's touchpad, keyboard and gamepad (the Remote page)
    // …and as a Bluetooth gamepad for any computer: made only when it's on or the Remote page asks.
    private val btPadLazy = lazy { BtPad(this) }
    val btPad by btPadLazy
    val btPadMade: Boolean get() = btPadLazy.isInitialized()
    val updates = Updates(this)
    val net = Netlink(this)
    val hub = Hub(this) // Calls, Messages and Photos on the computer: nothing runs until one is on
    val photos = PhotoBackup(this) // new camera photos to a paired Mac; nothing is copied until both sides turn it on
    init {
        // The socket is captured here, on the link thread, before this post. onMessage only has the JSON.
        link.offerPhotoBackup = { moduleOn("photos") && "photos" !in Modules.off(store) }
        link.backupIngress = { socket, m ->
            val owner = photos.capture(socket)
            val copy = photos.copyIn(m)
            main.post { photos.onIngress(owner, copy) }
        }
    }
    val share = FolderShare(this) // shared folders with the computer, both ways
    val tether = Tether(this) // Internet over USB: the computer's internet through the cable (only when it offers it)
    val phoneNet = PhoneNet(this) // this phone's internet for the computer (only when it asks, #361)
    val sound = PhoneSound(this) // this phone's sound there without wireless debugging
    val mirror = PhoneMirror(this) // this phone's screen there without wireless debugging
    val mirrorDrag = MirrorDrag(this) // the one file a gesture in that mirror holds
    val shots = Screenshots(this) // screenshots both ways, onto the other clipboard
    val nowPlaying = NowPlaying(this) // what plays here, for the computer's media controls
    val drop = Drop(this) // opt-in conversation with the devices of the paired computer
    val rezume = Rezume(this) // ReZume: go on with what's in use on the other device (off until turned on)
    val unlock = Unlock(this) // The phone authorizes Full KVM unlocks with its biometrics.
    val mesh = MeshMgr(this) // The mesh computers, refreshed while shown.
    val videoHandoff = VideoHandoff(this)
    val dev = DevCtl(this) // this phone's controls on the computer's Overview, the computer's on the Computer page
    private val appListLazy = lazy { AppList(this) } // the phone's apps, for the pages that pick some (Notifications, Banking apps)
    val appList by appListLazy
    val bank = BankGuard(this) // a banking app opened: debugging off, and TwinDesk exits (General › Banking apps)
    val silence = Silence(this) // Notifications › Silence together: Do not disturb here and the Mac's Focus, each way when switched on
    val pcMedia = PcMedia(this) // what plays on the computer: the Media page and a media notification here
    val taskAlerts = TaskAlerts(this) // terminal task alerts from the computer (TaskAlerts.kt, docs/local-api.md)
    val laptopPower = LaptopPower(this) // opt-in low laptop battery from the paired Mac (LaptopPower.kt)
    init { link.laptopPower = laptopPower }
    init { link.pairForgotten = { files.forgetHost(it) } }
    // Connect with Android: another phone, on a session of its own beside the computer's (Peer.kt).
    // Not a Feature: the computer's messages never reach it, nor its the computer.
    val peer = Peer(this)
    init { peer.link.cableOnly = { store.flag(CABLE_ONLY, false) } }
    // General › Modules (Modules.kt): the modules off when this process started; a page off isn't
    // shown and its features hear nothing from the computer.
    val modulesAtStart: Set<String> = Modules.off(store)
    fun moduleOn(id: String) = id in Modules.FIXED || id !in modulesAtStart
    private val features: List<Feature> = listOf(drop, net, sync, clip, notifs, companion, files, folderSync, fclip, info, apps, wake, adb, pointer, input, drive, screen, lockView, macSound, shortcuts, kvm, remote, hub, photos, share, sound, mirror, shots, nowPlaying, rezume, videoHandoff, dev, pcMedia, deck, silence, tether, phoneNet, mesh, unlock)
        .filter { f ->
            when (f) {
                clip, fclip -> moduleOn("clipboard")
                notifs, companion, silence -> moduleOn("notifications")
                rezume -> moduleOn("rezume")
                drop -> moduleOn("drop")
                remote -> moduleOn("remote")
                pcMedia, nowPlaying -> moduleOn("media")
                sound, macSound -> moduleOn("sound")
                hub -> listOf("calls", "messages", "photos", "fileaccess").any(::moduleOn)
                photos -> moduleOn("photos")
                deck -> moduleOn("deck")
                else -> true
            }
        }

    val host: Host? get() = if (link.connected) link.host else null
    val returning: Host? get() = if (!link.connected) returnHost() else null

    // Not after Exit (the notification's): Android brings the process back for the notification
    // listener or the Accessibility service, and nothing should start or show then. wake() (TwinService.start:
    // the app opened, the phone restarted, a cable) starts it again.
    @Volatile private var started = false
    internal val timers = Executors.newScheduledThreadPool(2) { r -> Thread(r, "td-timers").apply { isDaemon = true } }
    private var returnTimer: java.util.concurrent.ScheduledFuture<*>? = null
    private var returnTimerAt = 0L
    private var returnTimerGeneration = 0L
    private var bleTimer: java.util.concurrent.ScheduledFuture<*>? = null
    private var bleState: List<Boolean>? = null
    private var performanceTimer: java.util.concurrent.ScheduledFuture<*>? = null
    private val timerLock = Any()
    private val timerRefreshQueued = java.util.concurrent.atomic.AtomicBoolean()
    private val advertisingSettled = Runnable { requestTimers() }

    private fun lowPowerAdvertising() = lowPowerAdvertisingNeeded(
        interactive,
        link.pair != null || link.state == "connecting",
        android.os.SystemClock.elapsedRealtime() < fastAdvertisingUntil,
        discovery.found.values.any { it.os == "mac" } ||
            ble.found.values.any { it.os == "mac" } || serve.found.values.any { it.os == "mac" },
        link.connected,
    )

    private fun requestTimers() {
        if (!started || !timerRefreshQueued.compareAndSet(false, true)) return
        timers.execute {
            timerRefreshQueued.set(false)
            synchronized(timerLock) { updateTimers() }
        }
    }

    private fun canReturn(): Boolean {
        if (cableOnly) return false
        if (!returnTimerNeeded(inBackground(), link.connected, link.state == "connecting", link.pair != null, peer.connected)) return false
        val node = returnEmbeddedNode() ?: return true
        if (returnHost()?.let { preferredHomeRoute(it, allowSaved = false) } != null) return true
        return MainActivity.shown && embeddedNetwork.online(node)
    }

    private fun updateTimers() {
        peer.updateTicker()
        val returning = canReturn() && returnHost() != null
        val deadline = returnAfter
        if (returning && (returnTimer == null || returnTimerAt != deadline)) {
            returnTimer?.cancel(false)
            returnTimerAt = deadline
            val generation = ++returnTimerGeneration
            returnTimer = timers.schedule({
                runCatching { returnTick() }.onFailure { Log.e("TwinDesk", "reconnect", it) }
                synchronized(timerLock) {
                    if (returnTimerGeneration == generation) returnTimer = null
                }
                requestTimers()
            }, (deadline - System.currentTimeMillis()).coerceAtLeast(0L), TimeUnit.MILLISECONDS)
        } else if (!returning && returnTimer != null) {
            returnTimerGeneration++
            returnTimer?.cancel(false)
            returnTimer = null
        }
        if (awayAttempts > 0 && bleOn) {
            val h = returnHost()
            if (h != null && (ble.get(h.id) != null || serve.get(h.id) != null)) {
                timers.execute { if (awayAttempts > 0) retryReturnNow() }
            }
        }
        val state = listOf(bleOn, ble.radioOn, ble.allowed(), serve.allowed(), link.connected, link.ble,
            peer.connected, bleWifiOff && net.via == "Wi-Fi", link.hasBluetoothFallback, lowPowerAdvertising())
        if (state != bleState) {
            bleState = state
            bleTimer?.cancel(false)
            val job = Runnable { runCatching { bleTick() }.onFailure { Log.e("TwinDesk", "ble", it) } }
            bleTimer = if (bleTimerNeeded(bleOn, ble.radioOn, ble.allowed() || serve.allowed(), link.connected, link.ble) || (link.connected && bleWifiOff && net.via == "Wi-Fi" && link.hasBluetoothFallback)) {
                timers.scheduleWithFixedDelay(job, 0, 2, TimeUnit.SECONDS)
            } else { timers.execute(job); null }
        }
        // The locks are renewed every 2 s only while a network session is up with the setting on;
        // with no reason for them the tick stops, and one last run lets go of what it held.
        if (performanceTimerNeeded(performance, link.connected, link.ble)) {
            if (performanceTimer == null) {
                performanceTimer = timers.scheduleWithFixedDelay(
                    { runCatching { performanceTick() }.onFailure { Log.e("TwinDesk", "performance", it) } },
                    2, 2, TimeUnit.SECONDS,
                )
            }
        } else if (performanceTimer != null) {
            performanceTimer?.cancel(false)
            performanceTimer = null
            performanceTick()
        }
    }
    private fun start() {
        if (started || store.flag("exited", false)) return
        started = true
        registerRebuildableCaches()
        if (!cableOnly) discovery.start()
        runCatching { peer.start() }.onFailure { Log.e("TwinDesk", "peer", it) }
        if (cableOnly) runCatching { peer.suspendForCable() }
        Notify.channels(ctx)
        runCatching { localSend.start() }.onFailure { Log.e("TwinDesk", "localsend", it) }
        if (cableOnly) runCatching { localSend.reconcile() }
        updates.start()
        if (!cableOnly && store.flag("remote.btpad", false)) btPad.start()
        runCatching { bank.start() }.onFailure { Log.e("TwinDesk", "bank", it) }
        // Quiet links (Link.kt, shared/quiet.js, #143): what keeps the session pinging every second.
        // Clipboard, notifications and cursor sharing switched on don't: their messages go when
        // something happens, and a message makes the link active at once.
        link.keepPinging = performance
        link.busyReason = {
            when {
                screen.viewing -> "viewer"
                lockView.active -> "lock-view"
                adb.viewed -> "adb-view"
                remote.active -> "remote"
                files.moving -> "files"
                SoundService.running != null -> "media-service"
                interactive && MainActivity.shown -> "activity"
                else -> null
            }
        }
        registerScreenReceiver()
        requestTimers()
    }

    private fun registerScreenReceiver() {
        // The screen came on or the phone was unlocked: look at the session now (a dead one is found
        // within seconds instead of at the next quiet ping).
        runCatching {
            ctx.registerReceiver(object : android.content.BroadcastReceiver() {
                override fun onReceive(c: Context, i: android.content.Intent) {
                    when (i.action) {
                        android.content.Intent.ACTION_SCREEN_OFF -> {
                            link.nudge()
                            rezume.onScreen(false)
                            localSend.onScreen(false)
                        }
                        android.content.Intent.ACTION_SCREEN_ON, android.content.Intent.ACTION_USER_PRESENT -> {
                            if (i.action == android.content.Intent.ACTION_SCREEN_ON) embeddedNetwork.wakePoll()
                            link.wake()
                            timers.execute { retryReturnNow() }
                            rezume.onScreen(true)
                            localSend.onScreen(true)
                        }
                    }
                    requestTimers()
                }
            }, android.content.IntentFilter().apply { addAction(android.content.Intent.ACTION_SCREEN_ON); addAction(android.content.Intent.ACTION_SCREEN_OFF); addAction(android.content.Intent.ACTION_USER_PRESENT); addAction(android.bluetooth.BluetoothAdapter.ACTION_STATE_CHANGED) })
        }
    }

    private fun registerRebuildableCaches() {
        ctx.applicationContext.registerComponentCallbacks(object : android.content.ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) = RebuildableCaches.trim(level)
            @Suppress("DEPRECATION")
            override fun onLowMemory() = RebuildableCaches.trim(android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
            override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {}
        })
        registerPhoneRebuildableCaches(
            deck = { deckIconCache.clear() },
            appList = appListLazy,
            appListDrop = { appList.clearIcons() },
            rezume = { rezume.clearIcons() },
        )
    }

    // General › Connections › Prioritize performance over battery life (off): on, the session pings
    // every second even when nothing is in use (as before); off, an idle one goes quiet.
    var performance: Boolean
        get() = store.flag("performance", false)
        set(on) { store.setFlag("performance", on); link.keepPinging = on; changed() }

    // General › Connections › Reconnect in the background (on): a session that dropped by accident is
    // taken up again with TwinDesk closed. Off: only once TwinDesk is opened (foreground()).
    // General › Tailscale (Tailnet.kt): on unless switched off.
    var tailscale: Boolean
        get() = store.flag("tailscale", true)
        set(on) { store.setFlag("tailscale", on); changed() }
    var reconnectBg: Boolean
        get() = store.flag("reconnectBg", true)
        set(on) { store.setFlag("reconnectBg", on); changed() }

    // Connection › USB cable only (off). Wireless dials, scans and listeners stay down.
    // The saved preference is committed before anything is torn down.
    var cableOnly: Boolean
        get() = store.flag(CABLE_ONLY, false)
        set(on) { applyCableOnly(on) }

    @Synchronized
    private fun applyCableOnly(on: Boolean) {
        if (on == store.flag(CABLE_ONLY, false)) return
        if (!store.commitFlag(CABLE_ONLY, on)) return
        // The policy is committed first, so the laptop watch must retire on this same turn, before
        // any queued wireless frame can still renew it.
        laptopPower.transportChanged()
        if (on) {
            suspendWireless()
            adb.check()
        } else restoreWireless()
        adb.sendState()
        if (link.wired && link.connected) {
            link.send(JSONObject().put("t", "phone.wired").put("nonce", wiredNonce).put("cable", if (on) 1 else 0))
        }
        changed()
    }

    // A cable-only screen or sound offer is the desktop relay on the verified adb-reverse session.
    // Direct ICE, or any offer while the session is not that cable, is not the cable.
    internal fun cableMediaOk(m: JSONObject): Boolean {
        if (!cableOnly) return true
        if (!link.wired) return false
        val ice = m.optJSONObject("ice") ?: return false
        if (ice.optString("iceTransportPolicy") != "relay") return false
        val servers = ice.optJSONArray("iceServers") ?: return false
        if (servers.length() !in 1..2) return false
        return (0 until servers.length()).all { index ->
            val url = servers.optJSONObject(index)?.opt("urls") as? String ?: return@all false
            val port = CABLE_TURN.matchEntire(url)?.groupValues?.get(1)?.toIntOrNull()
            port != null && port in 1..65535
        }
    }

    @Synchronized
    private fun invalidateInFlight() {
        returnGeneration++
        resumeUntil = 0L
        resumeHost = null
        resumeLater = null
        embeddedTargetId = null
    }

    private var resumeEmbeddedAfterCable: Boolean? = null

    // Does not sign out, forget a pair, or clear an explicit Stop. A live cable session stays.
    private fun suspendWireless() {
        resumeEmbeddedAfterCable = embeddedNetwork.enabled
        invalidateInFlight()
        runCatching { discovery.stop() }
        runCatching { ble.stop() }
        runCatching { serve.stop() }
        runCatching { net.onClosed() }
        phoneNet.onClosed()
        if (btPadMade) runCatching { btPad.stop() }
        runCatching { peer.suspendForCable() }
        runCatching { localSend.reconcile() }
        link.dropWirelessRoutes()
        runCatching { embeddedNetwork.stop(signOut = false) }
    }

    // Brings back what the person had switched on. A return that Stop removed stays removed.
    private fun restoreWireless() {
        if (!started) return
        if (store.flag("remote.btpad", false)) runCatching { btPad.start() }
        runCatching { discovery.start() }
        runCatching { peer.restoreAfterCable() }
        runCatching { localSend.reconcile() }
        val resumeEmbedded = resumeEmbeddedAfterCable
        resumeEmbeddedAfterCable = null
        if (resumeEmbedded == true) embeddedNetwork.start(false)
        else if (resumeEmbedded == null) embeddedNetwork.restore()
    }

    @Volatile private var resumeLater: Host? = null

    // MainActivity on screen: a session put off by Reconnect in the background, and a look at the
    // current one.
    fun foreground(reconnect: Boolean = true) {
        if (!cableOnly) {
            if (embeddedNetwork.enabled) embeddedNetwork.wakePoll() else embeddedNetwork.restore()
        }
        requestTimers()
        bank.opened() // Banking apps: Restore when TwinDesk opens
        link.wake()
        if (cableOnly || !reconnect) return
        if (link.connected && link.embedded) timers.execute { preferHomeWifi() }
        if (returnHost() != null) { timers.execute { retryReturnNow() }; return }
        val h = resumeLater ?: return
        resumeLater = null
        if (link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        val known = store.hosts().find { it.id == h.id } ?: return
        Log.i("TwinDesk", "opened: reconnecting to ${known.name}")
        // The dial runs later on bg and Link's queue. Disconnect or another connection choice
        // after this point bumps returnGeneration, so the queued resume must not dial then.
        val generation = returnGeneration
        bg.execute { connect(known, false) { generation == returnGeneration } }
    }
    fun background() {
        if ((link.embedded && link.host != null) || (returnHost() != null && inBackground())) link.pauseConnecting()
        requestTimers()
    }
    // A linked computer came near (CompanionLink): the return to it starts now rather than at the next
    // tick. Only a return (a Mac this phone was in a session with, never taking over): nothing else.
    fun near() {
        if (bank.pending) return // a banking app is open: connecting would turn debugging back on under it
        link.wake()
        retryReturnNow()
    }
    private fun inBackground() = !reconnectBg && !MainActivity.shown

    // Every 2 s: Bluetooth scans while it may be needed (not connected, or connected through it),
    // and a session through Bluetooth tries the computer's LAN addresses from discovery or from
    // the authenticated Bluetooth link. On the same Wi-Fi, with General's Turn off Bluetooth
    // on Wi-Fi connections on, Bluetooth goes altogether (its fallback, then its links): the Wi-Fi
    // dropping ends the session, which comes back over Bluetooth (resume). On a group Netlink made,
    // or a USB cable, it stays as the fallback.
    private val bleReconcile = Any()

    private fun bleTick() = synchronized(bleReconcile) {
        if (cableOnly) {
            ble.scan(false)
            serve.advertise(false, lowPower = lowPowerAdvertising())
            return
        }
        ble.prune()
        if (bleWifiOff && link.connected && net.via == "Wi-Fi") {
            link.dropAlt()
            ble.trim()
            serve.trim()
        }
        val want = bleOn && ble.allowed() && ble.radioOn && (!link.connected || link.ble)
        ble.scan(want)
        if (!bleOn && ble.found.isNotEmpty()) ble.stop()
        serve.advertise(bleOn && serve.allowed() && ble.radioOn && !link.connected && !peer.connected, lowPower = lowPowerAdvertising()) // a phone holds the session: computers wait
        if (!bleOn && serve.found.isNotEmpty()) serve.stop()
        if (link.connected && !link.ble) screen.onWifi()
        if (link.connected && link.ble) link.resume { id -> discovery.found[id]?.let { it.address to it.port } }
    }

    // Computers near: on the network, then the ones only Bluetooth sees.
    fun nearby(): List<Found> {
        val net = discovery.list()
        val near = net + ble.found.values.filter { b -> bleOn && net.none { it.id == b.id } }.sortedBy { it.name }
        return near + serve.found.values.filter { b -> bleOn && near.none { it.id == b.id } }.sortedBy { it.name }
    }

    fun isNear(id: String) = discovery.found.containsKey(id) || (bleOn && (ble.found.containsKey(id) || serve.found.containsKey(id)))

    // Wi-Fi out of power save while a screen streams either way, or the Remote is in use (power
    // save adds 50–200 ms bursts).
    private val wifiFast by lazy { WifiFast(ctx) }

    // General › Run in the background (on by default): connected with the app closed, and started with
    // the phone. Off: only while the app is open (swiping it away stops TwinDesk, as Exit does).
    var background: Boolean
        get() = store.flag("background", true)
        set(on) { store.setFlag("background", on); changed() }

    // General › Language: the pages redraw at once (tr() reads I18n.lang); the notification
    // channels' names and the status notification follow.
    fun setLanguage(code: String) {
        I18n.choose(code, store)
        Notify.channels(ctx)
        changed()
    }

    fun changed() {
        // (runCatching: discovery may report before every feature exists)
        val pcFast = !cableOnly && link.connected && !link.wired && (screen.viewing || adb.viewed || remote.active)
        val peerFast = !cableOnly && peer.connected && (
            PeerScreen.viewer != null ||
            PeerScreen.screenActive ||
            PeerScreen.standaloneSoundActive ||
            peer.isPlayingAudio ||
            peer.isCapturingAudio
        )
        runCatching { wifiFast.hold(pcFast || peerFast) }
        runCatching { link.nudge() } // a hold started or ended: the computer hears within a tick
        requestTimers()
        uiChanged()
        MacWidget.changed(ctx)
        main.post { TwinService.refresh(ctx); if (started) bank.checkSoon() }
    }

    // A feature changed only what the screens show: redraw without nudging the computer into an
    // extra heartbeat (Core.changed also asks the link to send).
    fun uiChanged() {
        version.value++
    }

    // Through Bluetooth, files wait for Wi-Fi (Netlink.holdOut).
    fun send(m: JSONObject): Boolean = net.holdOut(m) || link.send(m)

    fun hosts(): List<Host> = store.hosts()

    // A cellular default route also matches stale LAN addresses. Keep local-only Wi-Fi
    // and Ethernet (including networks without Internet) ahead of the embedded route.
    @Suppress("DEPRECATION")
    private fun cellularOnly(): Boolean = runCatching {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return false
        val active = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        active.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
            cm.allNetworks.none { network ->
                val caps = cm.getNetworkCapabilities(network) ?: return@none false
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) &&
                    cm.getLinkProperties(network)?.linkAddresses?.isNotEmpty() == true
            }
    }.getOrDefault(false)

    private fun hasLegacyRoute(h: Host) = h.relay != null ||
        ((Tailnet.isTailnet(h.address) || tailscale && Tailnet.address(h) != null) && Tailnet.onIt())

    // The Network card can switch this exact Mac. Ordinary Connect keeps a working session.
    @Synchronized fun connect(h: Host) {
        if (cableOnly) return
        if (link.connected && link.host?.id == h.id && link.host?.fp == h.fp) return
        var skipNet = false
        if (h.os == "mac") {
            val saved = store.hosts().firstOrNull { it.sameEmbeddedPair(h) } ?: return
            // Keep the ordinary Connect action for an available legacy route; the Network card
            // always offers its own route for the selected Mac.
            if (!hasLegacyRoute(saved)) {
                val noAddress = saved.address.isBlank() && !isNear(saved.id)
                // Neither a cached beacon nor a visible Bluetooth radio proves a local IP route.
                skipNet = cellularOnly()
                if ((noAddress || skipNet) && connectEmbedded(saved)) return
            }
        }
        stopReturn()
        connect(h, skipNet)
    }

    @Synchronized
    internal fun connectFromWidget(request: MacWidget.Request): MacWidget.ConnectResult {
        val unavailable = MacWidget.ConnectResult.UNAVAILABLE
        if (cableOnly) return unavailable
        if (!MainActivity.shown || bank.pending || link.connected || link.state == "connecting" ||
            link.pair != null || peer.connected) return unavailable
        val saved = MacWidget.saved(ctx, store, request) ?: return unavailable
        val current = { MacWidget.saved(ctx, store, request)?.sameWidgetPair(saved) == true }
        val near = discovery.found[saved.id]?.fp == saved.fp || bleOn && (ble.get(saved.id) != null || serve.get(saved.id) != null)
        if (!near && !link.isNetemPeer(saved)) {
            val nodes = embeddedCandidates(saved)
            if (nodes.isNotEmpty()) return if (connectSavedEmbedded(saved, nodes, widgetAdmit = current))
                MacWidget.ConnectResult.STARTED else unavailable
            if (saved.embeddedNode != null && embeddedNetwork.status.state == "starting")
                return MacWidget.ConnectResult.WAITING_FOR_NETWORK
            val legacy = saved.relay != null ||
                (tailscale && Tailnet.address(saved)?.let { it != saved.address } == true && Tailnet.onIt())
            if (saved.address.isBlank() && !legacy) return unavailable
        }
        stopReturn()
        resumeHost = null
        resumeLater = null
        val generation = returnGeneration
        val queued = connect(saved, false) {
            generation == returnGeneration && !link.connected && link.pair == null && !peer.connected && current()
        }
        return if (queued) MacWidget.ConnectResult.STARTED else unavailable
    }

    @Synchronized
    internal fun connectEmbedded(h: Host): Boolean = connectSavedEmbedded(h, embeddedCandidates(h))

    internal fun canConnectEmbedded(h: Host): Boolean =
        !cableOnly && !peer.connected && (!link.connected || link.host?.sameEmbeddedPair(h) == true) && embeddedCandidates(h).isNotEmpty()

    private fun connectSavedEmbedded(h: Host, nodes: List<String>, fromQr: Boolean = false,
                                     widgetAdmit: (() -> Boolean)? = null): Boolean {
        if (cableOnly) return false
        val saved = savedEmbeddedHost(h) ?: return false
        if (nodes.isEmpty() || (!fromQr && !MainActivity.shown) || peer.connected || link.isNetemPeer(saved)) return false
        val same = link.host?.sameEmbeddedPair(saved) == true
        if (link.state == "connecting") return same
        if (link.pair != null || (link.connected && !same)) return false
        if (link.connected && link.embedded) return true
        val candidates = nextEmbeddedCandidates(saved, nodes)
        val manualWifi = homeRoute(saved)?.network
        stopReturn(invalidateLink = !link.connected)
        manualEmbeddedWifi = manualWifi
        resumeUntil = 0
        resumeHost = null
        resumeLater = null
        embeddedTargetId = saved.id
        val gen = returnGeneration
        link.connectEmbedded(embeddedNetwork, candidates, saved) {
            val current = gen == returnGeneration && !peer.connected && savedEmbeddedHost(saved) != null &&
                widgetAdmit?.invoke() != false
            link.denyCode = if (current && !fromQr && !MainActivity.shown) "paused" else "local"
            current && (fromQr || MainActivity.shown)
        }
        return true
    }

    private fun embeddedCandidates(h: Host): List<String> {
        if (h.os != "mac" || h.token.isBlank() || link.isNetemPeer(h)) return emptyList()
        return embeddedNetwork.onlineCandidates(h.embeddedNode)
    }

    private fun nextEmbeddedCandidates(h: Host, nodes: List<String>): List<String> {
        if (nodes.size <= EMBEDDED_CANDIDATES_PER_DIAL) return nodes
        val offset = (embeddedCandidateOffsets[h.id] ?: 0) % nodes.size
        val next = List(EMBEDDED_CANDIDATES_PER_DIAL) { nodes[(offset + it) % nodes.size] }
        embeddedCandidateOffsets[h.id] = (offset + next.size) % nodes.size
        return next
    }

    private fun canReconnectEmbedded(previous: Host, offer: EmbeddedOffer): Boolean =
        previous.os == "mac" && previous.fp == offer.pin && !link.isNetemPeer(previous) &&
            (previous.embeddedNode == null || previous.embeddedNode == offer.node) &&
            !link.embeddedPairRejected(previous)

    @Synchronized
    internal fun canReconnectEmbedded(offer: EmbeddedOffer): Boolean =
        store.hosts().find { it.id == offer.id }?.let { canReconnectEmbedded(it, offer) } == true

    // mayPair: a Mac that isn't already paired and eligible for a plain reconnect may be paired now
    // (scanned in TwinDesk, or confirmed in QrActivity's dialog). Checked here too, so an unapproved
    // external link or a host forgotten meanwhile cannot start a new pairing.
    @Synchronized
    internal fun pairEmbedded(offer: EmbeddedOffer, mayPair: Boolean = false): Boolean {
        if (cableOnly) return false
        if (peer.connected || !embeddedNetwork.online(offer.node) || NetemRoute.configured?.peer == offer.id) return false
        val previous = store.hosts().find { it.id == offer.id }
        if (previous?.let { it.os != "mac" || it.fp != offer.pin || link.isNetemPeer(it) } == true) return false
        if (previous != null && canReconnectEmbedded(previous, offer)) {
            return connectSavedEmbedded(previous, listOf(offer.node), fromQr = true)
        }
        if (!mayPair) return false
        stopReturn()
        resumeUntil = 0
        resumeHost = null
        resumeLater = null
        invite?.let { discovery.clearInvite(it.id) }
        invite = null
        embeddedTargetId = offer.id
        val gen = returnGeneration
        link.connectEmbedded(embeddedNetwork, listOf(offer.node), null, offer) {
            gen == returnGeneration && !peer.connected
        }
        return true
    }

    @Synchronized
    internal fun stopEmbedded(signOut: Boolean) {
        if (resumeEmbeddedAfterCable != null) resumeEmbeddedAfterCable = false
        synchronized(store) {
            val goodbye = if (embeddedTargetId != null || link.embedded || returnEmbeddedNode() != null) {
                stopReturn(invalidateLink = link.embedded || !link.connected)
                link.disconnectEmbedded()
            } else null
            embeddedNetwork.stop(signOut, goodbye)
        }
    }

    private fun savedEmbeddedHost(h: Host): Host? = store.hosts().firstOrNull {
        it.sameEmbeddedPair(h)
    }

    // On cellular alone or after a failed network attempt, ignore a stale LAN beacon.
    private fun connect(h: Host, skipNet: Boolean, admit: (() -> Boolean)? = null): Boolean {
        if (cableOnly || admit?.invoke() == false || store.savedPair(h) == null) return false
        resumeUntil = 0
        link.pairedNetemHost(h)?.let {
            triedNet = true
            link.connect(it, admit = admit)
            return true
        }
        // The computer's screen, input and sound through ADB need wireless debugging: switch it on as
        // we connect (unless that computer said it doesn't use it: all through Native there).
        if (adb.canEnable && !adb.wifiDebugging && adb.neededBy(h) && !bank.pending) adb.enable(true)
        val seen = if (skipNet) null else discovery.found[h.id]?.takeIf { admit == null || it.fp == h.fp }
        val target = if (seen != null && admit != null) h.copy(address = seen.address, port = seen.port) else h
        if (admit == null && seen != null && (seen.address != h.address || seen.port != h.port)) {
            synchronized(store) {
                val saved = store.savedPair(h) ?: return false
                h.address = seen.address
                h.port = seen.port
                store.putHost(saved.copy(address = seen.address, port = seen.port))
            }
        }
        // Not on this network but near: through Bluetooth (a PC's link to us first: blePipe).
        val viaBle = seen == null && bleOn && (serve.get(h.id) != null || ble.get(h.id) != null)
        triedNet = !viaBle
        if (viaBle) {
            bg.execute {
                if (cableOnly || admit?.invoke() == false) return@execute
                val port = blePipe(h.id)
                if (port != null) link.connect(target, blePort = port, admit = admit)
                else if (target.address != "127.0.0.1" && (admit == null || target.address.isNotBlank())) link.connect(target, admit = admit)
                // Paired over Bluetooth or the cable only: no address to dial, so no onClosed to schedule
                // the next resume. A resume (it has an admit and its host) tries again itself while its
                // window is open; resumeUntil is 0 until resume() has put it back, and Disconnect fails
                // the admit. A Connect made here gets no retry, so it says why.
                else if (admit != null && resumeHost?.id == h.id) {
                    if (admit() && (resumeUntil == 0L || System.currentTimeMillis() <= resumeUntil)) bg.schedule({ resume() }, 1500, TimeUnit.MILLISECONDS)
                }
                // An attempt cancelled while the pipe was opening (Disconnect, another choice of
                // connection) needs no message: whoever cancelled it knows, and idle is already shown.
                else if (admit?.invoke() != false) link.unreachable(tr("Couldn’t connect to {address}{reason}.", "address" to h.name, "reason" to ""))
            }
            return true
        }
        // Not seen on this network: every other Connect through Tailscale, when both are on it (#161).
        // The address is for this attempt only (a copy); discovery puts the network's back.
        if (seen == null && tailscale) {
            tailTurn = !tailTurn
            val t = Tailnet.address(h)
            if ((tailTurn || (admit != null && target.address.isBlank() && h.relay == null)) && t != null && t != h.address && Tailnet.onIt()) {
                Log.i("TwinDesk", "${h.name} isn’t on this network: through Tailscale")
                link.connect(h.copy(address = t), admit = admit)
                return true
            }
        }
        // Not seen here either way: every other Connect through the computer's own relay, if it has one.
        val r = h.relay
        if (seen == null && r != null) {
            relayTurn = !relayTurn
            if (relayTurn || (admit != null && target.address.isBlank())) {
                bg.execute {
                    if (cableOnly || admit?.invoke() == false) return@execute
                    val port = Relay.open(r)
                    if (port != null) {
                        Log.i("TwinDesk", "${h.name} isn’t on this network: through its relay")
                        link.connect(h.copy(address = "127.0.0.1", port = port), admit = admit)
                    } else if (admit == null || target.address.isNotBlank()) link.connect(target, admit = admit)
                }
                return true
            }
        }
        if (admit != null && target.address.isBlank()) return false
        link.connect(target, admit = admit)
        return true
    }
    @Volatile private var tailTurn = false
    @Volatile private var relayTurn = false

    // A PC opened a pipe on its own (its Pair or Connect, an invite): a paired one connects through
    // it now, an unpaired one is shown as an invite (Pair asks it for a pipe again).
    private fun onServeOpen(f: Found, port: Int): Boolean {
        if (cableOnly) return false
        val h = store.hosts().find { it.id == f.id }
        if (h == null || link.connected || link.state == "connecting" || link.pair != null || peer.connected) {
            if (h == null) onInvite(f.copy(invited = true))
            return false
        }
        if (link.isNetemPeer(h)) return false
        Log.i("TwinDesk", "${f.name} opened a Bluetooth pipe: connecting")
        stopReturn()
        resumeUntil = 0
        link.connect(h, blePort = port)
        return true
    }

    // The computer found this device on a USB cable (adb reverse to its port, then a broadcast:
    // WiredReceiver): take the session through the cable, also from a Wi-Fi session with it. Not
    // paired with it yet: pair through the cable (no Wi-Fi needed), then the session follows.
    fun connectWired(id: String, port: Int, nonce: String, name: String) {
        if (link.host?.id == id && link.wired && link.state in setOf("connected", "connecting")) return
        if (peer.connected) { Log.i("TwinDesk", "USB: ${name.ifEmpty { id }} found, but another phone is connected"); return }
        val h = store.hosts().find { it.id == id }
        if (h != null && link.isNetemPeer(h)) return
        if (h == null) {
            if (link.pair != null && link.pair?.phase != "failed") { Log.i("TwinDesk", "USB: already pairing"); return }
            Log.i("TwinDesk", "USB: pairing with ${name.ifEmpty { id }} through the cable")
            stopReturn()
            resumeUntil = 0
            wiredNonce = nonce
            invite?.let { discovery.clearInvite(it.id) }
            invite = null
            link.startPairing("127.0.0.1", port, name.ifEmpty { "Computer" }, nonce)
            return
        }
        Log.i("TwinDesk", "USB: connecting to ${h.name} through the cable")
        stopReturn()
        resumeUntil = 0
        wiredNonce = nonce
        link.connect(h, port)
    }
    @Volatile private var wiredNonce = ""

    // The computer's pairing QR code, scanned here (QrActivity): the first of its addresses that
    // answers, then pairing with its nonce (only Allow there, as on the cable). A computer already
    // paired connects where discovery sees it or at its stored address; only when neither answers,
    // at the code's address. Nothing is stored before the session is welcomed, and the session pins
    // the computer's certificate, so another machine there fails: a link can't re-point the pairing.
    // Once welcomed the address is the computer's own and is saved: one that moved is found again.
    // A computer not paired yet is saved only under the code's id (Link.onPairOk).
    // mayPair: a computer that isn't paired may be paired now (scanned in TwinDesk, or the person said
    // Pair in QrActivity's dialog). Checked here too, so one forgotten meanwhile isn't paired again.
    // false: none of them answers from this network, or it isn't paired and may not be.
    fun connectQr(id: String, addrs: List<String>, port: Int, nonce: String, name: String, mayPair: Boolean): Boolean {
        if (cableOnly) return false
        if (id.isBlank() || port !in 1..65535) return false
        val answers = { a: String, p: Int ->
            runCatching { java.net.Socket().use { s -> s.connect(java.net.InetSocketAddress(a, p), 800) }; true }.getOrDefault(false)
        }
        store.hosts().find { it.id == id }?.let { h ->
            val use = if (discovery.found[h.id] != null || answers(h.address, h.port)) h
                else addrs.firstOrNull { answers(it, port) }?.let { h.copy(address = it, port = port) } ?: return false
            Log.i("TwinDesk", "QR: connecting to ${h.name}")
            connect(use)
            return true
        }
        if (!mayPair) return false
        val address = addrs.firstOrNull { answers(it, port) } ?: return false
        stopReturn()
        resumeUntil = 0
        Log.i("TwinDesk", "QR: pairing with ${name.ifEmpty { id }} at $address")
        invite?.let { discovery.clearInvite(it.id) }
        invite = null
        link.startPairing(address, port, name.ifEmpty { "Computer" }, nonce, qr = true, id = id)
        return true
    }

    fun disconnect() {
        screen.stopViewerRecovery()
        silence.stop() // the phone silenced for the computer is let go now (and the computer told)
        synchronized(store) { link.invalidateReturn() }
        stopReturn()
        resumeUntil = 0
        resumeHost = null
        resumeLater = null
        link.disconnect() // parting first, so a queue flush already in flight cannot send
        clip.abandonQueue()
    }

    // Another paired computer, while connected: this one is let go (bye), then that one.
    fun switchTo(h: Host) {
        disconnect()
        connect(h)
    }

    fun pair(f: Found) {
        if (cableOnly) return
        if (f.address.isBlank() || (!f.address.startsWith("blp:") && !f.address.startsWith("ble:") && f.port !in 1..65535)) return
        invite = null
        discovery.clearInvite(f.id)
        if (f.address.startsWith("blp:") || f.address.startsWith("ble:")) {
            // Through Bluetooth: "Connecting…" at once (the pipe takes a few seconds), and why when it
            // doesn't open (it used to say nothing, so Pair looked dead).
            link.pairOpening(f.name)
            bg.execute {
                val port = blePipe(f.id)
                if (link.pair?.phase != "connecting" || link.pair?.port != 0) return@execute // cancelled meanwhile
                if (port != null) { stopReturn(); link.startPairing("127.0.0.1", port, f.name, viaBle = true) }
                else link.pairUnreachable(tr("{name} didn’t answer over Bluetooth. Open TwinDesk on it, or put both on the same Wi-Fi, then Pair again.", "name" to f.name))
            }
            return
        }
        stopReturn()
        link.startPairing(f.address, f.port, f.name)
    }

    // A pipe to a computer near over Bluetooth: through the link a PC holds to us (BleServe) first,
    // as it is up already, else to the computer's own advertising (Ble), which a PC's Bluetooth
    // often can't keep up (it was tried first, and Pair failed in silence when it was stale).
    private fun blePipe(id: String): Int? =
        (if (serve.get(id) != null) serve.open(id) else null) ?: (if (ble.get(id) != null) ble.open(id) else null)

    fun pairAddress(address: String) {
        if (cableOnly) return
        val use = address.trim()
        if (use.isEmpty()) return
        stopReturn()
        link.startPairing(use, Proto.PORT, use)
    }

    fun dismissInvite() {
        invite?.let { discovery.clearInvite(it.id) }
        invite = null
        changed()
    }

    @Synchronized
    fun forget(id: String) {
        embeddedCandidateOffsets.remove(id)
        screen.forgetViewerRecovery(id)
        clip.forgetQueue(id)
        photos.forget(id)
        silence.forget(id)
        companion.forget(id)
        taskAlerts.forget(id)
        laptopPower.forget(id)
        unlock.forget(id)
        // A person's Forget drops every direction: the reverse guest token and the peer session
        // too, not only the computer's own saved pair.
        peer.forget(id)
        files.forgetHost(id)
        synchronized(store) {
            if (returnHost()?.id == id || embeddedTargetId == id) stopReturn()
            link.disconnectEmbedded(id)
            if (link.host?.id == id && !link.embedded) link.disconnect()
            store.forgetHostClearingCredentials(id)
        }
        // Again, now that the record is gone: a flush that ran since the first call may have put an
        // entry back while the pairing was still saved.
        files.forgetHost(id)
        changed()
    }

    private fun onInvite(f: Found) {
        if (cableOnly) return
        if (embeddedTargetId != null || link.embedded || returnEmbeddedNode() != null) return
        val h = store.hosts().find { it.id == f.id }
        if (h != null) {
            // A phone holds the session (one at a time): the computer waits; Connect here takes it back.
            if (peer.connected) { Log.i("TwinDesk", "invite from ${f.name}: a phone holds the session"); return }
            Log.i("TwinDesk", "invite from ${f.name}: connecting")
            if (link.host?.id == h.id && (link.state == "connected" || link.state == "connecting")) return
            if (!f.address.startsWith("ble:") && !f.address.startsWith("blp:")) {
                h.address = f.address
                h.port = f.port
            }
            stopReturn()
            connect(h, false)
            return
        }
        if (link.pair != null) return
        invite = f
        Notify.invite(ctx, f.name)
        changed()
    }

    // ---- Link.Events ----

    override fun onChange() {
        discovery.sessionChanged(link.connected)
        debugLog.routeChanged()
        if (link.connected && !link.ble) screen.onWifi()
        screen.doctorLinkChanged()
        // A resume, fallback or replacement changes the route tenure under the viewer: retire
        // Apps rows and waits bound to the old one even before the next screen.state arrives.
        screen.dockApps.onState()
        runCatching { share.linkChanged() } // the session moved (Bluetooth <-> Wi-Fi): shared folders follow
        lockView.linkChanged()
        tether.linkChanged()
        hub.photoMoveRouteChanged()
        files.photoRouteChanged()
        files.destinationRouteChanged()
        drop.linkChanged()
        runCatching { photos.linkChanged() } // … and a camera-photo backup bound to the previous socket
        runCatching { remote.linkChanged() } // … and the Remote page's pace
        runCatching { taskAlerts.linkChanged() }
        runCatching { laptopPower.linkChanged() }
        changed()
    }

    override fun onRouteResumed() {
        dev.bindRoute(resumed = true)
        if (moduleOn("sound")) macSound.watchOutputs()
        onChange()
    }

    override fun onWelcome(host: Host) {
        debugLog.record(DebugLog.Event.COMPUTER_CONNECTED)
        Log.i("TwinDesk", "session with ${host.name}")
        rememberReturn(host, link.sessionMarker())
        resumeUntil = 0
        Notify.cancelInvite(ctx)
        // One session: a phone's ends (Peer.started ends ours the other way).
        if (peer.connected) { Log.i("TwinDesk", "ending the phone session for ${host.name}"); peer.disconnect() }
        // Tells the computer which of its USB devices this is (its screen and input use that one).
        if (link.wired) link.send(JSONObject().put("t", "phone.wired").put("nonce", wiredNonce).put("cable", if (cableOnly) 1 else 0))
        // Paired through the cable: its network address once discovery has seen it.
        val seen = discovery.found[host.id]
        if (!link.embedded && host.address == "127.0.0.1" && seen != null) {
            synchronized(store) {
                val saved = store.savedPair(host)
                if (saved != null) {
                    host.address = seen.address
                    host.port = seen.port
                    store.putHost(saved.copy(address = seen.address, port = seen.port))
                }
            }
        }
        for (f in features) runCatching { f.onWelcome(host) }.onFailure { Log.e("TwinDesk", "welcome", it) }
        updates.fork.onWelcome(host)
        changed()
        if (link.embedded) timers.execute { preferHomeWifi() }
    }

    override fun onEmbeddedMediaReady(route: Link.TrustedRoute) {
        main.post {
            if (!link.embeddedMediaReady(route)) return@post
            screen.onEmbeddedMediaReady(route)
            macSound.sendPolicy(route)
            adb.sendState()
            bg.execute { share.sync() }
        }
    }

    override fun dockAdmission() = screen.dockAdmission()

    override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: okhttp3.WebSocket) =
        onMessage(m, route, source, dockAdmission())

    override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: okhttp3.WebSocket, policy: Link.TrustedRoute?) {
        val fromEmbedded = link.isEmbeddedSource(source)
        val t = m.optString("t")
        if (t == Proto.T.PHONE_DBG) {
            if (link.acceptsPostedMessage(source, fromEmbedded, m)) debugLog.onRequest(route, m)
            return
        }
        if (t == Proto.T.TASK_ALERT) {
            val alert = TaskAlertGate.parse(m.opt("id"), m.opt("title"), m.opt("ok"))
            main.post { taskAlerts.receive(alert, route) }
            return
        }
        // Still the socket thread. Pointer compares this with the time it runs on its overlay worker (after the main-thread hop).
        val pointerAt = if (t == Proto.T.PHONE_POINTER) SystemClock.uptimeMillis() else -1L
        val revision = link.widgetRouteRevision
        // Keep the accepted policy across both queues. An alternate or an unrelated
        // source can still reach the legacy viewer, but cannot speak for Apps.
        val dock = policy?.takeIf {
            route != null && route.marker === source && it.marker === source &&
                route.revision === revision && it.revision === revision && link.admitted(route)
        }
        val posted = main.post {
            val admitted = link.acceptsPostedMessage(source, fromEmbedded, m)
            if (t == Proto.T.PHONE_APPS_LIST) {
                val requestId = phoneAppsLogId(m)
                val accepted = link.accepts(route)
                Log.i("PhoneApps", "Inventory dispatch requestId=$requestId admitted=$admitted routeAccepted=$accepted")
                if (admitted) apps.onMessage(m, route)
                else Log.w("PhoneApps", "Inventory dropped reason=posted-route-rejected requestId=$requestId cableOnly=$cableOnly fromEmbedded=$fromEmbedded embedded=${link.embedded}")
                return@post
            }
            if (!admitted) return@post
            val currentDock = dock?.takeIf { it === dockAdmission() && link.admitted(it) }
            if ((t == DevCtl.STATE || t == DevCtl.DO) &&
                (revision !== link.widgetRouteRevision || route?.marker !== source || !link.accepts(route))) return@post
            if (t == Proto.T.PHONE_APP_INFO) {
                apps.openInfo(m, route)
                return@post
            }
            if (updates.fork.onMessage(t, m, route)) return@post
            if (t == "chat.want") {
                notifs.chatWant(m, route)
                return@post
            }
            if (t == "chat.match") {
                hub.matchChat(m, route)
                return@post
            }
            if (t == "notif.reply" && !link.accepts(route)) return@post
            if (t == Proto.T.MEDIA_SAVE_AS) {
                if (link.photoRoute(source)) hub.savePhotoAs(m, source)
                return@post
            }
            // Earlier Macs can still ask for Move. Keep it disabled until Trash can bind the verified original.
            if (t == Proto.T.MEDIA_MOVE) return@post
            if (files.onPhotoReply(t, m, source)) return@post
            for (f in features) {
                val mine = try {
                    when {
                        f === drop -> drop.onMessage(t, m, route)
                        f === files -> files.onMessage(t, m, route)
                        f === clip -> clip.onMessage(t, m, route)
                        f === tether -> tether.onMessage(t, m, route)
                        f === phoneNet && t == Proto.T.PHONENET -> {
                            if (!cableOnly && !fromEmbedded && link.accepts(route)) phoneNet.onMessage(t, m) else true
                        }
                        f === hub -> hub.onMessage(t, m, route)
                        f === videoHandoff -> videoHandoff.onMessage(t, m, route)
                        f === adb -> adb.onMessage(t, m, route, fromEmbedded)
                        f === share -> share.onMessage(t, m, route, fromEmbedded)
                        f === mirror -> mirror.onMessage(t, m, route, fromEmbedded)
                        f === macSound -> macSound.onMessage(t, m, route.takeIf { fromEmbedded })
                        f === screen && t == "rtc.offer" -> {
                            screen.onOffer(m, route, fromEmbedded, currentDock)
                            true
                        }
                        f === screen && t == "rtc.ice" && fromEmbedded -> {
                            screen.onEmbeddedIce(m, route)
                            true
                        }
                        f === remote && t == Proto.T.REMOTE_STATE -> remote.onMessage(t, m, route)
                        f === screen && (t == Proto.T.SCREEN_APPS_RESULT || t == Proto.T.SCREEN_APP_ACTIVATE_RESULT) -> {
                            screen.dockApps.onResult(t, m, currentDock)
                            true
                        }
                        f === screen && (t == "screen.state" || t == "stream.input") -> {
                            if (t == "screen.state") screen.noteSharingRoute(m, route)
                            screen.onMessage(t, m, currentDock)
                        }
                        pointerAt >= 0L && f === pointer -> pointer.onPointer(m, pointerAt)
                        else -> f.onMessage(t, m)
                    }
                } catch (e: Exception) { Log.e("TwinDesk", "message $t", e); true }
                if (mine) return@post
            }
        }
        if (!posted && t == Proto.T.PHONE_APPS_LIST) {
            Log.w("PhoneApps", "Inventory dropped reason=dispatch-post-rejected requestId=${phoneAppsLogId(m)}")
        }
    }

    override fun onClosed(host: Host, code: String?) = onLinkClosed(host, code, embedded = false)

    override fun onEmbeddedClosed(host: Host, code: String?) = onLinkClosed(host, code, embedded = true)

    private fun onLinkClosed(host: Host, code: String?, embedded: Boolean) {
        // A refused token drops only the refused pair's unlock key, never a newer pairing's. Over
        // Tailscale the saved pairing stays (Link keeps it: the Mac refuses a good token from another
        // node too), so its key stays with it.
        if (code == Proto.E.BAD_TOKEN && !embedded) unlock.forgetRefused(host)
        debugLog.record(when (code) {
            Proto.E.BAD_TOKEN -> DebugLog.Event.PAIR_REVOKED
            Proto.E.REPLACED -> DebugLog.Event.SESSION_REPLACED
            null -> DebugLog.Event.CONNECTION_LOST
            else -> DebugLog.Event.COMPUTER_DISCONNECTED
        })
        if (embedded && embeddedTargetId == host.id) embeddedTargetId = null
        val accidental = code == null || code !in setOf("local", "paused", "reclaim", Proto.E.RELEASED, Proto.E.REPLACED, Proto.E.BAD_TOKEN, Proto.E.BUSY, Proto.E.ASLEEP)
        val retainViewer = accidental && link.state != "failed"
        main.post {
            // bad_token forgets the pair in Link before this runs. A drop keeps the while-away queue.
            // A refusal over Tailscale keeps the pair, so its queue stays too.
            clip.onSessionEnded(if (embedded && code == Proto.E.BAD_TOKEN) null else code, host.id)
            updates.fork.onClosed()
            for (f in features) runCatching {
                if (f === screen) screen.onLinkClosed(host, retainViewer) else f.onClosed()
            }
            // The laptop watch is not a Feature: the primary route ended, so its tenure is retired
            // here too (closeSocket sets idle without an onChange in some paths).
            runCatching { laptopPower.linkChanged() }
            changed()
        }
        if (embedded && code == "route-handoff") {
            synchronized(this) {
                lastReturnRoute = ReturnRoute.IP
                manualEmbeddedWifi = null
            }
            return
        }
        val embeddedDenial = embedded && code in setOf(Proto.E.BUSY, Proto.E.PAIR_REFUSED)
        val revoked = embeddedDenial || link.state == "failed" ||
            code in setOf("reclaim", "bad_message", Proto.E.VERSION_MISMATCH, Proto.E.RELEASED, Proto.E.REPLACED, Proto.E.BAD_TOKEN)
        // A manual Stop already cleared the resume. This close was queued on Link's thread before
        // the stop landed, so re-arming here would capture the already-bumped generation and pass
        // the fence in resume().
        if (link.isParting()) { resumeHost = null; return }
        if (cableOnly) {
            // A toggle or cable loss suspends returns. A replacement or Stop on the computer still
            // retires the saved intent, so taking the cable-only switch off cannot revive it.
            if (revoked && returnHost()?.id == host.id) stopReturn()
            return
        }
        // Capable Macs can be reclaimed without taking another session. Keep this intent across
        // outages, sleep and process death, until Disconnect/Forget/replacement explicitly ends it.
        if (link.ble && returnHost()?.id == host.id) stopReturn()
        if (returnHost()?.id == host.id) {
            if (revoked || code == "local") stopReturn()
            else synchronized(this) {
                returnFailures = (returnFailures + 1).coerceAtMost(5)
                returnFailureDeadline = System.currentTimeMillis() + (1000L shl returnFailures)
                returnAfter = if (awayAttempts > 0) maxOf(returnAfter, returnFailureDeadline) else returnFailureDeadline
            }
            requestTimers()
            return
        }
        // Legacy peers retain the existing thirty-second retry behavior.
        // An embedded close still does not start that retry. A close we will not take up again
        // also drops resumeHost, so lateResume does not dial it later.
        if (!accidental || link.state == "failed") { resumeHost = null; return } // not one to take up again later either (lateResume)
        if (embedded) return
        if (inBackground()) { resumeLater = host; Log.i("TwinDesk", "dropped in the background: reconnecting when TwinDesk opens"); return }
        if (resumeUntil == 0L) resumeUntil = System.currentTimeMillis() + Proto.PHONE_GRACE_MS
        resumeHost = host
        bg.schedule({ resume() }, 1500, TimeUnit.MILLISECONDS)
    }

    // This is only consent to return to one already-paired Mac, never permission to take over.
    // Synchronous removal makes Disconnect survive an immediate process death.
    @Synchronized private fun stopReturn(invalidateLink: Boolean = true) {
        if (invalidateLink) link.invalidateReturn()
        returnGeneration++
        embeddedTargetId = null
        returnAfter = 0L
        returnFailures = 0
        returnFailureDeadline = 0L
        lastRouteReturn = -ROUTE_RETURN_COOLDOWN_MS
        awayAttempts = 0
        returnTailTurn = false
        lastReturnRoute = null
        manualEmbeddedWifi = null
        nextLanHandoff = 0L
        returnPrefs.edit().remove("host").commit()
        changed()
    }

    @Synchronized private fun rememberReturn(h: Host, socket: Any?) {
        if (!link.canRememberReturn(h, socket)) return
        val preferEmbedded = link.embedded && (lastReturnRoute != ReturnRoute.EMBEDDED || returnEmbeddedNode() != null)
        returnGeneration++
        returnAfter = 0L
        returnFailures = 0
        returnFailureDeadline = 0L
        lastRouteReturn = -ROUTE_RETURN_COOLDOWN_MS
        awayAttempts = 0
        returnTailTurn = false
        lastReturnRoute = null
        returnPrefs.edit().remove("host").commit()
        if (h.os in RETURN_OS && link.canReclaim && !link.ble) {
            val saved = JSONObject().put("id", h.id).put("fp", h.fp)
            if (preferEmbedded) saved.put("embeddedNode", h.embeddedNode)
            returnPrefs.edit().putString("host", saved.toString()).commit()
        }
    }

    @Volatile private var returnCache: Pair<Pair<String, String?>, Host?>? = null

    private fun returnEmbeddedNode(): String? = returnPrefs.getString("host", null)?.let { value ->
        runCatching { JSONObject(value).optString("embeddedNode").takeIf { it.isNotEmpty() } }.getOrNull()
    }

    private fun returnHost(): Host? {
        val saved = returnPrefs.getString("host", null) ?: return null
        val key = saved to store.prefsString("hosts", "[]")
        val cached = returnCache
        if (cached?.first == key) return cached.second?.copy()
        val identity = runCatching { JSONObject(saved) }.getOrNull()
        val host = identity?.let { o -> store.hosts().find { it.os in RETURN_OS && it.id == o.optString("id") && it.fp == o.optString("fp") } }
        returnCache = key to host
        return host?.copy()
    }

    @Synchronized private fun retryReturnNow() {
        awayAttempts = 0
        returnAfter = 0
        returnTick()
        requestTimers()
    }

    @Synchronized internal fun retryRouteReturn(tick: () -> Unit = { returnTick() }) {
        if (awayAttempts == 0) return
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastRouteReturn < ROUTE_RETURN_COOLDOWN_MS || !canReturn() || returnHost() == null) return
        // Only an admitted retry consumes the cooldown. The first restoration can run immediately.
        lastRouteReturn = now
        awayAttempts = 0
        // Drop the away deadline and keep any outstanding failure deadline.
        returnAfter = returnFailureDeadline.takeIf { it > System.currentTimeMillis() } ?: 0L
        if (returnAfter == 0L) tick()
        requestTimers()
    }

    @Suppress("DEPRECATION")
    private fun hasRoute(address: String): Boolean = runCatching {
        val ip = android.net.InetAddresses.parseNumericAddress(address)
        // Hotspot and Netlink group interfaces may exist without a ConnectivityManager Network.
        if (java.net.NetworkInterface.getNetworkInterfaces().toList().any { iface ->
            iface.isUp && !iface.isLoopback && iface.interfaceAddresses.any { local ->
                local.networkPrefixLength > 0 &&
                    android.net.IpPrefix(local.address, local.networkPrefixLength.toInt()).contains(ip)
            }
        }) return true
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java) ?: return true
        cm.allNetworks.any { network ->
            cm.getNetworkCapabilities(network)?.isUnderlyingInternet() == true &&
                cm.getLinkProperties(network)?.routes?.any { it.matches(ip) } == true
        }
    }.getOrDefault(true)

    private data class HomeRoute(val network: Network, val address: String, val port: Int)

    // A default route is not proof of a LAN. Prefer the paired Mac's fresh beacon,
    // and try its saved LAN address on networks that suppress discovery.
    @Suppress("DEPRECATION")
    private fun homeRoute(host: Host, allowSaved: Boolean = true): HomeRoute? {
        if (host.os != "mac" || host.fp.isBlank()) return null
        val discovered = discovery.found[host.id]?.let { seen ->
            homeBeaconAddress(host, seen, System.currentTimeMillis())?.let { it to seen.port }
        }
        val ip = discovered?.first ?: host.address.takeIf { allowSaved }?.let(::localWifiAddress) ?: return null
        val port = discovered?.second ?: host.port
        if (port !in 1..65535) return null
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return null
        val network = runCatching {
            cm.allNetworks.firstOrNull { network ->
                val caps = cm.getNetworkCapabilities(network) ?: return@firstOrNull false
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
                    !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    cm.getLinkProperties(network)?.routes?.any { !it.isDefaultRoute && !it.hasGateway() && it.matches(ip) } == true
            }
        }.getOrNull() ?: return null
        return HomeRoute(network, ip.hostAddress ?: return null, port)
    }

    private fun preferredHomeRoute(host: Host, allowSaved: Boolean = true) =
        homeRoute(host, allowSaved)?.takeUnless { it.network == manualEmbeddedWifi }

    @Synchronized private fun preferHomeWifi() {
        if (cableOnly) return
        if (!link.connected || !link.embedded || !link.canReclaim || inBackground() || peer.connected || bank.pending) return
        val current = link.host ?: return
        val saved = returnHost()?.takeIf { it.sameEmbeddedPair(current) } ?: return
        val route = preferredHomeRoute(saved) ?: return
        val now = SystemClock.elapsedRealtime()
        if (now < nextLanHandoff) return
        nextLanHandoff = now + ROUTE_RETURN_COOLDOWN_MS
        val generation = returnGeneration
        link.handbackToLan(saved.copy(address = route.address, port = route.port), route.network) {
            generation == returnGeneration && !inBackground() && !peer.connected && !bank.pending && savedEmbeddedHost(saved) != null &&
                preferredHomeRoute(saved) == route
        }
    }

    @Synchronized internal fun returnTick(
        routeAvailable: (String) -> Boolean = ::hasRoute,
        connect: (Host, () -> Boolean) -> Unit = { host, admit ->
            val route = preferredHomeRoute(host, allowSaved = false)?.takeIf {
                it.address == host.address && it.port == host.port
            }
            link.connect(host, reclaim = true, network = route?.network) { admit() }
        },
    ) {
        if (cableOnly || !canReturn()) return
        val h = returnHost() ?: return
        val now = System.currentTimeMillis()
        if (now < returnAfter) return
        val seen = discovery.found[h.id]?.takeIf { it.fp == h.fp }
        val embeddedNode = returnEmbeddedNode()
        val home = if (embeddedNode == null) null else preferredHomeRoute(h, allowSaved = false)
        if (embeddedNode != null) {
            if (h.embeddedNode != embeddedNode || link.isNetemPeer(h)) {
                stopReturn()
                return
            }
            if (home == null) {
                returnAfter = now + 5000L
                returnOverEmbedded(h, listOf(embeddedNode))
                return
            }
        }
        if (home == null && seen != null && (seen.os !in RETURN_OS || !seen.rc)) {
            returnAfter = now + 3000L
            return
        }
        val nodes = if (MainActivity.shown) embeddedCandidates(h) else emptyList()
        // A cellular default route can match a stale Wi-Fi address even on first open.
        // Elsewhere keep alternating after a failed local attempt.
        val savedAddress = h.address.lowercase().removeSurrounding("[", "]")
        val canDialLan = returnEndpoint(savedAddress, h.port)
        val cellular = nodes.isNotEmpty() && !hasLegacyRoute(h) && cellularOnly()
        if (cellular || (nodes.isNotEmpty() &&
            (lastReturnRoute == ReturnRoute.IP || (seen == null && (!canDialLan || !routeAvailable(savedAddress)))) &&
            (lastReturnRoute != ReturnRoute.EMBEDDED || !canDialLan))) {
            returnAfter = now + 5000L
            returnOverEmbedded(h, nextEmbeddedCandidates(h, nodes))
            return
        }
        val gen = returnGeneration
        returnAfter = now + 5000L
        // Without a matching LAN beacon, alternate the paired Tailscale address and stored one.
        // Both keep the same certificate pin and non-takeover hello, including on mobile data.
        val testRoute = link.pairedNetemHost(h)?.let { NetemRoute.configured }
        var dial = when {
            home != null -> h.copy(address = home.address, port = home.port)
            seen != null -> h.copy(address = seen.address, port = seen.port)
            else -> h
        }
        val onTailnet = tailscale && Tailnet.onIt()
        if (testRoute == null && home == null && seen == null && onTailnet) {
            val tail = Tailnet.address(h)
            if (tail != null) {
                returnTailTurn = !returnTailTurn
                if (returnTailTurn) dial = h.copy(address = tail)
            }
        }
        val address = testRoute?.address ?: dial.address.lowercase().removeSurrounding("[", "]")
        val port = if (testRoute != null) NetemRoute.CONTROL_PORT else dial.port
        if (Tailnet.isTailnet(address) && !onTailnet) return
        if (!returnEndpoint(address, port)) return
        // With any usable route the Mac can come back without a network event. Keep polling it.
        val away = !interactive && seen == null && !onTailnet &&
            (!bleOn || (ble.get(h.id) == null && serve.get(h.id) == null)) && !routeAvailable(address)
        returnAfter = now + staleDialDelay(away, awayAttempts)
        awayAttempts = if (away) (awayAttempts + 1).coerceAtMost(3) else 0
        lastReturnRoute = ReturnRoute.IP
        // Candidate addresses stay transient until Link verifies the pinned welcome.
        connect(dial) {
            val same = gen == returnGeneration && returnHost()?.let { it.id == h.id && it.fp == h.fp } == true
            val paused = same && inBackground()
            link.denyCode = if (paused) "paused" else "local"
            same && !paused && !peer.connected
        }
    }

    private fun returnEndpoint(address: String, port: Int) = port in 1..65535 && address.isNotBlank() &&
        address != "localhost" && address != "::1" && !address.startsWith("127.") &&
        !address.startsWith("::ffff:127.") && !address.startsWith("ble:") && !address.startsWith("blp:")

    private fun returnOverEmbedded(h: Host, nodes: List<String>) {
        embeddedTargetId = h.id
        lastReturnRoute = ReturnRoute.EMBEDDED
        val gen = returnGeneration
        link.connectEmbedded(embeddedNetwork, nodes, h, reclaim = true) {
            val same = gen == returnGeneration && savedEmbeddedHost(h) != null
            val ready = MainActivity.shown && !peer.connected
            link.denyCode = if (same && !ready) "paused" else "local"
            same && ready
        }
    }

    @Volatile private var triedNet = false

    private fun resume() {
        if (cableOnly) return
        val h = resumeHost ?: return
        if (System.currentTimeMillis() > resumeUntil || link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        if (inBackground()) { resumeLater = h; return }
        Log.i("TwinDesk", "resuming the session with ${h.name}")
        val until = resumeUntil
        val known = store.hosts().find { it.id == h.id } ?: return
        val seen = discovery.found[h.id]
        val changedAddress = seen != null && (seen.address != known.address || seen.port != known.port)
        // The dial runs later on Link's queue, so check the intent again there: Disconnect or
        // another connection choice since this callback must cancel it, not only clear resumeHost.
        val generation = returnGeneration
        connect(known, triedNet && !changedAddress) {
            generation == returnGeneration && resumeHost?.let { it.id == h.id && it.fp == h.fp } == true
        }
        resumeUntil = until // connect() clears it; keep the window open for the next drop
    }

    // A drop the grace window didn't mend (the phone dozing: its Wi-Fi asleep, the computer not
    // answering yet): taken up again as soon as discovery sees that computer again, at most every
    // LATE_RESUME_MS, instead of waiting for Connect (#439). Never after Disconnect, Forget, another
    // device taking the session or the computer letting go (resumeHost is cleared then).
    @Volatile private var lateTried = 0L
    private fun lateResume() {
        val h = resumeHost ?: return
        val now = System.currentTimeMillis()
        if (now <= resumeUntil || link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        if (now - lateTried < LATE_RESUME_MS || discovery.found[h.id] == null) return
        lateTried = now
        Log.i("TwinDesk", "${h.name} is back on the network: reconnecting")
        resumeUntil = now + Proto.PHONE_GRACE_MS
        bg.execute { resume() }
    }

    // General › Connections › Prioritize performance over battery life, while connected over the
    // network: the CPU and the Wi-Fi radio stay awake. Without them Doze stopped the second-by-second
    // pings with the screen off, and the computer closed the session after 8 s of silence (#439).
    private val perfWake = runCatching {
        (ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "TwinDesk:performance")
    }.getOrNull()?.apply { setReferenceCounted(false) }
    @Suppress("DEPRECATION")
    private val perfWifi = runCatching {
        (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as android.net.wifi.WifiManager).createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "TwinDesk:performance")
    }.getOrNull()?.apply { setReferenceCounted(false) }
    private var perfHeld = false
    private var perfAt = 0L
    @Synchronized private fun performanceTick() {
        val on = performance && link.connected && !link.ble
        val now = System.currentTimeMillis()
        if (on) {
            // Taken for PERF_HOLD_MS at a time and renewed: a lock that's never let go can't outlive the app.
            if (!perfHeld || now - perfAt > PERF_HOLD_MS / 2) { runCatching { perfWake?.acquire(PERF_HOLD_MS) }; perfAt = now }
            if (!perfHeld) { runCatching { perfWifi?.acquire() }; perfHeld = true; Log.i("TwinDesk", "performance: the CPU and Wi-Fi stay awake while connected") }
        } else if (perfHeld) {
            perfHeld = false
            runCatching { if (perfWake?.isHeld == true) perfWake.release() }
            runCatching { if (perfWifi?.isHeld == true) perfWifi.release() }
            Log.i("TwinDesk", "performance: may sleep")
        }
    }

    companion object {
        private const val LATE_RESUME_MS = 30_000L
        private const val PERF_HOLD_MS = 10 * 60_000L
        private const val EMBEDDED_CANDIDATES_PER_DIAL = 4
        private const val ROUTE_RETURN_COOLDOWN_MS = 5000L
        // Computers that take a paired phone back by itself after a long drop (hello rc:1,
        // #192/#266). Each still has to advertise rc, so an older computer is never dialed this way.
        val RETURN_OS = setOf("mac", "win", "linux")
        const val CABLE_ONLY = "cableOnly"
        private val CABLE_TURN = Regex("""turn:127[.]0[.]0[.]1:([0-9]{1,5})[?]transport=tcp""")
        @Volatile private var instance: Core? = null
        internal fun running(): Core? = instance

        fun get(ctx: Context): Core = instance ?: synchronized(this) {
            instance ?: Core(ctx.applicationContext).also { instance = it; it.start() }
        }

        fun wake(ctx: Context): Core = get(ctx).also { it.store.setFlag("exited", false); it.bank.opened(); it.start() } // opened: what a banking app had switched off comes back first
    }
}
