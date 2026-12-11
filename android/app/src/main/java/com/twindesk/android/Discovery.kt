// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Discovery on UDP DISCOVERY_PORT, as on the computers: beacons to every broadcast address (we are a
// guest: role 'guest'), answers probes, and keeps the computers nearby. A Mac's invite (its phone
// tile was clicked, or Pair) arrives here too.
//
// With the screen off the multicast lock goes and beacons slow down: held, it lets every
// broadcast on the Wi-Fi (ARP, mDNS, SSDP…) wake the phone, all day. Invites and probes sent to
// our own address are unicast and still arrive; the computers' broadcasts wait for the screen.
package com.twindesk.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkRequest
import android.net.NetworkCapabilities
import android.os.Build
import android.net.wifi.WifiManager
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.concurrent.thread

// Screen off: two beacons per DEVICE_STALE_MS, so a computer keeps listing us while we're awake.
private const val TARGETS_TTL_MS = 30_000L
// A packet's handling that takes this long is stuck: its stack goes to the log, and a new worker
// takes the packets after it.
private const val STUCK_MS = 5000L

data class Found(
    val id: String,
    val name: String,
    val os: String,
    val address: String,
    val port: Int,
    val fp: String,
    val lastSeen: Long,
    val invited: Boolean,
    val rc: Boolean = false, // beacon rc:1: this host accepts a non-takeover reclaim (shared/reclaim.js)
    val tv: Boolean = false, // beacon tv:1: TwinDesk TV (android-tv/), which hosts this phone's trackpad
)

class Discovery(
    private val ctx: Context,
    private val self: () -> JSONObject, // {id, name}
    private val onChange: () -> Unit,
    private val onInvite: (Found) -> Unit,
) {
    val found = ConcurrentHashMap<String, Found>()
    // Other phones with TwinDesk (their beacon's `ap`, Peer.kt): port is their phone server's, 0 while
    // they don't host one. Kept apart from `found`, which is only computers.
    val phones = ConcurrentHashMap<String, Found>()
    @Volatile var peerPort = 0 // ours, in our beacon as `phost` while we host
    // Connect with Android on (Peer.kt): our beacon says `ap` (every phone app lists only a phone that
    // does), and other phones are listed and heard. Off: phones don't see this one at all.
    @Volatile var peerOn = false
    @Volatile var onPeerAsk: ((Found, JSONObject) -> Unit)? = null // another phone's peer.* (Peer.kt)
    @Volatile var onHost: ((Found, Boolean) -> Unit)? = null // every computer beacon, including one whose fields did not change
    @Volatile var onBeaconCycle: (() -> Unit)? = null
    @Volatile var onRouteAvailable: (() -> Unit)? = null
    @Volatile var onNetworkChange: (() -> Unit)? = null
    @Volatile var error = ""
    // Android refuses our packets to the network (EPERM on every beacon): Android 17's local network
    // protection while Nearby devices isn't allowed, or the app's network access restricted.
    // Computers then see this phone only over Bluetooth. Overview says so; a packet heard from the
    // network clears it.
    @Volatile var lanBlocked = false
        private set
    @Volatile private var sock: DatagramSocket? = null
    // True only while start() has not been matched by stop(). An empty list() is also what a
    // scan that is not looking returns (USB cable only stops it). Callers that warn about a
    // missing computer must read this, or a cable-only session looks the same as "not on Wi-Fi".
    @Volatile var running = false
        private set
    private var lock: WifiManager.MulticastLock? = null
    @Volatile private var screenOn = true
    private var screenWatch: BroadcastReceiver? = null
    private val beaconSignal = Object()
    private var beaconRevision = 0L
    @Volatile private var connected = false
    private val connectivity get() = ctx.getSystemService(ConnectivityManager::class.java)
    private data class Targets(val addresses: Set<String>, val sampledAt: Long)
    private val targetLock = Any()
    private var cachedTargets: Targets? = null

    private data class LanPath(val iface: String?, val addresses: Set<String>, val routes: Set<String>)
    private val networkLock = Any()
    private val lanNetworks = mutableSetOf<Network>()
    private val networkPaths = mutableMapOf<Network, LanPath>()
    private val internetNetworks = mutableSetOf<Network>()
    private val networksWithDefaultRoute = mutableSetOf<Network>()
    private val defaultRoutes = mutableSetOf<Network>()
    private var announcedPaths = emptySet<LanPath>()
    private var lastNetworkChange = -1000L
    private val networkHandler by lazy { android.os.Handler(android.os.Looper.getMainLooper()) }
    private val announceNetwork = Runnable { synchronized(networkLock) { announceLanChange() } }

    private val networkWatch = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            val lan = !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    (Build.VERSION.SDK_INT >= 31 && caps.hasTransport(NetworkCapabilities.TRANSPORT_USB)))
            synchronized(networkLock) {
                if (!running) return
                val changed = if (lan) lanNetworks.add(network) else lanNetworks.remove(network)
                if (changed) announceLanChange()
                if (caps.isUnderlyingInternet()) internetNetworks.add(network)
                else internetNetworks.remove(network)
                updateDefaultRoute(network)
            }
        }

        override fun onLost(network: Network) {
            synchronized(networkLock) {
                invalidateTargets()
                internetNetworks.remove(network)
                networksWithDefaultRoute.remove(network)
                defaultRoutes.remove(network)
                networkPaths.remove(network)
                if (lanNetworks.remove(network)) announceLanChange()
            }
        }

        override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
            synchronized(networkLock) {
                if (!running) return
                invalidateTargets()
                if (properties.routes.any { it.isDefaultRoute }) networksWithDefaultRoute.add(network)
                else networksWithDefaultRoute.remove(network)
                updateDefaultRoute(network)
                networkPaths[network] = LanPath(properties.interfaceName,
                    properties.linkAddresses.map { it.toString() }.toSet(),
                    properties.routes.map { it.toString() }.toSet())
                if (network in lanNetworks) announceLanChange()
            }
        }
    }

    private fun updateDefaultRoute(network: Network) {
        val hadRoute = defaultRoutes.isNotEmpty()
        if (network in internetNetworks && network in networksWithDefaultRoute) defaultRoutes.add(network)
        else defaultRoutes.remove(network)
        if (!hadRoute && defaultRoutes.isNotEmpty() && network !in lanNetworks) onRouteAvailable?.invoke()
    }

    private fun invalidateTargets() {
        synchronized(targetLock) { cachedTargets = null }
    }

    private fun announceLanChange() {
        if (!running) return
        val paths = lanNetworks.mapNotNullTo(mutableSetOf()) { networkPaths[it] }
        networkHandler.removeCallbacks(announceNetwork)
        if (paths == announcedPaths) return
        val now = android.os.SystemClock.elapsedRealtime()
        val remaining = lastNetworkChange + 1000L - now
        if (remaining > 0) {
            networkHandler.postDelayed(announceNetwork, remaining)
            return
        }
        announcedPaths = paths
        lastNetworkChange = now
        signalBeacon()
        onNetworkChange?.invoke()
    }

    fun sessionChanged(up: Boolean) {
        if (up == connected) return
        connected = up
        signalBeacon()
    }

    private fun signalBeacon() = synchronized(beaconSignal) {
        beaconRevision++
        beaconSignal.notifyAll()
    }

    // Each packet is handled on the worker, never on the thread reading the socket: a handler that
    // blocked (an invite's connect, a lock held elsewhere) stopped the reading, and every beacon,
    // probe and invite after it was dropped by the kernel. The phone looked gone to the computers,
    // and clicking it there did nothing, until the app started again.
    private class Worker {
        @Volatile var busySince = 0L
        @Volatile var thread: Thread? = null
        val exec: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "td-discovery-work").apply { isDaemon = true; thread = this } }
    }
    @Volatile private var worker = Worker()

    private fun dispatch(block: () -> Unit) {
        val w = worker
        val since = w.busySince
        if (since != 0L && System.currentTimeMillis() - since > STUCK_MS) {
            val where = w.thread?.stackTrace?.joinToString("\n  at ") ?: "?"
            Log.w("TwinDesk", "discovery: a packet's handling is stuck (${System.currentTimeMillis() - since} ms), going on without it:\n  at $where")
            w.exec.shutdownNow()
            worker = Worker()
        }
        val now = worker
        now.exec.execute {
            now.busySince = System.currentTimeMillis()
            try { block() } catch (e: Exception) { Log.w("TwinDesk", "discovery: ${e.message}") } finally { now.busySince = 0L }
        }
    }

    @Synchronized fun start() {
        if (running) return
        running = true
        // Some phones drop broadcast packets for apps without this (held only while the screen is on).
        lock = (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createMulticastLock("twindesk").apply { setReferenceCounted(false) }
        screen(ctx.getSystemService(PowerManager::class.java)?.isInteractive != false)
        screenWatch = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                screen(i.action == Intent.ACTION_SCREEN_ON)
                // Back in every computer's list at once, and theirs in ours (off the main thread).
                signalBeacon()
                if (screenOn) thread(name = "td-wake", isDaemon = true) { probe() }
            }
        }.also { ctx.registerReceiver(it, IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF) }) }
        runCatching {
            val request = NetworkRequest.Builder()
            if (Build.VERSION.SDK_INT >= 30) request.clearCapabilities()
            else request.removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            connectivity?.registerNetworkCallback(request.build(), networkWatch)
        }
        thread(name = "td-discovery", isDaemon = true) { receiveLoop() }
        thread(name = "td-beacon", isDaemon = true) { runBeaconLoop() }
    }

    internal fun runBeaconLoop(wait: (Long) -> Unit = { beaconSignal.wait(it) }) {
        while (running) {
            val revision = synchronized(beaconSignal) { beaconRevision }
            onBeaconCycle?.invoke()
            beacon()
            prune()
            synchronized(beaconSignal) {
                if (running && revision == beaconRevision) wait(beaconDelay(screenOn, connected, peerOn))
            }
        }
    }

    @Synchronized fun stop() {
        running = false
        signalBeacon()
        runCatching { connectivity?.unregisterNetworkCallback(networkWatch) }
        synchronized(networkLock) {
            networkHandler.removeCallbacks(announceNetwork)
            lanNetworks.clear()
            networkPaths.clear()
            internetNetworks.clear()
            networksWithDefaultRoute.clear()
            defaultRoutes.clear()
            announcedPaths = emptySet()
            lastNetworkChange = -1000L
        }
        screenWatch?.let { runCatching { ctx.unregisterReceiver(it) } }
        screenWatch = null
        sock?.close()
        sock = null
        screen(false)
        lock = null
    }

    @Synchronized private fun screen(on: Boolean) {
        screenOn = on
        runCatching {
            lock?.let {
                val want = discoveryMulticastNeeded(running, on)
                if (want && !it.isHeld) it.acquire()
                if (!want && it.isHeld) it.release()
            }
        }
    }

    fun list(): List<Found> = found.values.sortedWith(compareByDescending<Found> { it.invited }.thenBy { it.name })

    private fun beaconMsg(): JSONObject = self().put("t", Proto.T.BEACON).put("v", Proto.VERSION).put("os", Proto.OS)
        .put("role", "guest").put("port", Proto.PORT).put("fp", "")
        .apply { if (peerOn) { put("ap", 1); if (peerPort > 0) put("phost", peerPort) } } // a phone for other phones (computers ignore both)

    // A packet to one address (Peer.kt's peer.ask to another phone).
    fun sendTo(m: JSONObject, address: String) { send(m, address) }

    fun probe(address: String? = null) {
        if (address == null) invalidateTargets()
        val m = JSONObject().put("t", Proto.T.PROBE).put("v", Proto.VERSION).put("id", self().getString("id"))
        if (address != null) send(m, address) else targets().forEach { send(m, it) }
    }

    fun beacon() {
        val m = beaconMsg()
        var sent = 0
        var refused = 0
        for (t in targets()) when (send(m, t)) { Sent.OK -> sent++; Sent.REFUSED -> refused++; else -> {} }
        if (sock != null && (sent > 0 || refused > 0)) blocked(refused > 0 && sent == 0)
    }

    private fun blocked(on: Boolean) {
        if (lanBlocked == on) return
        lanBlocked = on
        Log.w("TwinDesk", if (on) "discovery: Android refuses packets to the network (EPERM): local network access is blocked for TwinDesk (Nearby devices permission)" else "discovery: the network is reachable again")
        onChange()
    }

    fun clearInvite(id: String) {
        found[id]?.let { if (it.invited) { found[id] = it.copy(invited = false); onChange() } }
    }

    private fun targets(): Set<String> = synchronized(targetLock) {
        val now = SystemClock.elapsedRealtime()
        // Hotspot interfaces may appear without a ConnectivityManager callback.
        val ttl = if (connected) TARGETS_TTL_MS else 5_000L
        cachedTargets?.let { if (now - it.sampledAt < ttl) return@synchronized it.addresses }
        val out = mutableSetOf("255.255.255.255")
        runCatching {
            for (ni in NetworkInterface.getNetworkInterfaces()) {
                if (!ni.isUp || ni.isLoopback) continue
                for (ia in ni.interfaceAddresses) {
                    val b = ia.broadcast
                    if (ia.address is Inet4Address && b != null) out.add(b.hostAddress!!)
                }
            }
        }
        // A computer on this phone's hotspot gets the hotspot's broadcast above. (Not /proc/net/arp:
        // Android 10 and later, all this app runs on, don't let apps read it.)
        cachedTargets = Targets(out, now)
        out
    }

    private enum class Sent { OK, REFUSED, FAILED, NO_SOCKET }

    private fun send(m: JSONObject, address: String, port: Int = Proto.DISCOVERY_PORT): Sent {
        val s = sock ?: return Sent.NO_SOCKET
        return try {
            val b = m.toString().toByteArray()
            s.send(DatagramPacket(b, b.size, InetAddress.getByName(address), port))
            Sent.OK
        } catch (e: Exception) {
            if (refusedByAndroid(e)) Sent.REFUSED else Sent.FAILED
        }
    }

    // EPERM on a send: Android's own block (local network protection, restricted network access),
    // not the network's. Other errors (no route, no broadcast on this interface) don't count.
    private fun refusedByAndroid(e: Throwable): Boolean {
        var c: Throwable? = e
        while (c != null) {
            if (c is android.system.ErrnoException && c.errno == android.system.OsConstants.EPERM) return true
            if (c.message?.contains("EPERM") == true) return true
            c = c.cause
        }
        return false
    }

    private fun receiveLoop() {
        while (running) {
            try {
                val s = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    bind(InetSocketAddress(Proto.DISCOVERY_PORT))
                }
                sock = s
                error = ""
                onChange()
                beacon()
                probe()
                val buf = ByteArray(4096)
                while (running) {
                    val p = DatagramPacket(buf, buf.size)
                    s.receive(p)
                    val text = String(p.data, 0, p.length)
                    val from = p.address.hostAddress ?: continue
                    val port = p.port
                    if (lanBlocked && !p.address.isLoopbackAddress) blocked(false)
                    dispatch { handle(text, from, port) }
                }
            } catch (e: Exception) {
                if (!running) return
                error = "Can’t listen (${e.message})"
                Log.w("TwinDesk", "discovery: ${e.message}")
                runCatching { sock?.close() } // its port is free for the next one
                onChange()
                Thread.sleep(5000)
            }
        }
    }

    private fun handle(text: String, address: String, port: Int) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        val me = self().getString("id")
        if (m.optInt("v") != Proto.VERSION || m.optString("id").isEmpty() || m.optString("id") == me) return
        val t = m.optString("t")
        if (t == Proto.T.PROBE) { send(beaconMsg(), address, port); return }
        if (t.startsWith("peer.")) { // another phone (Peer.kt)
            if (!peerOn) return
            val f = phones[m.optString("id")]?.copy(address = address) ?: Found(m.optString("id"), m.optString("name").take(100).ifEmpty { "Phone" }, Proto.OS, address, 0, "", System.currentTimeMillis(), false)
            onPeerAsk?.invoke(f, m)
            return
        }
        if (t != Proto.T.BEACON && t != Proto.T.INVITE) return
        val os = m.optString("os", "mac")
        if (os == Proto.OS || os == "ios") { // other phones, Android or iPhone: only for Connect with Android (Peer.kt)
            if (t != Proto.T.BEACON || m.optInt("ap") != 1 || !peerOn) return
            val id = m.getString("id")
            val old = phones[id]
            val port = m.optInt("phost", 0).takeIf { it in 1..65535 } ?: 0
            val d = Found(id, m.optString("name").take(100).ifEmpty { "Phone" }, os, address, port, "", System.currentTimeMillis(), false, tv = m.optInt("tv") == 1)
            phones[id] = d
            if (old == null || old.name != d.name || old.address != d.address || old.port != d.port) onChange()
            return
        }
        if (t == Proto.T.BEACON && m.optString("role", "host") != "host") return
        val id = m.getString("id")
        val old = found[id]
        val d = Found(
            id = id,
            name = m.optString("name").take(100).ifEmpty { when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" } },
            os = os,
            address = address,
            port = m.optInt("port", Proto.PORT).takeIf { it in 1..65535 } ?: Proto.PORT,
            fp = Proto.normFingerprint(m.optString("fp")),
            lastSeen = System.currentTimeMillis(),
            invited = (old?.invited ?: false) || t == Proto.T.INVITE,
            rc = m.optInt("rc") == 1, // missing or any other value: this host cannot be reclaimed
        )
        found[id] = d
        runCatching { onHost?.invoke(d, old == null || old.address != d.address || old.port != d.port || old.fp != d.fp || old.rc != d.rc) }
        if (t == Proto.T.INVITE) onInvite(d)
        if (old == null || old.name != d.name || old.address != d.address || old.invited != d.invited || old.rc != d.rc) onChange()
    }

    private fun prune() {
        val now = System.currentTimeMillis()
        var changed = false
        for ((id, d) in found) if (now - d.lastSeen > Proto.DEVICE_STALE_MS) { found.remove(id); changed = true }
        for ((id, d) in phones) if (now - d.lastSeen > Proto.DEVICE_STALE_MS) { phones.remove(id); changed = true }
        if (changed) onChange()
    }
}

internal fun NetworkCapabilities.isUnderlyingInternet(): Boolean =
    hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
        !hasTransport(NetworkCapabilities.TRANSPORT_VPN)
