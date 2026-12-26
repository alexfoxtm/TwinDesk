// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's side of the session: a WSS client with the computer's certificate pinned, pairing as
// the initiator (numeric comparison), hello, liveness. Like windows/link.js and mac/link.js, except
// that a phone connects only when asked (or to resume a session that dropped by accident, or to
// reclaim a paired Mac that advertises rc without taking another session).
package com.twindesk.android

import android.app.AlarmManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.InetAddresses
import android.net.Network
import android.net.NetworkCapabilities
import android.net.RouteInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.twindesk.android.embedded.EmbeddedBridge
import com.twindesk.android.embedded.EmbeddedNetwork
import com.twindesk.android.embedded.EmbeddedOffer
import com.twindesk.android.embedded.EmbeddedTurn
import com.twindesk.android.embedded.embeddedMediaKey
import com.twindesk.android.embedded.rewriteEmbeddedOffer
import com.twindesk.android.embedded.stableNode
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

private const val FALLBACK_MS = 5000L // on the network this long, answering: its Bluetooth fallback goes (dropAlt)
private const val ANSWERING_MS = 3000L // … answering = something came through it this recently
private const val CONNECT_TIMEOUT_MS = 5000L
private const val EMBEDDED_GOODBYE_DRAIN_MS = 400L
private const val RESUME_BACKOFF_MS = 8000L
private const val MAX_LAN_ADDRESSES = 4
// Quiet links (shared/quiet.js): the same numbers as the computers'.
private const val QUIET_IDLE = "idle"
private const val QUIET_ACTIVE_MS = 15000L
private const val QUIET_PING_MS = 5 * 60 * 1000L
private const val QUIET_TIMEOUT_MS = 11 * 60 * 1000L

data class PairState(
    val phase: String, // connecting | starting | code | waiting | failed
    val address: String,
    val port: Int,
    val name: String,
    val code: String = "",
    val error: String = "",
    val wired: Boolean = false, // through the USB cable: no code to compare, only Allow on the computer
    val ble: Boolean = false, // through Bluetooth: the address is the pipe's, not the computer's
    val qr: Boolean = false, // the computer's QR code, on the network: no code to compare either
)

class Link(
    private val store: Store,
    private val events: Events,
    // Where paired hosts are kept: the computers ("hosts"), or another phone (Peer.kt: "peerHosts").
    private val hostsKey: String = "hosts",
    private val context: Context? = null,
) {
    interface Events {
        fun onChange()
        fun onRouteResumed() = onChange()
        fun onWelcome(host: Host)
        fun onMessage(m: JSONObject, route: TrustedRoute?, source: WebSocket)
        fun dockAdmission(): TrustedRoute? = null
        fun onMessage(m: JSONObject, route: TrustedRoute?, source: WebSocket, policy: TrustedRoute?) =
            onMessage(m, route, source)
        fun onClosed(host: Host, code: String?)
        fun onEmbeddedClosed(host: Host, code: String?) = onClosed(host, code)
        fun onEmbeddedMediaReady(route: TrustedRoute) {}
    }

    // idle | connecting | connected | failed
    @Volatile var state = "idle"; private set
    @Volatile var message = ""; private set
    @Volatile var pair: PairState? = null; private set
    @Volatile var host: Host? = null; private set
    @Volatile var rttMs: Long? = null; private set
    // The Connection Doctor's Check (ConnectionDoctor.kt): one ping/pong on the live socket.
    internal val roundTripCheck = RoundTripCheck()
    // Admission and retirement of a Check are serialized on this, so a tap cannot start one on a
    // route tenure that a promotion, fallback or disconnect just retired.
    private val roundTripLock = Any()
    internal val drain = QueueDrain()
    // On a USB cable: the computer's port reached through adb reverse on this device's 127.0.0.1.
    @Volatile var wired = false; private set
    // USB-only. Loopback is also BLE, embedded and the relay, so a 127.0.0.1 address is not proof.
    @Volatile var cableOnly: () -> Boolean = { false }
    // Through Bluetooth (Ble.kt): the computer's port reached through a pipe on 127.0.0.1. After a
    // resume onto the network (Core), false again, with the Bluetooth socket kept as the fallback.
    @Volatile var ble = false; private set
    val connected get() = state == "connected"
    private val connectionObservations = ConnectionObservations()

    internal fun doctorClose(h: Host): ConnectionCloseObservation? =
        if (store.hosts(hostsKey).any { it.id == h.id && it.fp == h.fp })
            connectionObservations.forPair(h.id, h.fp) else null

    private val exec = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "td-link").apply { isDaemon = true } }
    // A Bluetooth fallback can return to a socket that used to be primary. Each primary
    // tenure is separate for widget input, even when the socket object is the same.
    @Volatile internal var widgetRouteRevision = Any(); private set
    // The primary socket whose terminal callback arrived but whose queued teardown has not run
    // yet: it can own no Check or feature effect any more. Written under roundTripLock; volatile so
    // the heartbeat path can read it without taking the lock.
    @Volatile private var closingOwner: WebSocket? = null
    // The primary socket, its tenure and the Doctor's Check change as one transition under
    // roundTripLock. Admission (checkRoundTrip) and terminal callbacks serialize on that same
    // lock, so no tap can start between retiring the old owner and publishing the new one.
    @Volatile private var ws: WebSocket? = null
        set(value) {
            synchronized(roundTripLock) {
                if (field !== value) {
                    widgetRouteRevision = Any()
                }
                field = value
                if (closingOwner !== value) closingOwner = null
                roundTripCheck.clear()
            }
            drain.signal()
        }
    private data class NetemDial(val route: NetemRoute, val socket: WebSocket, val started: Long) {
        val traceRemaining = java.util.concurrent.atomic.AtomicInteger(48)
    }
    @Volatile private var netemDial: NetemDial? = null
    @Volatile private var diagnosticPair: Host? = null
    @Volatile private var appsReady = false

    internal fun appsViewerReady(marker: Any?) {
        if (appsReady) sendFor(marker, msg("phone.apps.ready"))
    }

    internal fun isNetemPeer(h: Host): Boolean =
        hostsKey == "hosts" && h.os == "mac" && NetemRoute.configured?.peer == h.id

    internal fun pairedNetemHost(h: Host): Host? {
        if (!isNetemPeer(h)) return null
        return store.hosts(hostsKey).firstOrNull { it.id == h.id && it.fp == h.fp && it.token == h.token && it.os == "mac" }
    }

    internal fun netemRoute(marker: Any?): NetemRoute? =
        netemDial?.takeIf { it.socket === marker && ownsVideoSession(marker) }?.route

    internal fun netemElapsed(marker: Any?): Long? =
        netemDial?.takeIf { it.socket === marker && ownsVideoSession(marker) }?.let { SystemClock.elapsedRealtime() - it.started }

    internal fun netemMark(marker: Any?, stage: String, numbers: String = "") {
        val dial = netemDial?.takeIf { it.socket === marker && ownsVideoSession(marker) } ?: return
        if (dial.traceRemaining.getAndDecrement() <= 0) return
        val elapsed = SystemClock.elapsedRealtime() - dial.started
        Log.i("TwinDeskNetem", "stage=$stage elapsed_ms=$elapsed$numbers")
    }

    private class EmbeddedDial(
        val network: EmbeddedNetwork,
        nodes: List<String>,
        val offer: EmbeddedOffer?,
        val admit: () -> Boolean,
    ) {
        val remaining = nodes.iterator()
        var node = ""
        @Volatile var cancelled = false
        var bridge: EmbeddedBridge? = null
        val mirrorCall = AtomicReference<Call?>()
        val folderCalls = mutableSetOf<Call>()
        val davChildren = mutableMapOf<String, EmbeddedTurn>()
        val adbChildren = mutableMapOf<String, EmbeddedTurn>()
        fun closeFolderCalls() = synchronized(folderCalls) {
            folderCalls.forEach { it.cancel() }
            folderCalls.clear()
        }
        fun closeReverseChildren() {
            for (children in listOf(davChildren, adbChildren)) synchronized(children) {
                children.values.forEach { it.close() }
                children.clear()
            }
        }
        fun current() = !cancelled && admit()
        fun allowed() = current() && network.online(node)
    }

    @Volatile private var embeddedDial: EmbeddedDial? = null
    @Volatile private var embeddedTurn: EmbeddedTurn? = null
    private val lockTunnel = AtomicReference<LockTunnel?>()
    @Volatile private var rejectedEmbeddedPair: Host? = null
    val embedded get() = embeddedDial != null

    internal fun embeddedPairRejected(pair: Host) = rejectedEmbeddedPair?.sameEmbeddedPair(pair) == true

    // An explicit Stop, Forget or connection choice ended the automatic return; Core reads this to
    // refuse a close callback that was already queued on this link's thread when that happened.
    internal fun isParting() = parting

    private var mode = "" // session | pair
    private var nw = ""
    private var pairNonce = "" // pairing through the cable: the nonce the computer sent us over adb
    private var pairId = "" // the computer id the pairing link named; empty for a pairing that names none
    private var seenFp = ""
    private var lastRx = 0L
    private var lastCode: String? = null
    private var pinger: ScheduledFuture<*>? = null
    private var quietAlarm: AlarmManager.OnAlarmListener? = null
    private val alarms by lazy { context?.getSystemService(AlarmManager::class.java) }
    private val alarmHandler by lazy { Handler(Looper.getMainLooper()) }
    @Volatile private var beatDue = Long.MAX_VALUE
    // Resume (hello {resume}): the session's other socket, and one being opened.
    private var resumeKey = ""
    // The computer's LAN addresses and port from its welcome (Lan.kt, #287): where a Bluetooth session may
    // move to the Wi-Fi when discovery doesn't see it there.
    @Volatile var hostLan: List<String> = emptyList(); private set
    @Volatile var hostLanPort = 0; private set
    @Volatile private var alt: WebSocket? = null
    @Volatile private var altBle = false
    val hasBluetoothFallback get() = alt != null && altBle
    private var movedAt = 0L // when the session moved onto the network (dropAlt)
    private var pending: WebSocket? = null
    private var pendingAttempt: Any? = null
    private data class LanHandoff(val owner: WebSocket, val socket: WebSocket, val host: Host, val admit: () -> Boolean)
    private val lanHandoff = AtomicReference<LanHandoff?>()
    private data class LanOffer(val addresses: List<String>, val port: Int)
    private var lanOffer: LanOffer? = null // only while this authenticated socket is primary on BLE
    private var lanCapable = false
    private var lanAskAfter = 0L
    private val resumeTried = HashMap<String, Long>()
    private val lastRxOf = java.util.concurrent.ConcurrentHashMap<WebSocket, Long>()
    // When the computer last pinged this socket. Our own ping is skipped while that is inside the
    // current interval plus a little jitter grace (the computer keeps pinging, and measures rtt
    // from our pong). Cleared with lastRxOf.
    private val lastPeerPingOf = java.util.concurrent.ConcurrentHashMap<WebSocket, Long>()
    private var helloTimer: ScheduledFuture<*>? = null
    // The next hello is a reclaim (shared/reclaim.js): rc:1 plus a resume string older hosts refuse.
    private var reclaimHello = false
    private var reclaimDeadline = 0L
    // This dial's deadline passed: its unbound retry, which has no deadline of its own, stays unused.
    private var dialExpired = false
    // Read on this link's thread before opening, hello and welcome. Disconnect, Forget,
    // replacement or a background pause invalidates a queued automatic return.
    private var dialAdmit: (() -> Boolean)? = null
    // Core sets this in the admit callback when it returns false. "paused" keeps the reclaim
    // window (the screen went away). "local" does not.
    @Volatile var denyCode: String = "local"
    // hello() has been written. Disconnect sends bye even while still connecting, so a Mac that
    // already committed the welcome does not keep a grace or forget the stop.
    private var helloSent = false
    // Disconnect owns the socket. Set on the caller thread, before this executor runs, so a welcome
    // already queued still sees it and sends bye. A background pause must not close the socket first.
    @Volatile private var parting = false
    @Volatile var canReclaim = false; private set

    // Quiet links (shared/quiet.js, #143): while nothing is live here and the computer says the same
    // (`idle {on}`), the session stops pinging every second and the radio and CPU can sleep: one ping
    // every QUIET_PING_MS, closed after QUIET_TIMEOUT_MS of silence. A message sent while quiet is
    // followed by one ping (a probe): no answer within TIMEOUT_MS and the socket closes (and the
    // session comes back). Messages don't end the quiet; busyHere (Core: something live here), the
    // computer saying busy or wake() do. A computer that never says idle (an older app) keeps today's
    // pings. Not through Bluetooth.
    @Volatile var busyHere: () -> Boolean = { false }
    @Volatile var busyReason: (() -> String?)? = null
    private var lastQuietReason = ""
    private var quietReasonAt = 0L
    @Volatile var keepPinging = false
    @Volatile private var peerIdle = false
    @Volatile private var peerPerf = false // peer sent idle {perf:1}: it understands the 3 s tier
    @Volatile private var peerKeep = false // peer sent idle {keep:1}: Prioritize performance is why it is idle
    private var saidSig = ""
    private var idleTrue = false
    private var idlePerf = false
    private var beatAlarm = false
    @Volatile private var lastUse = 0L // the session's start: active for QUIET_ACTIVE_MS
    @Volatile private var probeAt = 0L
    private var probed = false
    @Volatile private var wokeAt = 0L
    @Volatile private var quietSince = 0L
    private var quietEnd = 0L
    private var quietPing = 0L
    private var perfSince = 0L
    private var perfPing = 0L
    private var perfEnd = 0L
    val quiet: Boolean get() = quietSince != 0L

    // The screen came on, the network changed, the app opened: active again for a while, so a session
    // that died in the quiet is found within TIMEOUT_MS. Also when a hold starts or ends (Core.changed).
    fun wake() {
        wokeAt = System.currentTimeMillis()
        if (state == "connected") run { beat() }
    }

    fun nudge() {
        if (state == "connected") runCatching {
            exec.execute {
                if (state != "connected") return@execute
                beat() // activity, idle {off}, or a hold: the 1 s tier on this tick, not at the next 3 s
            }
        }
    }

    private fun markProbe() {
        if (quiet && probeAt == 0L) {
            probeAt = System.currentTimeMillis()
            nudge()
        }
    }

    // Same decision as shared/quiet.js tick(). Activity (a stream, input, a transfer, a call, the
    // app on screen) stays the 1 s tier even when Prioritize performance is on. That setting is its
    // own tier only when it is the only reason left and the computer has said `idle {perf:1}`.
    private fun sayIdle(now: Long) {
        val blocked = runCatching {
            busyReason?.invoke() ?: if (busyHere()) "feature" else null
        }.getOrDefault("feature-error") ?: if (now - maxOf(lastUse, wokeAt) < QUIET_ACTIVE_MS) "recent-wake" else null
        val perfOnly = blocked == null && keepPinging
        val trueIdle = blocked == null && !keepPinging
        idleTrue = trueIdle
        idlePerf = perfOnly
        val advertiseOn = trueIdle || (perfOnly && peerPerf)
        val keepFlag = perfOnly && peerPerf
        val spec = when {
            advertiseOn && keepFlag -> "on-keep"
            advertiseOn && peerPerf -> "on-perf"
            advertiseOn -> "on"
            perfOnly && !peerPerf -> "off-perf"
            saidSig == "on" || saidSig == "on-perf" || saidSig == "on-keep" -> "off"
            else -> saidSig
        }
        if (spec.isNotEmpty() && spec != saidSig) {
            val body = msg(QUIET_IDLE, "on" to advertiseOn)
            if (spec == "on-keep" || spec == "on-perf" || spec == "off-perf") body.put("perf", 1)
            if (spec == "on-keep") body.put("keep", 1)
            ws?.let { w -> if (!ble && w.send(body.toString())) saidSig = spec }
        }
        val peerWantsPerf = peerKeep && peerPerf
        val code = blocked ?: when {
            perfOnly && !(keepFlag && peerIdle) -> "performance"
            (peerWantsPerf || (keepFlag && peerIdle)) && !ble -> "idle-perf"
            ble -> "bluetooth"
            !peerIdle -> "peer-not-idle"
            else -> "quiet"
        }
        if (code != lastQuietReason && now - quietReasonAt >= 5000) {
            Log.i("TwinDesk", "quiet reason=$code")
            lastQuietReason = code
            quietReasonAt = now
        }
    }
    var bleRx: () -> Long = { 0L } // Ble.lastDown: bytes arriving through Bluetooth count as alive
    // Fast files (Proto.FX_PATH): the session's token from welcome {fx}; none from a computer that can't.
    @Volatile private var fxToken = ""
    // … and welcome {fxPlain: {port, token}}: the computer allows unencrypted file transfers (its
    // Files › Encrypt file transfers off). We always allow them (hello {fxPlain: 1}): the computer decides.
    @Volatile private var fxPlain: Fx.Plain? = null
    // … and fast files v2 (the computers' shared/fx2.js, Fx2.kt): welcome {fx2: {port}}, the port of
    // the computer's files engine (0: none, an older computer).
    @Volatile private var fx2Port = 0
    // welcome {pb: 1}: this Mac can back up new camera photos (PhotoBackup.kt). A resumed welcome
    // has no pb; the first welcome's answer stays until the socket closes.
    @Volatile var peerBackup = false
        private set
    // welcome {folderSync: 1}: this Mac can receive one folder from here (FolderSync.kt).
    @Volatile var peerFolderSync = false
        private set
    private var fxClient: Pair<String, OkHttpClient>? = null // (pinned fingerprint, client), kept for its connections

    private fun run(block: () -> Unit) = exec.execute { try { block() } catch (e: Exception) { Log.e("TwinDesk", "link", e) } }

    // usbPort: connect through the cable (adb reverse) instead of the network; the host's own
    // address stays as it is, for when the cable comes out.
    // blePort: through a Bluetooth pipe on 127.0.0.1 instead.
    // admit: an explicitly fenced dial. Checked here, on the link thread, before this dial can replace a socket,
    // and again in hello(). The generation Core captured is already stale if Disconnect ran first.
    fun connect(h: Host, usbPort: Int = 0, blePort: Int = 0, reclaim: Boolean = false,
                network: Network? = null, admit: (() -> Boolean)? = null) = run {
        val viaUsb = usbPort > 0
        val viaBle = blePort > 0
        // Checked on the link thread, so a dial queued before the toggle still sees it.
        if (cableOnly() && !viaUsb) return@run
        if (synchronized(store) { store.savedPair(h, hostsKey) } == null) return@run
        val wantReclaim = reclaim && !viaUsb && !viaBle
        val saved = pairedNetemHost(h)
        // A stale queued dial for the test peer must not fall through to an ordinary endpoint.
        if (isNetemPeer(h) && (saved == null || viaUsb || viaBle)) return@run
        val testRoute = NetemRoute.configured?.takeIf { saved != null }
        if (admit != null && !admit()) return@run
        parting = false
        if (ws != null && !embedded && host?.sameSavedPair(h) == true && wired == viaUsb && ble == viaBle && reclaimHello == wantReclaim && (state == "connecting" || state == "connected")) return@run
        closeSocket()
        dialAdmit = admit
        if (!wantReclaim && admit != null) denyCode = "local"
        reclaimHello = wantReclaim
        pair = null
        connectionObservations.select(h.id, h.fp)
        host = saved ?: h
        wired = viaUsb
        ble = viaBle
        when {
            viaUsb -> open("session", "127.0.0.1", usbPort, h.fp)
            viaBle -> open("session", "127.0.0.1", blePort, h.fp)
            testRoute != null -> {
                val start = SystemClock.elapsedRealtime()
                open("session", testRoute.address, NetemRoute.CONTROL_PORT, h.fp, bindDiagnostic = false)
                ws?.let { netemDial = NetemDial(testRoute, it, start) }
            }
            else -> open("session", h.address, h.port, h.fp, network = network)
        }
        val bound = dialBound(viaBle)
        if (wantReclaim) reclaimDeadline = SystemClock.elapsedRealtime() + bound
        // Every dial ends: a computer that takes the connection and never answers would leave this
        // "connecting", and connect() returns early on that. closeSocket and hello() cancel this
        // attempt's timer. A pre-open retry keeps its original deadline.
        helloTimer = exec.schedule({
            if (!helloSent && !connected) {
                dialExpired = true
                if (!wantReclaim) message = tr("No answer")
                ws?.cancel()
            }
        }, bound, TimeUnit.MILLISECONDS)
        setState("connecting", "")
    }

    private fun dialBound(viaBle: Boolean) =
        CONNECT_TIMEOUT_MS + if (viaBle) Proto.BLE_TIMEOUT_MS else Proto.TIMEOUT_MS

    internal fun handbackToLan(h: Host, network: Network, admit: () -> Boolean) = run {
        if (cableOnly()) return@run
        val owner = ws ?: return@run
        if (parting || !connected || !embedded || !canReclaim || host?.sameEmbeddedPair(h) != true ||
            lanHandoff.get() != null || !admit()) return@run
        val socket = socket("wss://${h.address}:${h.port}", h.fp, network = network)
        val move = LanHandoff(owner, socket, h, admit)
        lanHandoff.set(move)
        exec.schedule({
            if (lanHandoff.compareAndSet(move, null)) socket.cancel()
        }, CONNECT_TIMEOUT_MS + Proto.TIMEOUT_MS, TimeUnit.MILLISECONDS)
    }

    private fun handbackOpen(move: LanHandoff) {
        if (!lanHandoff.compareAndSet(move, null)) return
        if (cableOnly()) { move.socket.cancel(); return }
        // No token or departure until the Wi-Fi socket proved the saved certificate.
        if (parting || !connected || !embedded || ws !== move.owner ||
            host?.sameEmbeddedPair(move.host) != true || !move.admit()) {
            move.socket.cancel()
            return
        }
        closeSocket(closeCode = "route-handoff")
        ws = move.socket
        seenFp = move.host.fp
        host = move.host
        pair = null
        wired = false
        ble = false
        mode = "session"
        lastCode = null
        denyCode = "paused"
        reclaimHello = true
        dialAdmit = { !parting && move.admit() }
        connectionObservations.select(move.host.id, move.host.fp)
        setState("connecting", "")
        onOpen()
    }

    internal fun connectEmbedded(
        network: EmbeddedNetwork,
        nodes: List<String>,
        h: Host?,
        offer: EmbeddedOffer? = null,
        reclaim: Boolean = false,
        admit: () -> Boolean,
    ) = run {
        if (cableOnly() || hostsKey != "hosts" || !admit()) return@run
        val pin = if (offer != null) offer.pin else {
            if (h == null || h.fp.isBlank() || h.token.isBlank() || isNetemPeer(h) ||
                nodes.isEmpty() || h.embeddedNode?.let { nodes != listOf(it) } == true ||
                state == "connecting" || pair != null ||
                (connected && (reclaim || host?.sameEmbeddedPair(h) != true || nodes.none(network::online)))) return@run
            h.fp
        }
        closeSocket()
        parting = false
        val dial = EmbeddedDial(network, nodes, offer, admit)
        embeddedDial = dial
        host = h
        wired = false
        ble = false
        reclaimHello = reclaim
        dialAdmit = dial::allowed
        pair = offer?.let {
            PairState("connecting", it.name, EmbeddedOffer.PORT, it.name, qr = true)
        }
        mode = if (offer != null) "pair" else "session"
        lastCode = null
        pairNonce = offer?.nonce.orEmpty()
        if (h != null) connectionObservations.select(h.id, h.fp)
        setState("connecting", "")
        if (!openNextEmbedded(dial, pin)) onClose("embedded-unavailable")
    }

    private fun openNextEmbedded(dial: EmbeddedDial, pin: String): Boolean {
        while (!parting && dial.current() && dial.remaining.hasNext()) {
            dial.node = dial.remaining.next()
            val bridge = dial.network.dial(dial.node) ?: continue
            if (!parting && dial.allowed()) {
                try {
                    open(mode, "127.0.0.1", bridge.port, pin, bridge)
                } catch (_: Exception) {
                    dial.network.release(bridge)
                    continue
                }
                dial.bridge = bridge
                val candidate = ws
                helloTimer = exec.schedule({
                    if (ws === candidate && (pair?.phase == "connecting" || (pair == null && !helloSent && !connected))) candidate?.cancel()
                }, CONNECT_TIMEOUT_MS + Proto.TIMEOUT_MS, TimeUnit.MILLISECONDS)
                return true
            }
            dial.network.release(bridge)
        }
        return false
    }

    internal fun disconnectEmbedded(id: String? = null): CompletableFuture<Unit> {
        val dial = embeddedDial ?: return CompletableFuture.completedFuture(Unit)
        if (id != null && (dial.offer?.id ?: host?.id) != id) return CompletableFuture.completedFuture(Unit)
        val drained = CompletableFuture<Unit>()
        dial.cancelled = true
        invalidateReturn()
        run {
            if (embeddedDial !== dial) {
                drained.complete(Unit)
                return@run
            }
            val goodbye = (helloSent || connected) && ws?.send(msg(Proto.T.BYE).toString()) == true
            pair = null
            closeSocket(drainEmbedded = goodbye) { drained.complete(Unit) }
            setState("idle", "")
        }
        return drained
    }

    // Core's Bluetooth tick looks up discovery for the current host on this executor. Offers and
    // retries live here too, so a tick queued before a socket change cannot dial the old peer's LAN.
    fun resume(discover: (String) -> Pair<String, Int>?) = run {
        if (cableOnly()) return@run
        val h = host ?: return@run
        if (parting || !connected || !ble || resumeKey.isEmpty() || pending != null ||
            store.savedPair(h, hostsKey) == null) return@run
        val seen = discover(h.id)
        val now = SystemClock.elapsedRealtime()
        // A host that switched back to BLE first may have sent before our LAN socket closed.
        if (seen == null && lanOffer == null && lanCapable && now >= lanAskAfter) {
            lanAskAfter = now + RESUME_BACKOFF_MS
            raw(msg(Proto.T.NET_LAN, "ask" to true))
        }
        val welcomeAddresses = if (hostLanPort in 1..65535) Lan.reachable(hostLan) else emptyList()
        val addresses = lanOffer?.addresses ?: welcomeAddresses
        resumeTried.keys.retainAll(addresses + listOfNotNull(seen?.first))
        // Try every offered address before repeating one, even if earlier dials took a long time.
        val address = seen?.first ?: addresses.minByOrNull { resumeTried[it] ?: Long.MIN_VALUE } ?: return@run
        val port = seen?.second ?: lanOffer?.port ?: hostLanPort.takeIf { it in 1..65535 } ?: return@run
        if (resumeTried[address]?.let { now - it < RESUME_BACKOFF_MS } == true) return@run
        resumeTried[address] = now
        val attempt = Any()
        pendingAttempt = attempt
        pending = socket("wss://$address:$port", h.fp)
        // Bound the entire attempt, including an unbound retry before TLS or upgrade.
        exec.schedule({
            if (pendingAttempt === attempt) {
                val expired = pending
                pending = null
                expired?.cancel()
            }
        }, CONNECT_TIMEOUT_MS + Proto.TIMEOUT_MS, TimeUnit.MILLISECONDS)
    }

    private fun onLanOffer(m: JSONObject) {
        val port = m.opt("port") as? Int ?: return
        val list = m.optJSONArray("addresses") ?: return
        if (port !in 1..65535 || list.length() > MAX_LAN_ADDRESSES) return
        val addresses = (0 until list.length()).map { i ->
            val address = list.opt(i) as? String ?: return
            if (address.length !in 7..15) return
            val ip = runCatching { InetAddresses.parseNumericAddress(address) }.getOrNull() as? Inet4Address ?: return
            val linkLocal = ip.isLinkLocalAddress && (ip.address[2].toInt() and 255) in 1..254
            if (ip.hostAddress != address || !(ip.isSiteLocalAddress || linkLocal)) return
            address
        }
        lanOffer = LanOffer(addresses.distinct(), port)
        lanCapable = true
    }

    fun disconnect() {
        invalidateReturn()
        run {
            var goodbye = false
            if (state == "connected" || helloSent) {
                host?.let { connectionObservations.closed(it.id, it.fp, "local", false, System.currentTimeMillis()) }
                goodbye = ws?.send(msg(Proto.T.BYE).toString()) == true
            }
            if (embedded) pair = null
            closeSocket(drainEmbedded = goodbye)
            setState("idle", "")
        }
    }

    // Reconnect in the background is off and the screen went away before hello. The reclaim window
    // stays; this socket does not. After hello, leave the socket so Disconnect can still say bye.
    fun pauseConnecting() = run {
        if (parting || helloSent || state != "connecting") return@run
        lastCode = "paused"
        if (embedded && pair == null) {
            ws?.cancel()
            return@run
        }
        closeSocket()
        if (state != "idle") setState("idle", "")
    }

    // nonce: through the USB cable (WiredReceiver): pair.start carries it, which tells the computer
    // the request is from the phone on its cable, and the code is confirmed here without asking
    // (only the computer the phone allowed USB debugging for could have sent the nonce).
    // qr: the nonce came in the computer's QR code instead: the same, over the network.
    // id: the computer that code or link names, and the only one whose answer is saved (onPairOk).
    fun startPairing(address: String, port: Int, name: String, nonce: String = "", viaBle: Boolean = false, qr: Boolean = false, id: String = "") = run {
        val cablePair = nonce.isNotEmpty() && !qr && !viaBle
        if (cableOnly() && !cablePair) return@run
        parting = false // this is a newly requested pairing, after Core revoked the old return intent
        closeSocket()
        host = null
        wired = false
        ble = viaBle
        pairNonce = nonce
        pairId = id
        pair = PairState("connecting", address, port, name, wired = nonce.isNotEmpty() && !qr, ble = viaBle, qr = qr)
        open("pair", address, port, null)
        // Only until it opens: from pair.start on, the computer times the pairing out.
        helloTimer = exec.schedule({
            if (mode == "pair" && pair?.phase == "connecting") {
                dialExpired = true
                ws?.cancel()
            }
        }, dialBound(viaBle), TimeUnit.MILLISECONDS)
        events.onChange()
    }

    // Pairing through Bluetooth: shown at once while the pipe opens (Core.pair), then startPairing,
    // or failed with why.
    fun pairOpening(name: String) {
        pair = PairState("connecting", "", 0, name, ble = true)
        events.onChange()
    }

    fun pairUnreachable(error: String) = run { pairFailed(error) }

    // A Connect that ended before there was anything to dial (Core.connect): why, unless another
    // dial or session began meanwhile.
    internal fun unreachable(error: String) = run { if (ws == null && state != "connecting" && state != "connected") setState("idle", error) }

    fun confirmCode() = run {
        val p = pair ?: return@run
        if (p.phase != "code" || mode != "pair") return@run
        raw(msg(Proto.T.PAIR_CONFIRM))
        pair = p.copy(phase = "waiting")
        events.onChange()
    }

    fun cancelPairing() {
        val dial = embeddedDial
        if (dial?.offer != null && pair != null) dial.cancelled = true
        cancelPairingOnLink(dial)
    }

    private fun cancelPairingOnLink(dial: EmbeddedDial?) = run {
        if (dial != null && embeddedDial !== dial && embeddedDial != null) return@run
        val p = pair ?: return@run
        if (mode == "pair" && p.phase != "failed") raw(msg(Proto.T.PAIR_CANCEL))
        pair = null
        if (mode == "pair") closeSocket()
        if (dial != null && state == "connecting") setState("idle", "") else events.onChange()
    }

    // The socket welcome authenticated, with the pair it authenticated. A later socket is a new
    // one; revision names this socket's tenure, which changes even when a fallback returns to it.
    class TrustedRoute(val marker: Any, val id: String, val fp: String, val revision: Any? = null) {
        internal fun matches(socket: Any, id: String, fp: String): Boolean =
            marker === socket && this.id == id && this.fp == fp && id.isNotEmpty() && fp.isNotEmpty()
    }

    private fun trustedRoute(w: WebSocket): TrustedRoute? {
        if (w !== ws) return null
        val h = host ?: return null
        if (parting || state != "connected" || h.id.isEmpty() || h.fp.isEmpty()) return null
        return TrustedRoute(w, h.id, h.fp, widgetRouteRevision)
    }

    internal fun currentTrustedRoute(): TrustedRoute? = ws?.let(::trustedRoute)

    // The Doctor's Check: one ping with an opaque ts on the exact authenticated socket, timed by
    // its pong. No new message type, no throughput, and the heartbeat's own timing is untouched.
    // On a quiet link the ping is ordinary outgoing traffic, so the documented probe follows it.
    internal fun checkRoundTrip(route: TrustedRoute?): Boolean {
        val now = SystemClock.elapsedRealtime()
        val token = Proto.randomHex(16)
        return synchronized(roundTripLock) {
            // The route carries the tenure it was shown for: a socket that left and came back is
            // not the same route, so a tap from before cannot start a new Check on it.
            if (route == null || widgetRouteRevision !== route.revision) return@synchronized false
            val w = matches(route) ?: return@synchronized false
            // A terminal callback may already have ended this socket while its teardown waits.
            if (w === closingOwner) return@synchronized false
            if (!roundTripCheck.start(w, token, now)) return@synchronized false
            if (!sendOn(w, msg(Proto.T.PING, "ts" to token))) {
                roundTripCheck.sendFailed()
                return@synchronized false
            }
            scheduleRoundTripDeadline(w, token, now)
            true
        }
    }

    // The bounded wait runs on the main looper, not the link's serial executor: a busy Link must
    // not extend it. A stale deadline is a no-op (the Check's socket and token no longer match).
    private fun scheduleRoundTripDeadline(socket: Any, token: String, startedAt: Long) {
        val remaining = (startedAt + ROUND_TRIP_CHECK_MS - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
        alarmHandler.postDelayed({
            // The deadline carries its own instant: an echo that arrived before it but is
            // correlated after it is still the measurement (RoundTripCheck.pong).
            roundTripCheck.expire(socket, token, SystemClock.elapsedRealtime())
        }, remaining)
    }

    // Leaving the Doctor drops a Check still waiting; a finished result stays until the route does.
    internal fun dismissRoundTripCheck() {
        synchronized(roundTripLock) { roundTripCheck.cancel() }
    }

    // A new or gone socket, a disconnect: its Check belongs to the old route.
    private fun retireRoundTripCheck() {
        synchronized(roundTripLock) { roundTripCheck.clear() }
    }

    // A terminal callback (closing, closed, failed) ends the primary socket's Doctor ownership at
    // receipt, not when its queued teardown runs: the main deadline must not publish a timeout for
    // a socket that is already gone. Only the primary: a pending or alternate socket keeps its own
    // teardown. Until the queued teardown publishes another socket, admission stays closed here.
    private fun terminalPrimary(webSocket: WebSocket) {
        synchronized(roundTripLock) {
            if (webSocket !== ws) return
            closingOwner = webSocket
            roundTripCheck.clear()
        }
        drain.signal()
    }

    fun accepts(route: TrustedRoute?): Boolean = matches(route) != null

    // A route a feature may still act on: the same socket and saved pair as the one shown, its
    // tenure unchanged, and no terminal callback received for it yet. accepts() alone cannot see
    // the tenure or the closing socket.
    internal fun live(route: TrustedRoute?): Boolean {
        if (route == null || closingOwner === route.marker) return false
        return widgetRouteRevision === route.revision && matches(route) != null
    }

    // The transport a laptop feature may act on: the same live primary route, and a wireless path
    // only while USB cable only is off (or this session is on the cable). sendOn() applies the
    // same cable rule to ordinary frames; a feature that adds fields to a pong or works after it
    // must not bypass it.
    internal fun admitted(route: TrustedRoute?): Boolean = live(route) && !(cableOnly() && !wired)

    internal fun acceptsDiagnostic(route: TrustedRoute?): Boolean {
        val w = matches(route) ?: return false
        // The ADB reverse endpoint cannot attest which transport owns its mapping.
        if (wired || ble || embedded || cableOnly()) return false
        val authenticated = diagnosticPair ?: return false
        if (authenticated.diagnosticOs != "mac" || host?.sameSavedPair(authenticated) != true) return false
        return diagnosticLan(dialNetwork[w], w.request().url.host)
    }

    private fun diagnosticLan(network: Network?, address: String): Boolean {
        if (network == null) return false
        val ip = runCatching { InetAddresses.parseNumericAddress(address) }.getOrNull() as? Inet4Address ?: return false
        if (!ip.isSiteLocalAddress && !ip.isLinkLocalAddress) return false
        val cm = context?.getSystemService(ConnectivityManager::class.java) ?: return false
        return runCatching {
            val caps = cm.getNetworkCapabilities(network) ?: return false
            val lan = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
            if (!lan || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return false
            val properties = cm.getLinkProperties(network) ?: return false
            val matching = properties.routes.filter { it.matches(ip) }
            val best = matching.maxOfOrNull { it.destination.prefixLength } ?: return false
            if (properties.interfaceName.isNullOrBlank()) return false
            // Older SDKs expose the assigned subnet and next hop but keep the route type private.
            val hasSubnet = Build.VERSION.SDK_INT >= 33 || properties.linkAddresses.any {
                val local = it.address as? Inet4Address ?: return@any false
                val differingBits = ByteBuffer.wrap(local.address).int xor ByteBuffer.wrap(ip.address).int
                Integer.numberOfLeadingZeros(differingBits) >= it.prefixLength
            }
            hasSubnet && matching.filter { it.destination.prefixLength == best }.all {
                it.`interface` == properties.interfaceName && !it.isDefaultRoute && !it.hasGateway() &&
                    (Build.VERSION.SDK_INT < 33 || it.type == RouteInfo.RTN_UNICAST)
            }
        }.getOrDefault(false)
    }

    // Only on the socket that is still this route. A retired socket, or a pair that has since
    // connected, gets nothing: the caller keeps the bytes for a later consenting socket of this pair.
    fun sendFor(route: TrustedRoute?, m: JSONObject): Boolean {
        val w = matches(route) ?: return false
        return sendOn(w, m)
    }

    internal fun sendWidgetInput(route: TrustedRoute, revision: Any, m: JSONObject): Boolean {
        val w = matches(route) ?: return false
        return widgetRouteRevision === revision && sendOn(w, m)
    }

    // A feature message on the exact primary tenure it was prepared for, under the same lock as
    // admission and terminal callbacks: a socket retired (or closing) between the caller's check
    // and this send gets nothing. sendFor() alone checks only the socket object and the pair.
    internal fun sendForLive(route: TrustedRoute?, m: JSONObject): Boolean = synchronized(roundTripLock) {
        if (route == null || closingOwner === route.marker) return@synchronized false
        if (widgetRouteRevision !== route.revision) return@synchronized false
        val w = matches(route) ?: return@synchronized false
        sendOn(w, m)
    }

    private fun matches(route: TrustedRoute?): WebSocket? {
        if (parting || route == null) return null
        val w = ws ?: return null
        val h = host ?: return null
        if (state != "connected" || !route.matches(w, h.id, h.fp)) return null
        return w
    }

    fun send(m: JSONObject): Boolean {
        val w = ws ?: return false
        if (state != "connected") return false
        return sendOn(w, m)
    }

    private fun sendOn(w: WebSocket, m: JSONObject): Boolean {
        if (w !== ws || (cableOnly() && !wired)) return false
        if (embedded && (parting || !embeddedMessageAllowed(m, outgoing = true))) return false
        val raw = m.toString()
        val t = m.optString("t")
        val apps = t == Proto.T.PHONE_APPS
        val drag = t == Proto.T.PHONE_DRAG_FILE
        val budgeted = apps || drag // the flag widened, so it gets its own name
        val bytes = if (budgeted) raw.toByteArray(Charsets.UTF_8).size else 0
        // OkHttp closes the socket if send() overflows its outgoing queue. phone.apps: let the Mac
        // retry. phone.drag.file: MirrorDrag.hold() clears instead.
        val fitsQueue = when {
            apps -> bytes <= Proto.MAX_PAYLOAD - w.queueSize()
            drag -> MirrorDrag.fitsSocket(bytes, w.queueSize())
            else -> true
        }
        val sent = fitsQueue && w.send(raw)
        if (apps) {
            val reason = if (sent) "ok" else if (fitsQueue) "socket-rejected" else "queue-budget"
            Log.i("PhoneApps", "Inventory response requestId=${phoneAppsLogId(m)} bytes=$bytes queued=$sent reason=$reason")
        }
        if (sent) markProbe()
        if (netemDial?.socket !== w) return sent
        val stage = when (m.optString("t")) {
            "screen.policy" -> "tx_screen_policy"
            "screen.ctl" -> "tx_screen_ctl"
            "rtc.answer" -> "tx_rtc_answer"
            Proto.T.PHONE_APPS -> "tx_phone_apps"
            else -> return sent
        }
        netemMark(w, stage, " queued=${if (sent) 1 else 0} queued_bytes=${w.queueSize()}")
        return sent
    }

    internal fun photoRoute(source: WebSocket): Boolean =
        !parting && connected && !ble && ws === source && host?.os == "mac" && (!cableOnly() || wired)

    internal fun backupSessionCurrent(marker: Any?): Boolean =
        marker is WebSocket && photoRoute(marker) && (!embedded || embeddedBackupAllowed())

    private fun embeddedBackupAllowed(): Boolean = peerBackup && runCatching {
        context?.getSystemService(ConnectivityManager::class.java)?.isActiveNetworkMetered == false
    }.getOrDefault(false)

    internal fun sendPhoto(m: JSONObject, source: WebSocket): Boolean =
        photoRoute(source) && source.send(m.toString()).also { if (it) markProbe() }

    // send() for the pointer's hot path (WebHost's TD.move): the line written into one builder, made
    // once. Never held for Wi-Fi (Netlink.holdOut holds only files). kind: 0 remote.mm, 1 remote.wh,
    // 2 in.mm (WebHost).
    private val hot = StringBuilder(96)
    fun sendMove(kind: Int, a: Double, b: Double, smooth: Boolean, route: TrustedRoute? = null, widgetRevision: Any? = null): Boolean {
        val w = (if (route == null) ws else matches(route)) ?: return false
        if (state != "connected" || (cableOnly() && !wired) || (embedded && parting) || !a.isFinite() || !b.isFinite()) return false
        val line = synchronized(hot) {
            val s = hot
            s.setLength(0)
            when (kind) {
                0 -> num(num(s.append("{\"t\":\"remote.mm\",\"dx\":"), a).append(",\"dy\":"), b).append(",\"smooth\":").append(smooth)
                1 -> num(num(s.append("{\"t\":\"remote.wh\",\"dx\":"), a).append(",\"dy\":"), b)
                2 -> num(num(s.append("{\"t\":\"in.mm\",\"x\":"), a).append(",\"y\":"), b)
                else -> return false
            }
            s.append('}').toString()
        }
        if (route != null && (matches(route) !== w || widgetRouteRevision !== widgetRevision)) return false
        return w.send(line).also { if (it) markProbe() }
    }

    // A JSON number: a whole one without ".0" (as the page's JSON.stringify writes it).
    private fun num(s: StringBuilder, v: Double): StringBuilder {
        val l = v.toLong()
        return if (l.toDouble() == v && l > -1_000_000_000_000L && l < 1_000_000_000_000L) s.append(l) else s.append(v)
    }

    // Bytes queued on the socket (file sending waits while it is high).
    fun queued(): Long = ws?.queueSize() ?: 0

    // A regular file may continue on the session's fallback. Wait for the new primary
    // or detachment instead of writing into a socket whose terminal callback arrived.
    internal fun fileQueued(route: TrustedRoute?): Long {
        val w = ws ?: return -1
        if (!connected || parting || (route != null && matches(route) !== w)) return -1
        if (closingOwner === w) return if (route == null && alt != null) Long.MAX_VALUE else -1
        return w.queueSize()
    }

    // Bytes still queued on this exact socket. -1 when it is no longer the primary IP session.
    internal fun queuedFor(marker: Any?): Long {
        val w = ws ?: return -1
        if (marker == null || w !== marker || closingOwner === w || state != "connected" || parting || ble) return -1
        return w.queueSize()
    }

    // Camera backup only (PhotoBackup.kt). Unset on the phone-to-phone link, which keeps today's path.
    // The computer link drops backup frames that did not arrive on the primary IP socket.
    @Volatile var backupIngress: ((WebSocket, JSONObject) -> Unit)? = null
    var offerPhotoBackup: () -> Boolean = { false }
    // Opt-in low laptop battery from the paired Mac (LaptopPower.kt): the watch rides the pong and
    // the sample rides the ping. Null on the phone-to-phone link.
    @Volatile internal var laptopPower: LaptopPowerHook? = null
    // Called when this phone drops a saved computer's pairing (the computer forgot it, or refused
    // the token): what still waited to send to that pairing goes with it (Files.forgetHost).
    @Volatile internal var pairForgotten: ((String) -> Unit)? = null

    // ---- socket ----

    private fun open(m: String, address: String, port: Int, pinFp: String?, bridge: EmbeddedBridge? = null,
                     network: Network? = null, bindDiagnostic: Boolean = true) {
        mode = m
        nw = ""
        seenFp = pinFp.orEmpty()
        lastCode = null
        ws = socket("wss://$address:$port", pinFp, bridge, network, bindDiagnostic, pairing = m == "pair")
    }

    // Where each socket goes ("address", port), for the session's other HTTPS calls (Mirror.kt).
    private val endOf = java.util.concurrent.ConcurrentHashMap<WebSocket, Pair<String, Int>>()
    private val dialNetwork = java.util.Collections.synchronizedMap(java.util.WeakHashMap<WebSocket, Network>())

    // The session's socket now: its address and port (127.0.0.1 through the cable or Bluetooth).
    fun endpoint(): Pair<String, Int>? = ws?.let { endOf[it] }

    // A deferred viewer request belongs to the socket that delivered its offer.
    internal fun sendFor(marker: Any?, m: JSONObject): Boolean {
        val socket = ws ?: return false
        if (marker == null || socket !== marker || state != "connected" || parting) return false
        return sendOn(socket, m)
    }

    internal fun ownsVideoSession(marker: Any?): Boolean =
        !parting && connected && marker != null && ws === marker

    internal fun sessionMarker(): Any? = ws
    internal fun isEmbeddedSource(socket: WebSocket) = embedded && ws === socket

    internal fun isEmbeddedRoute(route: TrustedRoute): Boolean =
        embedded && accepts(route)

    internal fun embeddedMediaReady(route: TrustedRoute): Boolean =
        isEmbeddedRoute(route) && (embeddedTurn?.port ?: 0) > 0

    internal fun acceptsPostedMessage(source: WebSocket, fromEmbedded: Boolean, m: JSONObject): Boolean {
        if (cableOnly() && (!wired || ws !== source)) return false
        if (m.optString("t").startsWith("lock.") && !ownsVideoSession(source)) return false
        if (!fromEmbedded && !embedded) return true
        return fromEmbedded && isEmbeddedSource(source) && !parting && connected &&
            embeddedMessageAllowed(m, outgoing = false)
    }

    private fun embeddedMessageAllowed(m: JSONObject, outgoing: Boolean): Boolean {
        val type = m.optString("t")
        if (type == Proto.T.PHONE_MIRROR_WANT || type == Proto.T.PHONE_MIRROR_STATE) {
            return embeddedTurn != null && type == (if (outgoing) Proto.T.PHONE_MIRROR_STATE else Proto.T.PHONE_MIRROR_WANT)
        }
        if (type in embeddedMediaTypes || type.startsWith("rtc.") || type.startsWith("audio.")) {
            if (embeddedTurn?.port?.let { it > 0 } != true) return false
            val allowed = if (outgoing) embeddedMediaOutgoing else embeddedMediaIncoming
            return type in allowed && (!type.startsWith("audio.") || type == "audio.policy" ||
                m.opt("dir") == "m2w")
        }
        if (type.startsWith("backup.")) return embeddedBackupAllowed()
        if (type == Proto.T.SHARE_HOST) return !outgoing
        if (type == Proto.T.SHARE_OFFER || type == "embedded.dav.open") {
            return embeddedTurn != null && outgoing == (type == Proto.T.SHARE_OFFER)
        }
        if (type == "embedded.adb.open") return !outgoing && embeddedTurn != null
        return type != "embedded.media" && type !in sideChannelTypes && !type.startsWith("rtc2.")
    }

    internal companion object {
        private const val LOCK_TICKET_RECEIVED_AT = "lockTicketReceivedAt"
        private val embeddedLockDialSlot = Semaphore(1)
        private val lockWorkers = Executors.newCachedThreadPool { work ->
            Thread(work, "td-lock-view").apply { isDaemon = true }
        }
        private val embeddedMirrorSlots = Semaphore(2)
        private val embeddedFolderReads = Semaphore(2, true)
        private val embeddedFolderWrites = Semaphore(1, true)
        private val embeddedFolderPath = Regex("/[0-9a-f]{32}/(list|stat|file|mkdir|delete|rename)\\?p=[^#\\r\\n]*")
        private val embeddedMediaOutgoing = setOf(
            "screen.policy", "screen.ctl", "rtc.answer", "rtc.ice", "rtc.detail",
            "audio.policy", "audio.answer", "audio.ice",
        )
        private val embeddedMediaIncoming = setOf("rtc.offer", "rtc.ice", "audio.offer", "audio.ice", "audio.stop")
        private val embeddedMediaTypes = embeddedMediaOutgoing + embeddedMediaIncoming
        private val sideChannelTypes = setOf(
            Proto.T.SHARE_HOST, Proto.T.SHARE_OFFER, Proto.T.TETHER, Proto.T.TETHER_STATE, Proto.T.TETHER_SET,
            Proto.T.NET_CAPS, Proto.T.NET_NEED, Proto.T.NET_JOIN, Proto.T.NET_JOINED, Proto.T.NET_HOTSPOT, Proto.T.NET_RELEASE,
        )
    }
    // Called synchronously before Core removes durable return intent. An already queued welcome
    // must not re-arm that intent after Stop, Forget or another explicit connection choice.
    internal fun invalidateReturn() {
        parting = true
        drain.signal()
        // Revoked here, synchronously with the route: a Check's queued echo or deadline must not
        // publish a result after Stop, Forget or another connection choice.
        retireRoundTripCheck()
        lanHandoff.getAndSet(null)?.socket?.cancel()
        lockTunnel.get()?.cancel()
        embeddedTurn?.close()
        embeddedDial?.mirrorCall?.getAndSet(null)?.cancel()
        embeddedDial?.closeFolderCalls()
        embeddedDial?.closeReverseChildren()
    }

    // Drop wireless dials without parting a live cable session. Stop and Forget still use invalidateReturn.
    internal fun dropWirelessRoutes() = run {
        pending?.cancel()
        pending = null
        alt?.cancel()
        alt = null
        lanHandoff.getAndSet(null)?.socket?.cancel()
        lanOffer = null
        resumeTried.clear()
        if (wired || pair?.wired == true) return@run
        embeddedDial?.cancelled = true
        helloTimer?.cancel(false)
        if (ws != null || embeddedDial != null || pair != null || state == "connecting" || state == "connected") {
            closeSocket()
            pair = null
            if (state != "idle") setState("idle", "")
        }
    }
    internal fun canRememberReturn(h: Host, socket: Any?): Boolean = !parting && socket != null && ws === socket && state == "connected" && host?.id == h.id && host?.fp == h.fp

    internal interface EmbeddedMirrorTarget {
        val route: TrustedRoute
        fun current(): Boolean
        fun post(ticket: String, body: RequestBody, sending: () -> Boolean, execute: (Call) -> Unit)
    }

    internal fun embeddedMirrorTarget(source: TrustedRoute): EmbeddedMirrorTarget? {
        val dial = embeddedDial ?: return null
        val node = dial.node
        val turn = embeddedTurn ?: return null
        if (!accepts(source) || host?.embeddedNode != node) return null
        return object : EmbeddedMirrorTarget {
            override val route = source

            override fun current() = embeddedDial === dial && embeddedTurn === turn &&
                !dial.cancelled && accepts(source) && host?.embeddedNode == node

            override fun post(ticket: String, body: RequestBody, sending: () -> Boolean, execute: (Call) -> Unit) {
                if (!sending() || !current()) return
                if (!embeddedMirrorSlots.tryAcquire()) throw IOException("The mirror connection is busy")
                try {
                    if (!sending() || !current()) return
                    val bridge = dial.network.dial(node) ?: throw IOException("The Mac is unavailable on TwinDesk Network")
                    try {
                        if (!sending() || !current()) return
                        val request = Request.Builder().url("https://127.0.0.1:${bridge.port}/twindesk/mirror")
                            .header("x-twindesk-mirror", ticket).post(body).build()
                        val call = client(source.fp, bridge).newBuilder().writeTimeout(0, TimeUnit.MILLISECONDS)
                            .build().newCall(request)
                        val previous = synchronized(dial.mirrorCall) {
                            if (!sending() || !current()) return
                            dial.mirrorCall.getAndSet(call)
                        }
                        previous?.cancel()
                        try {
                            if (sending() && current()) execute(call)
                        } finally {
                            call.cancel()
                            dial.mirrorCall.compareAndSet(call, null)
                        }
                    } finally {
                        dial.network.releaseNow(bridge)
                    }
                } finally {
                    embeddedMirrorSlots.release()
                }
            }
        }
    }

    internal fun <T> embeddedFolderCall(owner: TrustedRoute, relativePath: String, method: String,
                                        body: RequestBody?, use: (Call) -> T): T {
        val dial = embeddedDial ?: throw IOException("The shared folder disconnected")
        val node = dial.node
        fun current() = embeddedDial === dial && !dial.cancelled && accepts(owner) && host?.embeddedNode == node
        if (!current() || relativePath.length > 12000 || !embeddedFolderPath.matches(relativePath)) {
            throw IOException("The shared folder is unavailable")
        }
        val slots = if (method == "GET" || method == "HEAD") embeddedFolderReads else embeddedFolderWrites
        val until = SystemClock.elapsedRealtime() + 60_000
        while (!slots.tryAcquire(250, TimeUnit.MILLISECONDS)) {
            if (!current()) throw IOException("The shared folder disconnected")
            if (SystemClock.elapsedRealtime() >= until) throw IOException("The shared folder is busy")
        }
        try {
            if (!current()) throw IOException("The shared folder disconnected")
            val bridge = dial.network.dial(node) ?: throw IOException("The shared folder is unavailable")
            try {
                val request = Request.Builder().url("https://127.0.0.1:${bridge.port}/embedded/folder$relativePath")
                    .method(method, body).build()
                val call = client(owner.fp, bridge).newBuilder().readTimeout(60, TimeUnit.SECONDS)
                    .writeTimeout(60, TimeUnit.SECONDS).build().newCall(request)
                synchronized(dial.folderCalls) {
                    if (!current()) throw IOException("The shared folder disconnected")
                    dial.folderCalls.add(call)
                }
                try {
                    return use(call)
                } finally {
                    call.cancel()
                    synchronized(dial.folderCalls) { dial.folderCalls.remove(call) }
                }
            } finally {
                dial.network.releaseNow(bridge)
            }
        } finally {
            slots.release()
        }
    }

    internal fun openEmbeddedDav(owner: TrustedRoute, key: String, port: Int, serving: () -> Boolean) {
        if (port !in 1..65535) return
        val endpoint = InetSocketAddress(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)), port)
        openEmbeddedReverse(owner, key, endpoint, serving, adb = false)
    }

    internal fun openEmbeddedAdb(owner: TrustedRoute, key: String, endpoint: InetSocketAddress,
                                 cellular: Boolean = false, serving: () -> Boolean) {
        if (cellular) {
            if (endpoint != cellularAdbEndpoint) return
        } else {
            val address = endpoint.address ?: return
            if (endpoint.port !in 1..65535 || endpoint.port == CELLULAR_ADB_PORT ||
                address.isAnyLocalAddress || address.isLoopbackAddress || address.isMulticastAddress) return
        }
        openEmbeddedReverse(owner, key, endpoint, serving, adb = true, requireAdbAuthorization = cellular)
    }

    private fun openEmbeddedReverse(owner: TrustedRoute, key: String, endpoint: InetSocketAddress,
                                    serving: () -> Boolean, adb: Boolean, requireAdbAuthorization: Boolean = false) {
        val dial = embeddedDial ?: return
        val node = dial.node
        fun current() = embeddedDial === dial && !dial.cancelled && accepts(owner) &&
            host?.embeddedNode == node && serving()
        if (!embeddedMediaKey.matches(key) || !current()) return
        val path = if (adb) "adb" else "dav"
        val header = if (adb) "X-TwinDesk-Adb" else "X-TwinDesk-Dav"
        val children = if (adb) dial.adbChildren else dial.davChildren
        val child = EmbeddedTurn(::current, connect = { allowed, listener ->
            openEmbeddedStream(dial, node, owner, allowed, listener) { local ->
                Request.Builder().url("wss://127.0.0.1:$local/embedded/$path")
                    .header(header, key).build()
            }
        })
        synchronized(children) {
            if (!current() || key in children || children.size >= 2) return
            children[key] = child
        }
        val guard = if (adb) exec.scheduleWithFixedDelay({ if (!current()) child.close() },
            250, 250, TimeUnit.MILLISECONDS) else null
        child.connectLocal(endpoint, requireAdbAuthorization) {
            guard?.cancel(false)
            synchronized(children) { children.remove(key, child) }
            child.close()
        }
    }

    // An HTTPS client for the session's computer, its certificate pinned as the session's is.
    fun https(): OkHttpClient? {
        if (embedded) return null
        val fp = host?.fp ?: return null
        return client(fp).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).writeTimeout(0, TimeUnit.MILLISECONDS).build()
    }

    internal fun lockSessionCurrent(marker: Any?): Boolean {
        val pairedHost = host ?: return false
        if (!ownsVideoSession(marker) || ble || pairedHost.os != "mac") return false
        val dial = embeddedDial ?: return true
        return !dial.cancelled && dial.node == pairedHost.embeddedNode
    }

    internal fun lockTicketDeadline(m: JSONObject): Long? {
        val expiresIn = m.optLong("expiresIn")
        val receivedAt = m.optLong(LOCK_TICKET_RECEIVED_AT, -1)
        return if (receivedAt >= 0 && expiresIn in 1..10000) receivedAt + expiresIn else null
    }

    internal inner class LockTunnel(
        val marker: Any,
        private val gate: LockReadGate,
        private val routeCurrent: () -> Boolean,
    ) {
        @Volatile private var cancelled = false
        private var closeTransport: (() -> Unit)? = null

        fun current() = !cancelled && routeCurrent()

        @Synchronized
        fun install(close: () -> Unit): Boolean {
            if (!current()) return false
            closeTransport = close
            return true
        }

        fun cancel() {
            val close = synchronized(this) {
                if (cancelled) return
                cancelled = true
                closeTransport.also { closeTransport = null }
            }
            gate.cancel()
            lockTunnel.compareAndSet(this, null)
            close?.invoke()
        }
    }

    // Separate RFB channel on the authenticated socket's exact endpoint and certificate.
    internal fun openLockTunnel(ticket: String, marker: Any?, deadline: Long, gate: LockReadGate,
                                listener: WebSocketListener, failed: () -> Unit): LockTunnel? {
        val source = ws ?: return null
        val pairedHost = host ?: return null
        if (source !== marker || !lockSessionCurrent(marker)) return null
        val fp = pairedHost.fp.takeIf { it.isNotBlank() } ?: return null
        val dial = embeddedDial
        val node = dial?.node
        val endpoint = if (dial == null) endOf[source] ?: return null else null
        val tunnel = LockTunnel(source, gate) {
            lockSessionCurrent(source) && host === pairedHost && embeddedDial === dial &&
                (dial == null || (dial.node == node && pairedHost.embeddedNode == node))
        }
        fun canOpen() = tunnel.current() && SystemClock.elapsedRealtime() < deadline
        if (!canOpen() || !lockTunnel.compareAndSet(null, tunnel)) return null
        if (dial != null && !embeddedLockDialSlot.tryAcquire()) {
            tunnel.cancel()
            return null
        }
        lockWorkers.execute {
            var bridge: EmbeddedBridge? = null
            var installed = false
            try {
                if (!canOpen()) return@execute
                if (dial != null) bridge = dial.network.dial(node ?: return@execute) ?: return@execute
                if (!canOpen()) return@execute
                val (address, port) = bridge?.let { "127.0.0.1" to it.port } ?: endpoint ?: return@execute
                val hostname = if (address.contains(':')) "[$address]" else address
                val request = Request.Builder().url("wss://$hostname:$port/lockview")
                    .header("X-TwinDesk-Lock-Ticket", ticket).build()
                val builder = client(fp, bridge).newBuilder()
                    .retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false)
                    .addInterceptor { chain ->
                        if (!canOpen()) throw IOException("The lock view attempt ended")
                        chain.proceed(chain.request())
                    }
                val remaining = deadline - SystemClock.elapsedRealtime()
                if (remaining <= 0 || !tunnel.current()) return@execute
                // OkHttp clears its call timeout when the WebSocket upgrades.
                val childSocket = builder.callTimeout(remaining, TimeUnit.MILLISECONDS).build()
                    .newWebSocket(request, listener)
                val childBridge = bridge
                installed = tunnel.install {
                    childSocket.cancel()
                    if (dial != null && childBridge != null) {
                        lockWorkers.execute { dial.network.releaseNow(childBridge) }
                    }
                }
                if (!installed) childSocket.cancel()
            } catch (_: Exception) {
                // Setup failed before a WebSocket listener could report it.
            } finally {
                try {
                    if (!installed) {
                        tunnel.cancel()
                        failed()
                        if (dial != null) bridge?.let(dial.network::releaseNow)
                    }
                } finally {
                    if (dial != null) embeddedLockDialSlot.release()
                }
            }
        }
        return tunnel
    }

    // Fast files for the next file: the computer gave a token, and the session is on the network, a
    // cable or a Wi-Fi Direct group / hotspot (as the computers' fastfile.js usable()). Else the bytes
    // go as file.chunk. plain: unencrypted (FxHttp) to `address` on that port, with its own token;
    // null: HTTPS (client). fx2Port: the computer's files engine (fx2, Fx2.kt), 0 when there's none
    // (an older computer, or through the cable: adb reverse carries only the session's port);
    // plain.fx2Port: its plain server.
    class Fx(val base: String, val token: String, val client: OkHttpClient, val address: String, val plain: Plain?, val fx2Port: Int = 0) {
        class Plain(val port: Int, val token: String, val fx2Port: Int = 0)
    }

    fun fx(): Fx? {
        val token = fxToken
        if (cableOnly() && !wired) return null
        if (state != "connected" || ble || embedded || token.isEmpty()) return null
        val (address, port) = endpoint() ?: return null
        val fp = host?.fp ?: return null
        val c = synchronized(this) {
            fxClient?.takeIf { it.first == fp }?.second ?: client(fp).newBuilder()
                .readTimeout(30, TimeUnit.SECONDS).writeTimeout(30, TimeUnit.SECONDS) // the computer's IDLE_MS
                .build().also { fxClient = fp to it }
        }
        val h = if (address.contains(':')) "[$address]" else address
        // Not through the cable: adb reverse carries only the session's port.
        val plain = if (wired) null else fxPlain
        return Fx("https://$h:$port${Proto.FX_PATH}", token, c, address, plain, if (wired) 0 else fx2Port)
    }

    // Self-signed certificates: the fingerprint is the identity (pinned once paired).
    private fun socket(url: String, pinFp: String?, bridge: EmbeddedBridge? = null, network: Network? = null,
                       bindDiagnostic: Boolean = true, pairing: Boolean = false): WebSocket {
        val request = Request.Builder().url(url).build()
        val candidate = if (hostsKey != "hosts" || bridge != null || network != null || !bindDiagnostic) null else runCatching {
            val cm = context?.getSystemService(ConnectivityManager::class.java) ?: return@runCatching null
            cm.activeNetwork?.takeIf { cm.defaultProxy == null && diagnosticLan(it, request.url.host) }
        }.getOrNull()
        // Only record the Network passed to the actual socket factory. An ordinary fallback has no proof.
        val bound = network ?: candidate
        val fallback = if (candidate == null) null else ({ socket(url, pinFp, bindDiagnostic = false, pairing = pairing) })
        val w = client(pinFp, bridge, bound, pairing).newWebSocket(request, Listener(fallback))
        if (bound != null && bridge == null) dialNetwork[w] = bound
        if (bridge == null) Regex("^wss://([^:/]+):(\\d+)").find(url)?.let { endOf[w] = it.groupValues[1] to it.groupValues[2].toInt() }
        return w
    }

    private fun client(pinFp: String?, bridge: EmbeddedBridge? = null, network: Network? = null,
                       pairing: Boolean = false): OkHttpClient {
        val trust = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
            override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String?) {
                val fp = Proto.sha256(chain[0].encoded).hex()
                if (pinFp == null) seenFp = fp
                else if (fp != pinFp) throw CertificateException("identity changed")
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        }
        val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        // The phone-to-phone client keeps the platform's groups. A pairing QR can supply a pin before pairing.
        val tlsSockets = ssl.socketFactory.let {
            if (hostsKey == "hosts" && pinFp != null && !pairing) it.withHybridTlsGroups() else it
        }
        return OkHttpClient.Builder()
            .socketFactory(bridge?.sockets ?: network?.socketFactory?.let(::NoDelaySocketFactory) ?: noDelaySockets)
            .apply {
                if (bridge != null || network != null) {
                    proxy(java.net.Proxy.NO_PROXY)
                    retryOnConnectionFailure(false)
                    followRedirects(false)
                    followSslRedirects(false)
                }
            }
            .sslSocketFactory(tlsSockets, trust)
            .hostnameVerifier { _, _ -> true }
            .connectTimeout(CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()
    }

    // ---- the resume socket and the fallback ----

    private fun gone(w: WebSocket, failure: String?) {
        lanHandoff.get()?.takeIf { it.socket === w }?.let { lanHandoff.compareAndSet(it, null) }
        lastRxOf.remove(w)
        lastPeerPingOf.remove(w)
        endOf.remove(w)
        when {
            w === pending -> pending = null
            w === alt -> { alt = null; events.onChange() }
            w === ws -> if (!(state == "connected" && fallBack())) onClose(failure)
        }
    }

    private fun onPendingOpen(w: WebSocket): Unit = synchronized(store) {
        val h = host
        if (parting || cableOnly() || h == null || store.savedPair(h, hostsKey) == null) {
            pending = null
            w.cancel()
            return@synchronized
        }
        lastRxOf[w] = System.currentTimeMillis()
        w.send(msg(Proto.T.HELLO, "v" to Proto.VERSION, "id" to store.deviceId, "name" to store.deviceName, "os" to Proto.OS, "token" to h.token, "resume" to resumeKey).toString())
        Unit
    }

    // welcome {resumed}: the computer sends on the new socket from now on; so do we.
    private fun promote(w: WebSocket, welcome: JSONObject) {
        pending = null
        val h = host
        val address = endOf[w]
        var retired: WebSocket? = null
        // Lock order: store, then roundTripLock (inside the ws setter). Nothing takes them the
        // other way: matches() reads the fields without the store, and Forget takes store first.
        val admitted = synchronized(store) {
            val saved = h?.let { store.savedPair(it, hostsKey) }
            if (parting || saved == null) false else {
                if (address != null && (saved.address != address.first || saved.port != address.second)) {
                    store.putHost(saved.copy(address = address.first, port = address.second), hostsKey)
                }
                // Trust is narrowed before the socket is published: no other thread may see the
                // new socket with the old trust.
                if ((welcome.has("macId") && welcome.opt("macId") != h?.id) ||
                    (welcome.has("os") && welcome.opt("os") != "mac")) macWelcomed = false
                if ((welcome.has("macId") && welcome.opt("macId") != h?.id) ||
                    (welcome.has("os") && welcome.opt("os") != h?.diagnosticOs)) diagnosticPair = null
                // Publish the session before releasing the lock: Forget takes the same lock, so
                // it cannot land between the saved-pair check and this publish.
                retired = alt
                alt = ws
                altBle = ble
                ws = w
                ble = false
                true
            }
        }
        if (!admitted) { w.cancel(); return }
        retired?.cancel()
        // A resume belongs to the authenticated session identified by its secret and pinned certificate.
        // Older hosts send only resumed:true. If identity or role is supplied, it must agree.
        lanOffer = null
        lanAskAfter = 0L
        resumeTried.clear()
        lockTunnel.get()?.takeIf { it.marker === alt }?.cancel()
        requestMacNode()
        movedAt = System.currentTimeMillis()
        address?.let { (ip, port) ->
            h?.let { it.address = ip; it.port = port }
            Log.i("TwinDesk", "session moved to $ip")
        }
        events.onRouteResumed()
    }

    // On the same Wi-Fi as the computer (Core.bleTick): the Bluetooth fallback goes once this path
    // has proven itself (on it FALLBACK_MS, answering). The Wi-Fi dropping then ends the session,
    // which comes back over Bluetooth (Core.resume).
    fun dropAlt() = run {
        val a = alt ?: return@run
        val w = ws ?: return@run
        val now = System.currentTimeMillis()
        if (ble || !altBle || now - movedAt < FALLBACK_MS || now - (lastRxOf[w] ?: 0L) > ANSWERING_MS) return@run
        alt = null
        lastRxOf.remove(a)
        lastPeerPingOf.remove(a)
        a.close(1000, null)
        Log.i("TwinDesk", "Bluetooth fallback closed. The connection remains on Wi-Fi")
        events.onChange()
    }

    // The session's socket closed: carry on through the other one if it's still there.
    private fun fallBack(): Boolean {
        val a = alt ?: return false
        val previous = ws
        alt = null
        ws = a
        lockTunnel.get()?.takeIf { it.marker === previous }?.cancel()
        ble = altBle
        requestMacNode()
        Log.i("TwinDesk", "session back on ${if (ble) "Bluetooth" else "the network"}")
        events.onRouteResumed()
        return true
    }

    // OkHttp can call back before socket() returns. Queue behind publication of ws, pending
    // or lanHandoff. Unqualified run here is Kotlin's inline scope function.
    private inner class Listener(private val fallback: (() -> WebSocket)? = null) : WebSocketListener() {
        private var opened = false
        override fun onOpen(webSocket: WebSocket, response: Response) = this@Link.run {
            opened = true
            val move = lanHandoff.get()
            if (webSocket === ws) onOpen()
            else if (webSocket === pending) onPendingOpen(webSocket)
            else if (move?.socket === webSocket) handbackOpen(move)
        }
        override fun onMessage(webSocket: WebSocket, text: String) {
            val receivedAt = SystemClock.elapsedRealtime()
            val receivedWall = System.currentTimeMillis()
            // Captured at ingress: a feature must not act on a tenure that changed while queued.
            val revision = widgetRouteRevision
            val policy = events.dockAdmission()?.takeIf { it.marker === webSocket && admitted(it) }
            // The Doctor's Check is timed where its echo arrives, before any link work queues
            // behind it. Only while one waits is the frame parsed here.
            if (roundTripCheck.waiting) onRoundTripEcho(text, webSocket, receivedAt)
            if (webSocket === ws) drain.observe(webSocket)
            this@Link.run {
                if (webSocket === pending) {
                    lastRxOf[webSocket] = receivedWall
                    val m = runCatching { JSONObject(text) }.getOrNull()
                    if (!parting && !cableOnly() && m?.optString("t") == Proto.T.WELCOME && m.optBoolean("resumed")) promote(webSocket, m)
                    else {
                        if (m?.optString("t") == Proto.T.PHONE_APPS_LIST) logInventoryDrop(m, "pending-welcome")
                        pending = null
                        webSocket.cancel()
                    }
                } else if (webSocket === ws || webSocket === alt) {
                    lastRxOf[webSocket] = receivedWall
                    onText(text, webSocket, receivedAt, receivedWall, revision, policy)
                } else if (text.length <= 512) {
                    val m = runCatching { JSONObject(text) }.getOrNull()
                    if (m?.optString("t") == Proto.T.PHONE_APPS_LIST) logInventoryDrop(m, "displaced-socket")
                }
            }
        }
        // The computer closed it (Disconnect, Forget…): answer at once. OkHttp waits for us to,
        // and until then neither side saw the session end.
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            terminalPrimary(webSocket)
            this@Link.run {
                webSocket.close(1000, null)
                gone(webSocket, null)
            }
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            terminalPrimary(webSocket)
            this@Link.run { gone(webSocket, null) }
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            terminalPrimary(webSocket)
            this@Link.run {
                val identity = generateSequence(t) { it.cause }.any { it is CertificateException }
                if (fallback != null && (webSocket === pending || webSocket === ws) &&
                    !opened && !identity && response == null && !parting && !cableOnly() && !dialExpired &&
                    (!reclaimHello || reclaimDeadline > SystemClock.elapsedRealtime()) &&
                    (mode == "pair" || host?.let { store.savedPair(it, hostsKey) } != null)) {
                    endOf.remove(webSocket)
                    if (webSocket === pending) pending = fallback() else ws = fallback()
                    return@run
                }
                gone(webSocket, if (identity) "identity" else if (embedded) "embedded-unavailable" else t.message ?: "failed")
            }
        }
    }

    private fun onOpen() {
        if (cableOnly() && !wired && pair?.wired != true) {
            lastCode = "local"
            ws?.cancel()
            return
        }
        val dial = embeddedDial
        if (dial != null) {
            if (parting || !dial.current()) {
                lastCode = denyCode
                ws?.cancel()
                return
            }
            if (!dial.network.online(dial.node)) {
                ws?.cancel()
                return
            }
        }
        lastRx = System.currentTimeMillis()
        if (mode == "pair") {
            nw = Proto.randomHex(16)
            val start = msg(Proto.T.PAIR_START, "v" to Proto.VERSION, "id" to store.deviceId, "name" to store.deviceName, "os" to Proto.OS, "commit" to Proto.commitOf(nw))
            if (pairNonce.isNotEmpty()) start.put("wired", pairNonce)
            raw(start)
            pair = pair?.copy(phase = "starting")
            events.onChange()
            return
        }
        hello()
    }

    private fun hello(): Unit = synchronized(store) {
        val h = host ?: return
        val allow = dialAdmit
        // Disconnect or a background pause invalidated this automatic dial. Do not send.
        // denyCode is "local" (do not retry) or "paused" (the screen left; the window stays).
        if (cableOnly() && !wired) {
            lastCode = "local"
            ws?.cancel()
            return
        }
        if (parting || store.savedPair(h, hostsKey) == null) {
            lastCode = "local"
            ws?.cancel()
            return
        }
        if (allow?.invoke() == false) {
            lastCode = denyCode
            ws?.cancel()
            return
        }
        if (reclaimDeadline != 0L && SystemClock.elapsedRealtime() >= reclaimDeadline) {
            // Close as a transport failure so Core keeps the saved return intent.
            message = tr("No answer")
            ws?.cancel()
            return
        }
        // rc and resume together: an older host treats hello+resume
        // as a socket move and refuses it. A plain phone hello would take whatever session it holds.
        raw(msg(Proto.T.HELLO, "v" to Proto.VERSION, "id" to store.deviceId, "name" to store.deviceName, "os" to Proto.OS, "token" to h.token).apply {
            if (!embedded) {
                put("fx", 1)
                put("fxPlain", 1)
                if (!wired) put("fx2", 1)
            } else if (h.os == "mac") {
                put("em", 1)
            }
            if (offerPhotoBackup() && h.os == "mac") put("pb", 1)
            // One folder copied into a folder on the Mac (FolderSync.kt); the Mac's welcome says
            // whether it takes it. A missing field is an older Mac, and nothing changes.
            if (h.os == "mac") put("folderSync", 1)
            put("pa", 1)
            put("par", 1)
            if (netemDial?.let { it.socket === ws } == true) put("netem", 1)
            if (reclaimHello) { put("rc", 1); put("resume", "0") }
            put("cable", if (cableOnly()) 1 else 0)
        })
        helloSent = true
        reclaimDeadline = 0L
        helloTimer?.cancel(false)
        helloTimer = exec.schedule({ if (state != "connected") { message = tr("No answer"); ws?.cancel() } }, if (ble) Proto.BLE_TIMEOUT_MS else Proto.TIMEOUT_MS, TimeUnit.MILLISECONDS)
    }

    private fun logInventoryDrop(m: JSONObject, reason: String) {
        Log.w("PhoneApps", "Inventory dropped reason=$reason requestId=${phoneAppsLogId(m)} routeAccepted=false")
    }

    // The echo of a Check, on the socket's own callback and before the link queue: its elapsed
    // time is the arrival's. The Check itself refuses a foreign socket, token or a late arrival.
    private fun onRoundTripEcho(text: String, ingress: WebSocket, receivedAt: Long) {
        // A pong is a tiny envelope around a short token; a screen or file frame is not parsed here.
        if (text.length > 256) return
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        if (m.optString("t") != Proto.T.PONG) return
        roundTripCheck.pong(m.opt("ts"), ingress, receivedAt)
    }

    @JvmOverloads
    private fun onText(text: String, ingress: WebSocket, receivedAt: Long, receivedWall: Long,
                       ingressRevision: Any, policy: TrustedRoute? = events.dockAdmission()) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        val t = m.optString("t")
        // Replace any wire value with the local ingress time before posting to the feature.
        if (t == "lock.ticket") m.put(LOCK_TICKET_RECEIVED_AT, receivedAt)
        if (t == "embedded.route") return onMacNode(ingress, m)
        if (t == "embedded.media") {
            onEmbeddedMedia(ingress, m)
            return
        }
        if (isEmbeddedSource(ingress)) {
            if ((parting && t != Proto.T.WELCOME) || !embeddedMessageAllowed(m, outgoing = false)) {
                if (t == Proto.T.PHONE_APPS_LIST) logInventoryDrop(m, "embedded-ingress-rejected")
                return
            }
            if ((t == "rtc.offer" || t == "audio.offer") &&
                !rewriteEmbeddedOffer(m, embeddedTurn?.port ?: 0)) return
        }
        // Keep queue delay out of liveness and round-trip measurements.
        lastRx = lastRxOf[ingress] ?: System.currentTimeMillis()
        // Other frames still arrive on the fallback socket. Backup frames do not: the socket they
        // came in on used to be discarded before Core.post, so a retired path could stop the new one.
        if (t.startsWith("backup.")) {
            val hook = backupIngress
            if (hook != null) {
                if (ingress === ws && !ble && state == "connected" && !parting) {
                    runCatching { hook(ingress, m) }.onFailure { Log.w("TwinDesk", "photo backup", it) }
                }
                return
            }
        }
        when (t) {
            Proto.T.PAIR_NONCE -> return onNonce(m)
            Proto.T.PAIR_OK -> return onPairOk(m)
            Proto.T.PAIR_CANCEL -> return pairFailed(tr("Pairing was cancelled on the computer."))
            Proto.T.WELCOME -> { if (ingress === ws) onWelcome(m); return }
            Proto.T.ERROR -> return onError(m)
            Proto.T.NET_LAN -> {
                if (ingress === ws && !parting && connected && ble && resumeKey.isNotEmpty()) onLanOffer(m)
                return
            }
            Proto.T.PING -> {
                if (state == "connected") {
                    // This ping already proved the socket. beat() holds our own until the interval
                    // runs out, so a live computer is the only side that pings.
                    lastPeerPingOf[ingress] = lastRx
                    val pong = msg(Proto.T.PONG, "ts" to m.opt("ts"))
                    // Extra fields only on the primary trusted route, on the tenure the frame
                    // arrived on, and never in the way of the echo.
                    val route = trustedRoute(ingress)?.takeIf { it.revision === ingressRevision }
                    if (route != null) laptopPower?.let { hook ->
                        // A sample is evidence only while this phone is watching: no watch, no effect.
                        hook.watch(route, m)?.let { watch ->
                            pong.put("laptopWatch", watch)
                            runCatching { hook.observe(route, m, receivedWall) }
                        }
                    }
                    // On the socket it came in on: the computer judges each of the session's sockets by
                    // its own traffic, and our own ping is held back there while its pings are fresh.
                    ingress.send(pong.toString())
                    beat()
                }
                return
            }
            Proto.T.PONG -> {
                // A Check's opaque echo is correlated where it arrives (Listener.onMessage), so
                // queue delay never becomes its time. Only the heartbeat's numeric sample is here.
                val ts = m.opt("ts")
                if (ts !is String) passiveRtt(lastRx, ts)?.let { rttMs = it }
                return
            }
            QUIET_IDLE -> {
                if (state == "connected") {
                    val wasIdle = peerIdle
                    val wasPerf = peerPerf
                    val wasKeep = peerKeep
                    peerIdle = m.optBoolean("on")
                    if (m.optInt("perf") == 1) peerPerf = true
                    peerKeep = m.optInt("keep") == 1
                    if (wasIdle != peerIdle || wasPerf != peerPerf || wasKeep != peerKeep) nudge()
                }
                return
            }
        }
        if (state == "connected") {
            if (t == "rtc.offer") netemMark(ingress, "rx_rtc_offer")
            val route = trustedRoute(ingress)
            if (t == Proto.T.PHONE_APPS_LIST) {
                Log.i("PhoneApps", "Inventory wire requestId=${phoneAppsLogId(m)} primary=${ingress === ws} routeAccepted=${route != null} ble=$ble embedded=$embedded wired=$wired")
            }
            // Preserve ordinary video and pointer delivery. Apps alone needs the policy
            // observed before the link queue, even when the same socket has returned.
            when (t) {
                "screen.state", "stream.input", "rtc.offer", Proto.T.SCREEN_APPS_RESULT, Proto.T.SCREEN_APP_ACTIVATE_RESULT ->
                    events.onMessage(m, route, ingress, policy?.takeIf { it.revision === ingressRevision })
                else -> events.onMessage(m, route, ingress)
            }
        } else if (t == Proto.T.PHONE_APPS_LIST) {
            logInventoryDrop(m, "not-connected")
        }
    }

    internal var routeNetwork: EmbeddedNetwork? = null
    internal var macNodeChanged: () -> Unit = {}
    private var macWelcomed = false
    private var routeRequest: Pair<Any, String>? = null

    internal fun networkChanged() = run {
        if (routeRequest?.first !== routeNetwork?.runningEpoch) requestMacNode()
    }

    // Every promotion (including a return to a previous socket) and Network restart gets a new request.
    private fun requestMacNode() {
        routeRequest = null
        val epoch = routeNetwork?.runningEpoch ?: return
        val address = endpoint()?.first ?: return
        if (!macWelcomed || currentTrustedRoute() == null || embedded || cableOnly() || lastCode != null ||
            !(ble || wired || Lan.isPrivate(address) || Lan.isLinkLocal(address))) return
        val request = Proto.randomHex(16)
        routeRequest = epoch to request
        raw(msg("embedded.route.want", "request" to request))
    }

    private fun onMacNode(source: WebSocket, m: JSONObject) {
        val node = (m.opt("node") as? String)?.takeIf(stableNode::matches) ?: return
        val old = synchronized(store) {
            val h = host ?: return
            val request = routeRequest ?: return
            if (request.first !== routeNetwork?.runningEpoch || request.second != m.opt("request") ||
                !macWelcomed || trustedRoute(source) == null || embedded || cableOnly() || lastCode != null ||
                m.opt("macId") != h.id || !store.refreshMacNode(h, node)) return
            val previous = h.embeddedNode
            // Keep the active host object. Lock and file transfers may still own this exact session.
            h.embeddedNode = node
            previous
        }
        routeNetwork?.reportBinding(old != null, old == node)
        if (old == node) return
        routeNetwork?.reportRoutes()
        macNodeChanged()
    }

    private fun onEmbeddedMedia(source: WebSocket, m: JSONObject) {
        val dial = embeddedDial ?: return
        val route = trustedRoute(source) ?: return
        val node = dial.node
        if (embeddedTurn != null || host?.os != "mac" || host?.embeddedNode != node) return
        val key = (m.opt("key") as? String)?.takeIf(embeddedMediaKey::matches) ?: return
        val turn = EmbeddedTurn(
            current = { embeddedDial === dial && !dial.cancelled && accepts(route) && host?.embeddedNode == node },
            connect = { allowed, listener ->
                openEmbeddedStream(dial, node, route, allowed, listener) { local ->
                    Request.Builder().url("wss://127.0.0.1:$local/embedded/turn")
                        .header("X-TwinDesk-Media", key).build()
                }
            },
        )
        embeddedTurn = turn
        turn.start {
            run {
                if (embeddedTurn === turn && embeddedMediaReady(route)) events.onEmbeddedMediaReady(route)
            }
        }
    }

    private fun openEmbeddedStream(dial: EmbeddedDial, node: String, route: TrustedRoute, allowed: () -> Boolean,
                                   listener: WebSocketListener, request: (Int) -> Request): EmbeddedTurn.Tunnel? {
        if (!allowed()) return null
        val bridge = dial.network.dial(node) ?: return null
        if (allowed()) {
            val socket = runCatching {
                client(route.fp, bridge).newWebSocket(request(bridge.port), listener)
            }.getOrNull()
            if (socket != null) return EmbeddedTurn.Tunnel(socket) { dial.network.releaseNow(bridge) }
        }
        dial.network.releaseNow(bridge)
        return null
    }

    private fun onNonce(m: JSONObject) {
        val p = pair ?: return
        if (embeddedDial?.allowed() == false) return pairFailed(tr("The TwinDesk Network pairing was cancelled."))
        val nonce = m.optString("nonce")
        if (mode != "pair" || nw.isEmpty() || !Regex("^[0-9a-f]{32,128}$").matches(nonce) || nonce.length % 2 != 0) {
            return pairFailed(tr("The computer sent an invalid pairing response."))
        }
        raw(msg(Proto.T.PAIR_REVEAL, "nonce" to nw))
        pair = p.copy(phase = "code", code = Proto.sasCode(seenFp, nw, nonce))
        if (p.wired || p.qr) {
            raw(msg(Proto.T.PAIR_CONFIRM))
            pair = pair?.copy(phase = "waiting")
        }
        events.onChange()
    }

    private fun onPairOk(m: JSONObject) {
        val p = pair ?: return
        if (mode != "pair" || p.phase != "waiting") return
        val token = m.optString("token")
        val id = m.optString("macId")
        if (token.isEmpty() || id.isEmpty()) return pairFailed(tr("The computer sent an invalid pairing response."))
        // Through the cable the address is this phone's own end of adb reverse: the computer's
        // network address comes from discovery when it's seen (Core.connect), else the cable again.
        // Through Bluetooth likewise: no network address yet (Core keeps the pipe for it).
        val dial = embeddedDial
        val offer = dial?.offer
        val h = if (dial != null && offer != null) {
            if (id != offer.id || m.optString("os") != "mac" || !token.matches(Regex("[0-9a-f]{64}"))) {
                return pairFailed(tr("The Mac didn’t match the pairing code."))
            }
            synchronized(store) {
                val previous = store.hosts().firstOrNull { it.id == id }
                if (parting || !dial.allowed() || (previous != null && (previous.fp != offer.pin || previous.os != "mac"))) {
                    null
                } else {
                    val name = m.optString("macName").take(64).ifEmpty { p.name }
                    val savedAddress = previous?.address.orEmpty()
                    val address = if (savedAddress == "localhost" || savedAddress == "::1" ||
                        savedAddress.startsWith("127.") || savedAddress.startsWith("::ffff:127.")) "" else savedAddress
                    val port = if (address.isEmpty()) Proto.PORT else previous?.port ?: Proto.PORT
                    // A pairing made again is a new pairing lifetime, whatever id or certificate it
                    // shares with the old record (Store.putHost follows that, not the token).
                    (previous?.copy(name = name, address = address, port = port, token = token, embeddedNode = offer.node,
                        diagnosticOs = "mac", pairLifetime = "") ?: Host(id, name, "mac", "", Proto.PORT, offer.pin, token,
                        System.currentTimeMillis(), embeddedNode = offer.node, diagnosticOs = "mac"))
                        .also { store.putHost(it, hostsKey, verifiedNode = offer.node) }
                }
            } ?: return pairFailed(tr("The Mac didn’t match the pairing code."))
        } else {
            // The person agreed to the computer the link names. Another id here could be one already
            // paired, whose certificate and token this would replace. A pairing by address, by code or
            // through the cable carries no id to compare: it saves the computer that answered.
            if (pairId.isNotEmpty() && id != pairId) return pairFailed(tr("The Mac didn’t match the pairing code."))
            val address = if (p.wired || p.ble) "127.0.0.1" else p.address
            val port = if (p.wired || p.ble) Proto.PORT else p.port
            Host(id, m.optString("macName").take(64).ifEmpty { p.name }, m.optString("os", "mac"),
                address, port, seenFp, token, System.currentTimeMillis(), diagnosticOs = Host.diagnosticRole(m.opt("os")))
                .also {
                    store.putHost(it, hostsKey)
                    it.embeddedNode = store.savedPair(it, hostsKey)?.embeddedNode
                }
        }
        pair = null
        mode = "session"
        host = h
        wired = p.wired
        ble = p.ble
        setState("connecting", "")
        hello()
    }

    private fun onWelcome(m: JSONObject) {
        if (mode != "session" || state == "connected" || !helloSent) return
        helloTimer?.cancel(false)
        val h = host ?: return
        if (parting || (cableOnly() && !wired)) {
            lastCode = "local"
            if (helloSent) raw(msg(Proto.T.BYE))
            val rejected = ws
            rejected?.close(1000, "disconnected")
            exec.schedule({ if (ws === rejected) rejected?.cancel() }, 2, TimeUnit.SECONDS)
            return
        }
        // Check the current return intent before welcome becomes a session. A refused late
        // welcome still closes gracefully after BYE, so the Mac can drop its temporary grace.
        if (dialAdmit != null) {
            val allow = dialAdmit
            if (allow != null && !allow()) {
                lastCode = denyCode
                reclaimHello = false
                dialAdmit = null
                val rejected = ws
                if (helloSent) {
                    raw(msg(Proto.T.BYE, "retry" to !parting))
                    rejected?.close(1000, "return cancelled")
                    exec.schedule({ if (ws === rejected) rejected?.cancel() }, 2, TimeUnit.SECONDS)
                } else rejected?.cancel()
                return
            }
        }
        // Some older hosts omit the ID. An explicit ID, when sent, must still agree; a fenced
        // resume dial is already bound by its saved pair and the pinned certificate, so it does
        // not turn a legacy welcome with no ID into a mismatch.
        if ((m.has("macId") || reclaimHello || netemDial != null || embedded) &&
            m.opt("macId") != h.id) {
            lastCode = "reclaim"
            message = tr("{name} didn’t confirm this pairing. Use Connect to try again.", "name" to h.name)
            reclaimHello = false
            ws?.cancel()
            return
        }
        canReclaim = m.optInt("rc", 0) == 1 && h.os in Core.RETURN_OS
        appsReady = h.os == "mac" && m.opt("pa") == 1
        reclaimHello = false
        m.optString("macName").takeIf { it.isNotEmpty() }?.let { h.name = it.take(64) }
        if (!embedded && m.has("tail")) h.tail = Tailnet.clean(m.optJSONArray("tail")) // its Tailscale addresses (Tailnet.kt)
        if (!embedded && m.has("relay")) h.relay = RelayInfo.from(m.optJSONObject("relay")) // its own relay, or none now (Relay.kt)
        hostLan = Lan.clean(m.optJSONArray("lan"))
        hostLanPort = m.optInt("lanPort", 0).takeIf { it in 1..65535 } ?: 0
        h.lastSeen = System.currentTimeMillis()
        val dial = embeddedDial
        val welcomed = if (dial != null) {
            val saved = synchronized(store) {
                val current = store.hosts().firstOrNull { it.sameEmbeddedPair(h) }
                if (parting || !dial.allowed() || current == null ||
                    current.embeddedNode?.let { it != dial.node } == true) null
                else current.copy(name = h.name, lastSeen = h.lastSeen, embeddedNode = dial.node)
                    .also { store.putHost(it, verifiedNode = dial.node) }
            }
            if (saved == null) {
                lastCode = "local"
                ws?.cancel()
                return
            }
            if (embeddedPairRejected(h)) rejectedEmbeddedPair = null
            host = saved
            saved
        } else {
            synchronized(store) {
                val saved = store.savedPair(h, hostsKey)
                if (parting || saved == null || dialAdmit?.invoke() == false) {
                    lastCode = if (saved == null || parting) "local" else denyCode
                    ws?.cancel()
                    return
                }
                // The relay's 127.0.0.1, and a Tailscale address, belong to this attempt (shared/tailnet.js remembered).
                val keepAddress = (h.address == "127.0.0.1" && h.port in Relay.ports) || Tailnet.remembered(h.address, saved.address, saved.tail + h.tail) != h.address
                store.putHost(if (keepAddress) h.copy(address = saved.address, port = saved.port) else h, hostsKey)
                diagnosticPair = h.takeIf {
                    it.diagnosticOs != null && it.os == it.diagnosticOs && m.opt("macId") == it.id &&
                        m.opt("os") == it.diagnosticOs
                }
            }
            h
        }
        rttMs = null
        resumeKey = m.optString("resume")
        fxToken = m.optString("fx").takeIf { Regex("^[0-9a-f]{32}$").matches(it) } ?: ""
        fxPlain = m.optJSONObject("fxPlain")?.let { p ->
            val port = p.optInt("port", 0)
            val token = p.optString("token")
            val p2 = p.optInt("fx2Port", 0).takeIf { it in 1..65535 } ?: 0
            if (port in 1..65535 && Regex("^[0-9a-f]{32}$").matches(token)) Fx.Plain(port, token, p2) else null
        }
        fx2Port = m.optJSONObject("fx2")?.optInt("port", 0)?.takeIf { it in 1..65535 && fxToken.isNotEmpty() } ?: 0
        ws?.let { lastRxOf[it] = System.currentTimeMillis() }
        // Each of the session's sockets on its own: a quiet fallback goes, the session lives on.
        peerIdle = false
        peerPerf = false
        peerKeep = false
        lastPeerPingOf.clear()
        saidSig = ""
        idleTrue = false
        idlePerf = false
        quietSince = 0L
        quietEnd = 0L
        quietPing = 0L
        perfSince = 0L
        perfPing = 0L
        perfEnd = 0L
        probeAt = 0L
        probed = false
        lastUse = System.currentTimeMillis()
        scheduleBeat(Proto.PING_MS)
        peerBackup = m.opt("pb") == 1
        peerFolderSync = m.opt("folderSync") == 1
        macWelcomed = hostsKey == "hosts" && dial == null && netemDial == null && h.os == "mac" &&
            m.opt("macId") == h.id && m.opt("os") == "mac" && h.token.isNotBlank() && h.fp == seenFp
        setState("connected", "")
        requestMacNode()
        dial?.network?.reportDial(true)
        netemElapsed(ws)?.let { Log.i("TwinDeskNetem", "welcome_ms=$it") }
        events.onWelcome(welcomed)
    }

    private fun cancelBeat() {
        beatDue = Long.MAX_VALUE
        pinger?.cancel(false)
        pinger = null
        quietAlarm?.let { alarms?.cancel(it) }
        quietAlarm = null
    }

    private fun scheduleBeat(delay: Long, quiet: Boolean = delay > Proto.PING_MS) {
        cancelBeat()
        val due = SystemClock.elapsedRealtime() + delay
        if (quiet) {
            beatDue = due
            val alarm = AlarmManager.OnAlarmListener { checkBeatDeadline() }
            runCatching {
                alarms?.setExact(AlarmManager.ELAPSED_REALTIME, due, "TwinDesk:quiet", alarm, alarmHandler)
                quietAlarm = alarm
            }
        }
        pinger = exec.schedule({ beat() }, delay, TimeUnit.MILLISECONDS)
    }

    // Discovery already runs while the process is awake. It also covers alarm deferral by Android.
    internal fun checkBeatDeadline() {
        if (SystemClock.elapsedRealtime() < beatDue) return
        run { if (SystemClock.elapsedRealtime() >= beatDue) beat() }
    }

    // Each of the session's sockets on its own: a quiet fallback goes, the session lives on.
    private var beatFailures = 0
    private var lastBeatError = -60_000L

    private fun beat() {
        if (state != "connected") return
        var delay = Proto.PING_MS
        var failed = false
        try {
            delay = beatConnected()
            beatFailures = 0
        } catch (e: Exception) {
            failed = true
            delay = (Proto.PING_MS shl beatFailures).coerceAtMost(30_000L)
            beatFailures = (beatFailures + 1).coerceAtMost(5)
            val now = SystemClock.elapsedRealtime()
            if (now - lastBeatError >= 60_000L) {
                lastBeatError = now
                Log.e("TwinDesk", "link heartbeat", e)
            }
        } finally {
            // The 3 s tier must not take the quiet alarm: that alarm is for the multi-minute sleep.
            if (state == "connected") scheduleBeat(delay.coerceAtLeast(1L), !failed && beatAlarm && delay > Proto.PING_MS)
        }
    }

    private fun beatConnected(): Long {
        val now = System.currentTimeMillis()
        beatAlarm = false
        sayIdle(now)
        val peerWantsPerf = peerKeep && peerPerf
        // 3 s / 10 s only when nothing is live, the peer said idle, and one end's only reason is
        // Prioritize performance, and the peer sent perf:1. Otherwise today's rules.
        val perfNow = !ble && peerIdle && peerPerf && (idlePerf || (idleTrue && peerWantsPerf))
        val quietNow = !perfNow && quietLink(idleTrue && !peerWantsPerf, peerIdle, ble)
        if (perfNow && perfSince == 0L) {
            if (quietSince != 0L) { quietSince = 0L; quietEnd = now; probeAt = 0L; probed = false }
            perfSince = now
            Log.i("TwinDesk", "link idle, performance: pings every ${Proto.PING_MS_IDLE_PERF / 1000} s")
        }
        if (!perfNow && perfSince != 0L) {
            perfSince = 0L
            perfPing = 0L
            perfEnd = now
            // The same beat can enter the 5 min quiet. "link active" would be a lie in front of "link quiet".
            if (!quietNow) Log.i("TwinDesk", "link active: pings every second")
        }
        if (quietNow && quietSince == 0L) { quietSince = now; Log.i("TwinDesk", "link quiet: pings every ${QUIET_PING_MS / 60000} min") }
        if (!quietNow && quietSince != 0L) { quietSince = 0L; quietEnd = now; probeAt = 0L; probed = false; Log.i("TwinDesk", "link active: pings every second") }
        var primaryRx = lastRx
        for (w in listOfNotNull(ws, alt)) {
            val onBle = if (w === ws) ble else altBle
            val limit = if (onBle) Proto.BLE_TIMEOUT_MS else Proto.TIMEOUT_MS
            var rx = maxOf(lastRxOf[w] ?: lastRx, if (onBle) bleRx() else 0L, if (onBle) 0L else maxOf(quietEnd, perfEnd))
            if (!onBle && perfNow) {
                if (quietEnd == now || perfEnd == now) rx = maxOf(rx, now) // a tier change does not inherit the old silence
                if (w === ws) primaryRx = rx
                if (now - rx > Proto.TIMEOUT_MS_IDLE_PERF) {
                    Log.i("TwinDesk", "network socket silent for ${now - rx} ms on an idle performance link, closing")
                    if (w === ws && alt == null) message = tr("Not responding")
                    w.cancel()
                    continue
                }
                val interval = Proto.PING_MS_IDLE_PERF
                if (ownPingWanted(w, now, interval, now - maxOf(perfPing, perfSince) >= interval, perfPing)) {
                    perfPing = now
                    w.send(msg(Proto.T.PING, "ts" to now).toString())
                }
                continue
            }
            if (!onBle && quietNow) {
                if (w === ws && probeAt != 0L) { // something went out while quiet: is anyone there?
                    if (rx >= probeAt) { probeAt = 0L; probed = false }
                    else if (!probed) {
                        // The probe is the question. A recent computer ping does not replace it.
                        probed = true
                        quietPing = now
                        w.send(msg(Proto.T.PING, "ts" to now).toString())
                        if (w === ws) primaryRx = rx
                        continue
                    } else if (now - probeAt > Proto.TIMEOUT_MS) {
                        Log.i("TwinDesk", "no answer on a quiet link, closing")
                        if (alt == null) message = tr("Not responding")
                        w.cancel()
                        continue
                    } else {
                        if (w === ws) primaryRx = rx
                        continue
                    }
                }
                if (w === ws) primaryRx = rx
                if (now - rx > QUIET_TIMEOUT_MS) {
                    Log.i("TwinDesk", "network socket silent for ${now - rx} ms on a quiet link, closing")
                    if (w === ws && alt == null) message = tr("Not responding")
                    w.cancel()
                } else {
                    val interval = QUIET_PING_MS
                    if (ownPingWanted(w, now, interval, now - maxOf(quietPing, quietSince) >= interval, quietPing)) {
                        quietPing = now
                        w.send(msg(Proto.T.PING, "ts" to now).toString())
                    }
                }
                continue
            }
            if (w === ws) primaryRx = rx
            if (now - rx > limit) {
                Log.i("TwinDesk", "${if (onBle) "Bluetooth" else "network"} socket silent for ${now - rx} ms, closing")
                if (w === ws && alt == null) message = tr("Not responding")
                w.cancel()
            } else if (ownPingWanted(w, now, Proto.PING_MS, true, 0L)) {
                w.send(msg(Proto.T.PING, "ts" to now).toString())
            }
        }
        beatAlarm = quietNow && alt == null && probeAt == 0L
        // A fallback socket, or a probe still out, stays on the 1 s timer: that is what notices it.
        if (alt != null || probeAt != 0L) return Proto.PING_MS
        val peerAt = ws?.let { lastPeerPingOf[it] } ?: 0L
        // The 1 s tier keeps its 1 s timer whenever we sent (or had nothing to skip). A fresh
        // computer ping is the one case that pushes the next wake out to the end of that window
        // (interval plus jitter grace), still no later than the silence limit. A socket we are
        // already closing stays on 1 s too.
        if (!perfNow && !quietNow) {
            val peerWindow = Proto.PING_MS + peerGrace(Proto.PING_MS)
            val fresh = peerAt != 0L && now >= peerAt && now - peerAt < peerWindow
            if (!fresh) return Proto.PING_MS
            val limit = if (ble) Proto.BLE_TIMEOUT_MS else Proto.TIMEOUT_MS
            return quietBeatDelay(peerAt + peerWindow, primaryRx + limit + 1, now)
        }
        val interval = if (perfNow) Proto.PING_MS_IDLE_PERF else QUIET_PING_MS
        val peerWindow = interval + peerGrace(interval)
        val fresh = peerAt != 0L && now >= peerAt && now - peerAt < peerWindow
        val pingAt = if (fresh) peerAt + peerWindow else if (perfNow) maxOf(perfPing, perfSince) + interval else maxOf(quietPing, quietSince) + interval
        val expires = if (perfNow) maxOf(primaryRx, perfEnd) + Proto.TIMEOUT_MS_IDLE_PERF + 1
            else maxOf(primaryRx, quietEnd) + QUIET_TIMEOUT_MS + 1
        return quietBeatDelay(pingAt, expires, now)
    }

    // A computer ping stays fresh for interval + a little slack, so ordinary Wi-Fi and timer
    // jitter does not wake the phone to send the ping the computer is about to send. The slack
    // stays inside the silence timeout (1.5 s < 8 s, 4 s < 10 s, 310 s < 660 s).
    private fun peerGrace(interval: Long): Long = when (interval) {
        Proto.PING_MS -> 500L
        Proto.PING_MS_IDLE_PERF -> 1_000L
        QUIET_PING_MS -> 10_000L
        else -> 0L
    }

    // Skip our ping while the computer's is still inside this window. Once that window has
    // passed, send on this beat (not a beat later), unless we already sent one in the interval.
    // A backward wall-clock step (peerAt or sentAt in the future) is not fresh. sentAt 0: the
    // 1 s tier, which sends on every beat when the computer has not just pinged.
    // A quiet probe does not come through here.
    private fun ownPingWanted(w: WebSocket, now: Long, interval: Long, cadenceDue: Boolean, sentAt: Long): Boolean {
        val peerAt = lastPeerPingOf[w] ?: 0L
        val peerWindow = interval + peerGrace(interval)
        if (peerAt != 0L && now >= peerAt && now - peerAt < peerWindow) return false
        if (sentAt != 0L && now >= sentAt && now - sentAt < interval) return false
        if (peerAt != 0L) return true
        return cadenceDue
    }

    private val pairErrors get() = mapOf(
        Proto.E.PAIR_REFUSED to tr("Pairing was refused."),
        Proto.E.PAIR_TIMEOUT to tr("Pairing timed out."),
        Proto.E.BUSY to tr("That computer is busy pairing with another device."),
        Proto.E.VERSION_MISMATCH to tr("That computer runs a different version of TwinDesk. Update both devices."),
    )

    private fun onError(m: JSONObject) {
        val code = m.optString("code")
        lastCode = code
        if (mode == "pair") return pairFailed(pairErrors[code] ?: tr("Pairing failed ({code}).", "code" to code))
        if (embedded && state == "connecting" && helloSent && code == Proto.E.BAD_TOKEN) {
            rejectedEmbeddedPair = host?.copy()
        }
        message = when (code) {
            Proto.E.BAD_TOKEN -> if (embedded) tr("The Mac didn’t accept this TwinDesk Network pairing. Scan a fresh pairing code.")
                else tr("{name} forgot this phone. Pair again.", "name" to (host?.name ?: tr("The computer")))
            Proto.E.BUSY -> m.optString("message").ifEmpty { tr("Busy with another device") }
            Proto.E.REPLACED -> m.optString("message").ifEmpty { tr("Another device connected") }
            Proto.E.RELEASED -> tr("Disconnected from {name}", "name" to (host?.name ?: tr("the computer")))
            Proto.E.ASLEEP -> tr("{name} is asleep", "name" to (host?.name ?: tr("The computer")))
            else -> tr("Closed ({code})", "code" to code)
        }
        if (!embedded && code == Proto.E.BAD_TOKEN) {
            val removed = synchronized(store) {
                host?.takeIf { store.savedPair(it, hostsKey) != null }?.also {
                    store.forgetHostClearingCredentials(it.id, hostsKey)
                }
            }
            // The saved pair is gone now: the laptop watch must stop renewing before teardown,
            // and files waiting for that pairing go with it.
            removed?.let { laptopPower?.pairRemoved(it); pairForgotten?.invoke(it.id) }
        }
    }

    private fun pairFailed(error: String) {
        val p = pair ?: return
        pair = p.copy(phase = "failed", error = error, code = "")
        val wasEmbedded = embedded
        closeSocket()
        if (wasEmbedded) setState("idle", "") else events.onChange()
    }

    private fun dropOthers() {
        resumeKey = ""
        lanOffer = null
        lanCapable = false
        lanAskAfter = 0L
        resumeTried.clear()
        alt?.cancel()
        alt = null
        pending?.cancel()
        pending = null
        pendingAttempt = null
        lastRxOf.clear()
        lastPeerPingOf.clear()
    }

    private fun onClose(failure: String?) {
        lanHandoff.getAndSet(null)?.socket?.cancel()
        val dial = embeddedDial
        val embeddedHost = host
        if (dial != null && dial.offer == null && embeddedHost != null && !helloSent && lastCode == null &&
            !parting && dial.current() && dial.remaining.hasNext()) {
            ws = null
            helloTimer?.cancel(false)
            dial.bridge?.let(dial.network::release)
            dial.bridge = null
            if (openNextEmbedded(dial, embeddedHost.fp)) return
        }
        Log.i("TwinDesk", "link closed: mode=$mode state=$state ble=$ble failure=$failure code=$lastCode")
        if (dial != null && state == "connecting" && !parting && !dial.cancelled) dial.network.reportDial(false)
        val wasReclaim = reclaimHello
        val wasEmbedded = embedded
        val discoveryMiss = wasEmbedded && embeddedHost?.embeddedNode == null && !helloSent
        if (wasEmbedded && parting) lastCode = "local"
        cancelBeat()
        quietSince = 0L
        helloTimer?.cancel(false)
        reclaimHello = false
        reclaimDeadline = 0L
        dialAdmit = null
        helloSent = false
        diagnosticPair = null
        macWelcomed = false
        routeRequest = null
        ws = null
        lockTunnel.get()?.cancel()
        closeEmbedded()
        appsReady = false
        netemDial = null
        fxToken = ""
        fxPlain = null
        fx2Port = 0
        peerBackup = false
        dropOthers()
        if (mode == "pair") {
            val p = pair
            if (p != null && p.phase != "failed") {
                if (wasEmbedded) {
                    pairFailed(if (failure == "identity") tr("The Mac didn’t match the pairing code.") else tr("The TwinDesk Network connection closed."))
                    setState("idle", "")
                    return
                }
                // The deadline cancelled the dial: say that, not the library's word for a cancelled call.
                val why = if (dialExpired) tr("No answer") else failure
                pairFailed(if (p.phase == "connecting") tr("Couldn’t connect to {address}{reason}.", "address" to p.address, "reason" to (why?.let { " ($it)" } ?: "")) else tr("The connection closed."))
            }
            return
        }
        val was = state
        host?.let { connectionObservations.closed(it.id, it.fp, lastCode, failure == "identity" && !discoveryMiss, System.currentTimeMillis()) }
        if (failure == "identity" && !discoveryMiss && (!wasReclaim || wasEmbedded)) {
            setState("failed", tr("{name} looks different now. Forget it and pair again.", "name" to (host?.name ?: tr("The computer"))))
        } else if (failure == "identity" && wasReclaim) {
            // Discovery is unauthenticated. An unrelated computer at a candidate address must
            // not erase the saved pairing or its return intent; another candidate may be genuine.
            setState("idle", tr("Reconnecting…"))
        } else {
            if (message.isEmpty() && failure != null && lastCode != "paused") message = if (wasEmbedded) tr("The Mac is unavailable on TwinDesk Network.") else failure
            setState(if (was == "connected" || was == "connecting") "idle" else was, message)
        }
        host?.let {
            if (wasEmbedded) events.onEmbeddedClosed(it, lastCode) else events.onClosed(it, lastCode)
        }
    }

    private fun closeEmbedded() {
        val dial = embeddedDial ?: return
        embeddedDial = null
        closeEmbeddedTurn()
        dial.mirrorCall.getAndSet(null)?.cancel()
        dial.closeFolderCalls()
        dial.closeReverseChildren()
        dial.bridge?.let(dial.network::release)
    }

    private fun closeEmbeddedTurn() {
        embeddedTurn?.close()
        embeddedTurn = null
    }

    private fun closeSocket(drainEmbedded: Boolean = false, closeCode: String = "local", onDrained: () -> Unit = {}) {
        lanHandoff.getAndSet(null)?.socket?.cancel()
        val dial = embeddedDial
        val wasEmbedded = dial != null
        cancelBeat()
        helloTimer?.cancel(false)
        dialExpired = false
        reclaimHello = false
        reclaimDeadline = 0L
        dialAdmit = null
        helloSent = false
        diagnosticPair = null
        macWelcomed = false
        routeRequest = null
        val w = ws
        ws = null
        lockTunnel.get()?.cancel()
        embeddedDial = null
        closeEmbeddedTurn()
        dial?.mirrorCall?.getAndSet(null)?.cancel()
        dial?.closeFolderCalls()
        dial?.closeReverseChildren()
        appsReady = false
        netemDial = null
        fxToken = ""
        fxPlain = null
        fx2Port = 0
        peerBackup = false
        dropOthers()
        val wasConnected = state == "connected"
        if (wasConnected) state = "idle"
        if (dial != null) {
            // Detach authority now. The old socket may only drain its already-queued frames.
            if (drainEmbedded && w != null && w.close(1000, null)) {
                exec.schedule({
                    w.cancel()
                    dial.bridge?.let(dial.network::release)
                    onDrained()
                }, EMBEDDED_GOODBYE_DRAIN_MS, TimeUnit.MILLISECONDS)
            } else {
                w?.cancel()
                dial.bridge?.let(dial.network::release)
                onDrained()
            }
        } else {
            w?.close(1000, null)
            onDrained()
        }
        if (wasConnected) host?.let {
            if (wasEmbedded) events.onEmbeddedClosed(it, closeCode) else events.onClosed(it, closeCode)
        }
    }

    private fun raw(m: JSONObject) {
        ws?.send(m.toString())
    }

    private fun setState(s: String, msg: String) {
        state = s
        message = msg
        events.onChange()
    }
}

// The session's sockets without Nagle: input (a pen's 120–240 samples a second, pointer moves) goes
// out at once instead of waiting for the computer to acknowledge what went before (40–200 ms with
// its delayed ACKs). OkHttp leaves Nagle on; the TLS socket is layered over these.
private val noDelaySockets = NoDelaySocketFactory(javax.net.SocketFactory.getDefault())

private class NoDelaySocketFactory(private val base: javax.net.SocketFactory) : javax.net.SocketFactory() {
    private fun nd(s: java.net.Socket) = s.apply { runCatching { tcpNoDelay = true } }
    override fun createSocket() = nd(base.createSocket())
    override fun createSocket(host: String?, port: Int) = nd(base.createSocket(host, port))
    override fun createSocket(host: String?, port: Int, localHost: java.net.InetAddress?, localPort: Int) = nd(base.createSocket(host, port, localHost, localPort))
    override fun createSocket(host: java.net.InetAddress?, port: Int) = nd(base.createSocket(host, port))
    override fun createSocket(address: java.net.InetAddress?, port: Int, localAddress: java.net.InetAddress?, localPort: Int) = nd(base.createSocket(address, port, localAddress, localPort))
}

// OkHttp exposes a byte count but no write-completion callback. Inbound traffic lets
// us observe a drain early. On a write-only stream, back off while the count is flat.
internal class QueueDrain {
    private val lock = Object()
    @Volatile private var generation = 0L
    @Volatile private var blockedAt = 0L
    private var waiters = 0

    fun observe(socket: WebSocket) {
        val high = blockedAt
        if (high > 0 && socket.queueSize() < high) signal()
    }

    fun signal() = synchronized(lock) {
        generation++
        lock.notifyAll()
    }

    // A negative sample means cancelled. Never call a socket or feature under lock.
    // Sample the generation first so even a stop during the predicate prevents parking.
    fun await(limit: Long, maxPauseMs: Long = 64L, budget: (Long) -> Long = { it }, queued: () -> Long): Boolean {
        val thread = Thread.currentThread()
        if (thread.isInterrupted) return false
        val initial = generation
        var previous = queued()
        if (previous < 0) return false
        if (previous <= limit && initial == generation) return !thread.isInterrupted
        synchronized(lock) {
            waiters++
            blockedAt = previous
        }
        try {
            var delay = 2L
            while (!thread.isInterrupted) {
                val observed = generation
                val size = queued()
                if (size < 0) return false
                if (size < previous) {
                    delay = 2L
                    // One pump may see the drop before another pump's longer timeout.
                    synchronized(lock) { if (waiters > 1) signal() }
                }
                if (size <= limit && observed == generation) return !thread.isInterrupted
                previous = size
                blockedAt = size
                if (observed != generation) continue
                val pause = budget(delay)
                if (pause <= 0) return false
                synchronized(lock) {
                    if (generation == observed) lock.wait(pause)
                }
                delay = minOf(if (delay < 4) delay + 1 else delay * 2, maxPauseMs)
            }
        } catch (_: InterruptedException) {
            thread.interrupt()
        } finally {
            synchronized(lock) { if (--waiters == 0) blockedAt = 0L }
        }
        return false
    }
}
