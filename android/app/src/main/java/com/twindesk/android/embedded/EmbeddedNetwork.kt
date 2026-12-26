// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android.embedded

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.system.Os
import android.util.Log
import com.twindesk.android.Store
import org.json.JSONObject
import java.io.File
import java.net.URI
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

internal class EmbeddedNetwork(context: Context, private val store: Store, private val changed: () -> Unit) {
    data class Status(val state: String, val peers: Set<String> = emptySet(), val logoutPending: Boolean = false,
                      val selfPresent: Boolean = false)
    private val ctx = context.applicationContext
    private val dir = File(ctx.noBackupFilesDir, "twindesk-network")
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadScheduledExecutor { work ->
        Thread(work, "td-embedded").apply { isDaemon = true }
    }
    private val interfaces = NativeInterfaces(ctx)
    @Volatile var status = Status("stopped")
        private set
    // A partial status can omit self and peers. It cannot authorize a dial, but a pinned local session still knows its Mac.
    @Volatile var runningEpoch: Any? = null
        private set
    @Volatile private var desired = false
    val enabled get() = desired
    @Volatile private var generation = 0L
    // Accessed on the lifecycle worker.
    private var started = false
    private var loginRequested = false
    @Volatile private var loginAttempt = 0L
    private var ticker: ScheduledFuture<*>? = null
    private var restoreAttempted = false
    private var routeWatch: ConnectivityManager.NetworkCallback? = null

    // Discovery reports LAN changes, but not loss of a cellular or VPN default route.
    private fun watchRoute() {
        if (routeWatch != null) return
        val manager = ctx.getSystemService(ConnectivityManager::class.java) ?: return
        val watch = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = wakePoll()
            override fun onLost(network: Network) = wakePoll()
        }
        // Android can reject registration. Keep the scheduled status checks in that case.
        runCatching { manager.registerDefaultNetworkCallback(watch) }.onSuccess { routeWatch = watch }
    }

    private fun stopInterfaces() {
        routeWatch?.let { runCatching { ctx.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } }
        routeWatch = null
        interfaces.stop()
    }

    @Synchronized
    fun restore() {
        if (restoreAttempted || Store.cableOnly(ctx)) return
        restoreAttempted = true
        if (store.flag(ENABLED, false) && !desired) start(false)
    }

    @Synchronized
    fun start(signIn: Boolean) {
        if (Store.cableOnly(ctx)) return
        val restart = desired && status.state == "error"
        if (!desired || restart) {
            if (!store.setEmbeddedEnabled(true)) {
                update(Status("error"))
                return
            }
            desired = true
            generation++
            update(Status("starting"))
        }
        val current = generation
        worker.execute {
            if (!current(current)) return@execute
            if (!started) {
                val ready = runCatching {
                    check(dir.isDirectory || dir.mkdir())
                    Os.chmod(dir.path, 448) // 0700
                    NativeNode.load()
                    check(interfaces.start())
                }.isSuccess
                if (!ready || call("start", "dir" to dir.path, "role" to "android", "displayName" to store.deviceName) == null) {
                    stopInterfaces()
                    publish(current, Status("error"))
                    return@execute
                }
                started = true
            } else if (restart) {
                // Retry after an engine error with a fresh instance and the same app account.
                call("stop")
                started = call("start", "dir" to dir.path, "role" to "android", "displayName" to store.deviceName) != null
                if (!started) {
                    stopInterfaces()
                    publish(current, Status("error"))
                    return@execute
                }
            }
            watchRoute()
            if (signIn && current(current)) {
                loginAttempt++
                loginRequested = call("login") != null
            }
            if (current(current)) schedulePoll(current, 0)
        }
    }

    // Replace the deadline on the same serial worker that owns start, stop and status.
    // A wake during a native call runs immediately after it, never concurrently.
    fun wakePoll() {
        if (!desired) return
        val ticket = generation
        worker.execute {
            if (current(ticket) && started) schedulePoll(ticket, 0)
        }
    }

    private fun schedulePoll(ticket: Long, delaySeconds: Long) {
        ticker?.cancel(false)
        ticker = worker.schedule({
            ticker = null
            if (!current(ticket) || !started) return@schedule
            poll(ticket)
            if (current(ticket)) {
                val delay = when {
                    status.state != "running" || !status.selfPresent -> 2L
                    ctx.getSystemService(PowerManager::class.java)?.isInteractive == false -> 60L
                    else -> 15L
                }
                schedulePoll(ticket, delay)
            }
        }, delaySeconds, TimeUnit.SECONDS)
    }

    @Synchronized
    fun stop(signOut: Boolean, goodbye: CompletableFuture<Unit>? = null) {
        restoreAttempted = true
        desired = false
        val current = ++generation
        val remembered = !signOut || store.setEmbeddedEnabled(false)
        update(Status("stopping"))
        worker.execute {
            ticker?.cancel(false)
            ticker = null
            loginRequested = false
            loginAttempt++
            // UI / route admission stopped above. Give the detached WebSocket a bounded chance
            // to drain its BYE before stopping the native node that carries it.
            runCatching { goodbye?.get(1, TimeUnit.SECONDS) }
            val reply = if (signOut) call("logout", "dir" to dir.path, "role" to "android") else call("stop")
            stopInterfaces()
            started = false
            synchronized(this) {
                if (current == generation) update(
                    if (reply == null || !remembered) Status("error")
                    else Status("stopped", logoutPending = signOut && !reply.optBoolean("remoteRevoked", true))
                )
            }
        }
    }

    fun online(node: String) = desired && status.state == "running" && node in status.peers

    fun onlineCandidates(bound: String?): List<String> {
        val current = status
        if (!desired || current.state != "running") return emptyList()
        if (bound != null) return if (bound in current.peers) listOf(bound) else emptyList()
        return current.peers.toList()
    }

    fun dial(node: String): EmbeddedBridge? {
        val current = generation
        fun failed(): EmbeddedBridge? {
            if (current(current)) wakePoll()
            return null
        }
        if (!online(node)) return failed()
        val reply = call("dial", "peer" to node) ?: return failed()
        val handle = reply.optString("handle")
        val port = reply.optInt("port")
        val token = reply.optString("token")
        if (!current(current) || port !in 1..65535 || handle.isEmpty() || !proofFormat.matches(token)) {
            if (handle.isNotEmpty()) call("close", "handle" to handle)
            return failed()
        }
        val proof = ByteArray(32) { token.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
        return EmbeddedBridge(port, handle, proof)
    }

    fun release(bridge: EmbeddedBridge) {
        bridge.retire()
        worker.execute { call("close", "handle" to bridge.handle) }
    }

    fun releaseNow(bridge: EmbeddedBridge) {
        bridge.retire()
        call("close", "handle" to bridge.handle)
    }

    private fun poll(current: Long) {
        val reply = call("status") ?: return publish(current, Status("error"))
        val list = reply.optJSONArray("peers")
        val peers = buildSet {
            for (i in 0 until (list?.length() ?: 0)) {
                val peer = list?.optJSONObject(i) ?: continue
                val id = peer.opt("id") as? String ?: continue
                if (peer.optBoolean("online") && stableNode.matches(id)) add(id)
            }
        }
        val state = reply.optString("state", "error")
        val selfPresent = (reply.opt("selfID") as? String)?.matches(stableNode) == true
        publish(current, Status(state, peers, selfPresent = selfPresent))
        if (!loginRequested || !current(current)) return
        val url = reply.optString("authURL").takeIf(::officialLogin)
        if (url != null) {
            loginRequested = false
            val attempt = loginAttempt
            main.post {
                if (current(current) && loginAttempt == attempt && status.state != "running") {
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }
            }
        } else if (state == "running" || state == "error") loginRequested = false
    }

    private fun current(ticket: Long) = desired && generation == ticket

    @Synchronized
    private fun publish(ticket: Long, next: Status) {
        if (current(ticket)) update(next)
    }

    private fun update(next: Status) {
        if (status == next) return
        runningEpoch = if (desired && next.state == "running") runningEpoch ?: Any() else null
        status = next
        reportRoutes()
        main.post(changed)
    }

    // Keep separate transitions so a repeated poll or retry never logs a peer or a native error.
    private var remainingLines = 64
    private var lastRoutes = ""
    private var lastBinding = ""
    private var lastDial: Boolean? = null

    private fun logTransition(line: String) {
        if (remainingLines <= 0) return
        remainingLines--
        Log.i("TwinDeskNetwork", line)
    }

    @Synchronized
    fun reportRoutes() {
        val snapshot = status
        val state = when (snapshot.state) {
            "starting", "running", "needsLogin", "needsApproval", "stopping", "stopped", "error" -> snapshot.state
            else -> "unknown"
        }
        val macs = store.hosts().filter { it.os == "mac" }
        val bound = macs.mapNotNull { it.embeddedNode }
        val matches = bound.count { it in snapshot.peers }
        val line = "state=$state selfPresent=${snapshot.selfPresent} online=${snapshot.peers.size} " +
            "saved=${macs.size} bound=${bound.size} matched=$matches missing=${bound.size - matches}"
        if (line != lastRoutes) {
            lastRoutes = line
            logTransition(line)
        }
    }

    @Synchronized
    fun reportBinding(bound: Boolean, equal: Boolean) {
        val line = "localRoute bound=$bound equal=$equal"
        if (line != lastBinding) {
            lastBinding = line
            logTransition(line)
        }
    }

    @Synchronized
    fun reportDial(connected: Boolean) {
        if (connected != lastDial) {
            lastDial = connected
            logTransition("embeddedDial connected=$connected")
        }
    }

    private fun call(op: String, vararg fields: Pair<String, String>): JSONObject? = runCatching {
        NativeNode.load()
        val request = JSONObject().put("op", op)
        fields.forEach { (key, value) -> request.put(key, value) }
        JSONObject(NativeNode.call(request.toString())).takeIf { it.optBoolean("ok") }
    }.getOrNull()

    private fun officialLogin(raw: String): Boolean {
        val url = runCatching { URI(raw) }.getOrNull() ?: return false
        return url.scheme == "https" && url.host in loginHosts && url.port == -1 &&
            url.rawUserInfo == null && url.rawQuery == null && url.rawFragment == null &&
            loginPath.matches(url.rawPath.orEmpty())
    }

    companion object {
        const val ENABLED = "embeddedNetworkEnabled"
        private val proofFormat = Regex("[0-9a-f]{64}")
        private val loginPath = Regex("/a/[A-Za-z0-9_-]{1,256}")
        private val loginHosts = setOf("login.tailscale.com", "controlplane.tailscale.com")
    }
}
