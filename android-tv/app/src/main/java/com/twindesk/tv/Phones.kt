// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone on this TV: the phone app's Connect with Android, with this TV as the host (the phone's
// PeerServer, its pairing by code and its hello, as Peer.kt hosts another phone). The phone lists the
// TV from its beacon (ap, phost, tv) and connects; peer.info says caps tv and trackpad, so the phone
// shows only its trackpad (its Remote page) and Disconnect.
//
// The trackpad (both ways tv.*):
//   phone -> TV: tv.move {dx, dy} (dp on the phone), tv.click {long?}, tv.scroll {dx, dy} (dp),
//                tv.key {k: back | home | recents | up | down | left | right | ok}
//   TV -> phone: tv.state {input}: whether the cursor can work (TwinDesk TV on in Accessibility)
// InputService draws the pointer and taps where it is. Runs while discovery does (Tv.kt): the app is
// open, or a computer or a phone is connected.
package com.twindesk.tv

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.twindesk.android.PeerServer
import com.twindesk.android.Proto
import com.twindesk.android.ShareKey
import com.twindesk.android.hex
import com.twindesk.android.jsonArray
import com.twindesk.android.msg
import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket

class Phones(private val tv: Tv) : PeerServer.Handler {
    private val main = Handler(Looper.getMainLooper())
    private val prefs = tv.ctx.getSharedPreferences("phones", 0)
    private val lock = Any()
    private val pairFails = HashMap<String, MutableList<Long>>()
    val server = PeerServer(this)

    class PairReq(val ws: PeerServer.Ws, val id: String, val name: String, val commit: String, val nm: String) {
        @Volatile var nw = ""
        @Volatile var code = ""
        @Volatile var confirmed = false // the phone said the codes match
        @Volatile var allowed = false // and so did this TV
        val at = System.currentTimeMillis()
    }
    @Volatile var pairing: PairReq? = null
        private set(value) {
            field = value
            if (ws == null) scheduleTickLocked()
        }
    @Volatile private var ws: PeerServer.Ws? = null
        set(value) {
            field = value
            if (pairing == null) scheduleTickLocked()
        }
    @Volatile var name = ""; private set
    @Volatile var id = ""; private set
    val connected get() = ws != null
    val port get() = if (server.running) server.port else 0

    private val myFp: String by lazy { runCatching { Proto.sha256(android.util.Base64.decode(ShareKey.cert(), android.util.Base64.NO_WRAP)).hex() }.getOrDefault("") }

    // ---- hosting ----

    fun start() {
        if (server.running) return
        if (!server.start()) Log.w("TwinDeskTV", "phones: can't host")
    }

    // Only when nothing needs it: no phone, no pairing.
    fun stop() {
        synchronized(lock) { if (ws != null || pairing != null) return }
        server.stop()
    }

    // Both setters run under lock. Keep the existing deadline when the other activity is live.
    private fun scheduleTickLocked() {
        main.removeCallbacks(tick)
        if (ws != null || pairing != null) main.postDelayed(tick, 1000)
    }

    private val tick: Runnable = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            val active = synchronized(lock) { ws?.let { it to name } }
            active?.let { (w, n) ->
                if (now - w.lastRx > Proto.TIMEOUT_MS) {
                    Log.i("TwinDeskTV", "phones: $n stopped answering")
                    w.close()
                } else {
                    w.send(msg(Proto.T.PING, "ts" to now).toString())
                }
            }
            val timedOut = synchronized(lock) {
                pairing?.takeIf { now - it.at > 60_000 }?.also {
                    pairing = null
                    pairFailedLocked(it.ws)
                }
            }
            if (timedOut != null) {
                fail(timedOut.ws, Proto.E.PAIR_TIMEOUT, "Pairing timed out")
                notifyChanged()
            }
            synchronized(lock) { scheduleTickLocked() }
        }
    }

    // ---- paired phones ----

    private fun guestData() = runCatching { prefs.getString("guests", "{}") }.getOrNull() ?: "{}"
    private fun guests(raw: String = guestData()) = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
    private fun saveGuests(g: JSONObject) {
        pairedNames = null
        prefs.edit().putString("guests", g.toString()).apply()
    }

    // Only the read-only display list is reused. Pairing and authentication always parse fresh records.
    private class PairedNames(val raw: String, val names: List<Pair<String, String>>)
    private var pairedNames: PairedNames? = null
    fun paired(): List<Pair<String, String>> = synchronized(lock) {
        val raw = guestData()
        pairedNames?.takeIf { it.raw == raw }?.let { return it.names }
        val g = guests(raw)
        val names = buildList {
            for (id in g.keys()) add(id to (g.optJSONObject(id)?.optString("name") ?: "Phone"))
        }
        pairedNames = PairedNames(raw, names)
        names
    }

    fun forget(phoneId: String) {
        val drop = synchronized(lock) {
            val g = guests()
            g.remove(phoneId)
            saveGuests(g)
            if (id == phoneId && ws != null) {
                val old = ws
                ws = null
                id = ""
                name = ""
                old
            } else null
        }
        if (drop != null) {
            drop.send(msg("peer.forget").toString())
            drop.send(msg(Proto.T.BYE).toString())
            drop.close()
            main.post {
                if (!connected) InputService.running?.trackpadEnd()
                tv.phoneChanged()
            }
        } else {
            notifyChanged()
        }
    }

    fun disconnect() {
        val target = synchronized(lock) { ws }
        target?.let {
            it.send(msg(Proto.T.BYE).toString())
            it.close()
        }
    }

    fun send(m: JSONObject): Boolean = ws?.send(m.toString()) ?: false

    private fun notifyChanged() {
        main.post { tv.changed() }
    }

    // ---- PeerServer.Handler ----

    override fun onOpen(ws: PeerServer.Ws) {}

    override fun onText(ws: PeerServer.Ws, text: String) {
        ws.lastRx = System.currentTimeMillis()
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return ws.close()
        val t = m.optString("t")
        val activeId = synchronized(lock) { if (ws === this.ws) id else null }
        if (activeId != null) {
            when (t) {
                Proto.T.PING -> ws.send(msg(Proto.T.PONG, "ts" to m.opt("ts")).toString())
                Proto.T.PONG -> Unit
                Proto.T.BYE -> ws.close()
                "peer.forget" -> peerForget(ws, activeId)
                "tv.move", "tv.click", "tv.scroll", "tv.key" -> main.post { input(t, m) }
            }
            return
        }
        when (t) {
            Proto.T.PAIR_START -> pairStart(ws, m)
            Proto.T.PAIR_REVEAL -> pairReveal(ws, m)
            Proto.T.PAIR_CONFIRM -> {
                val ready = synchronized(lock) {
                    val p = pairing?.takeIf { it.ws === ws && it.code.isNotEmpty() } ?: return@synchronized null
                    p.confirmed = true
                    p
                }
                if (ready != null) finishPair(ready)
            }
            Proto.T.PAIR_CANCEL -> {
                val cancelled = synchronized(lock) {
                    if (pairing?.ws === ws) {
                        pairing = null
                        pairFailedLocked(ws)
                        true
                    } else false
                }
                if (cancelled) notifyChanged()
                ws.close()
            }
            Proto.T.HELLO -> hello(ws, m)
            else -> fail(ws, "bad_message", "\"$t\" before welcome")
        }
    }

    internal fun peerForget(targetWs: PeerServer.Ws, targetId: String) {
        val disconnectWs = synchronized(lock) {
            if (targetId.isNotEmpty()) {
                val g = guests()
                g.remove(targetId)
                saveGuests(g)
            }
            if (this.ws === targetWs) {
                this.ws = null
                id = ""
                name = ""
                targetWs
            } else null
        }
        if (disconnectWs != null) {
            disconnectWs.send(msg(Proto.T.BYE).toString())
            disconnectWs.close()
            main.post {
                if (!connected) InputService.running?.trackpadEnd()
                tv.phoneChanged()
            }
        } else {
            notifyChanged()
        }
    }

    override fun onClose(ws: PeerServer.Ws) {
        var pairChanged = false
        var leftName: String? = null
        synchronized(lock) {
            if (pairing?.ws === ws) {
                pairing = null
                pairFailedLocked(ws)
                pairChanged = true
            }
            if (ws === this.ws) {
                leftName = name
                this.ws = null
                id = ""
                name = ""
            }
        }
        if (pairChanged) notifyChanged()
        if (leftName != null) {
            Log.i("TwinDeskTV", "phones: $leftName left")
            main.post {
                if (!connected) InputService.running?.trackpadEnd()
                tv.phoneChanged()
            }
        }
    }

    // Nothing over HTTPS yet (the phone's files and screen come later).
    override fun onRequest(method: String, path: String, headers: Map<String, String>, body: InputStream, out: OutputStream, sock: Socket) {
        PeerServer.respond(out, 404)
    }

    private fun fail(ws: PeerServer.Ws, code: String, why: String) {
        ws.send(msg(Proto.T.ERROR, "code" to code, "message" to why).toString())
        ws.close()
    }

    // ---- pairing, as the phone hosts another (Peer.kt) ----

    // Failed pairings per address, as shared/pairfail.js and Peer.kt: after 5 in 10 minutes that
    // address can't start another for a while, so a phone on the network can't keep waking the TV.
    private fun pairFailedLocked(ws: PeerServer.Ws) {
        val a = ws.address
        if (a.isEmpty() || a == "127.0.0.1") return
        val now = System.currentTimeMillis()
        pairFails.getOrPut(a) { mutableListOf() }.apply { removeAll { now - it >= 600_000 }; add(now) }
    }

    private fun pairLockedLocked(ws: PeerServer.Ws): Boolean {
        val a = ws.address
        if (a.isEmpty() || a == "127.0.0.1") return false
        val l = pairFails[a] ?: return false
        val now = System.currentTimeMillis()
        l.removeAll { now - it >= 600_000 }
        if (l.isEmpty()) pairFails.remove(a)
        return l.size >= 5
    }

    private fun pairStart(ws: PeerServer.Ws, m: JSONObject) {
        var errCode: String? = null
        var errWhy = ""
        var changed = false
        var nm: String? = null
        synchronized(lock) {
            if (pairLockedLocked(ws)) {
                errCode = Proto.E.PAIR_REFUSED
                errWhy = "Too many failed pairing attempts; wait a few minutes and try again"
                return@synchronized
            }
            val p = pairing
            if (p != null && p.ws !== ws) {
                errCode = Proto.E.BUSY
                errWhy = "Another pairing is in progress"
                return@synchronized
            }
            // One code a connection, as Peer.kt / mac/pairing.js: a second start would draw a new one to try.
            if (p != null) {
                pairing = null
                pairFailedLocked(ws)
                errCode = "bad_message"
                errWhy = "Pairing already started"
                changed = true
                return@synchronized
            }
            if (m.optInt("v") != Proto.VERSION) {
                errCode = Proto.E.VERSION_MISMATCH
                errWhy = "Different TwinDesk version"
                return@synchronized
            }
            val pid = m.optString("id")
            val commit = m.optString("commit")
            if (pid.isEmpty() || !Regex("^[0-9a-f]{64}$").matches(commit)) {
                pairFailedLocked(ws)
                errCode = "bad_message"
                errWhy = "pair.start needs id and commit"
                return@synchronized
            }
            val nonce = Proto.randomHex(16)
            pairing = PairReq(ws, pid.take(64), m.optString("name").take(64).ifEmpty { "Phone" }, commit, nonce)
            nm = nonce
        }
        errCode?.let {
            fail(ws, it, errWhy)
            if (changed) notifyChanged()
            return
        }
        nm?.let {
            ws.send(msg(Proto.T.PAIR_NONCE, "nonce" to it, "os" to Proto.OS).toString())
            notifyChanged()
        }
    }

    private fun pairReveal(ws: PeerServer.Ws, m: JSONObject) {
        if (pairing?.ws !== ws) return
        val nonce = m.optString("nonce")
        val fp = myFp
        var errCode: String? = null
        var errWhy = ""
        var revealed = false
        synchronized(lock) {
            val p = pairing?.takeIf { it.ws === ws } ?: return
            if (pairLockedLocked(ws)) {
                pairing = null
                errCode = Proto.E.PAIR_REFUSED
                errWhy = "Too many failed pairing attempts; wait a few minutes and try again"
                return@synchronized
            }
            if (p.nw.isNotEmpty() || !Regex("^[0-9a-f]{32}$").matches(nonce) || Proto.commitOf(nonce) != p.commit) {
                pairing = null
                pairFailedLocked(ws)
                errCode = Proto.E.PAIR_REFUSED
                errWhy = "Nonce does not match"
                return@synchronized
            }
            p.nw = nonce
            p.code = Proto.sasCode(fp, p.nw, p.nm)
            revealed = true
        }
        errCode?.let {
            fail(ws, it, errWhy)
            notifyChanged()
            return
        }
        if (revealed) {
            main.post {
                tv.changed()
                tv.bringUp()
            }
        }
    }

    // The codes match (this TV's button), or Cancel.
    fun respondPair(allow: Boolean) {
        var refused: PeerServer.Ws? = null
        val ready = synchronized(lock) {
            val p = pairing ?: return@synchronized null
            if (!allow) {
                pairing = null
                pairFailedLocked(p.ws)
                refused = p.ws
                return@synchronized null
            }
            if (p.code.isEmpty()) return@synchronized null
            p.allowed = true
            p
        }
        refused?.let {
            fail(it, Proto.E.PAIR_REFUSED, "Refused")
            notifyChanged()
            return
        }
        if (ready != null) finishPair(ready)
    }

    private fun finishPair(p: PairReq) {
        val token = synchronized(lock) {
            if (pairing !== p || !p.confirmed || !p.allowed) return@synchronized null
            val t = Proto.randomHex(32)
            val g = guests()
            g.put(p.id, JSONObject().put("name", p.name).put("tokenHash", Proto.sha256(t.toByteArray()).hex()).put("at", System.currentTimeMillis()))
            saveGuests(g)
            pairing = null
            pairFails.remove(p.ws.address)
            t
        }
        if (token == null) {
            notifyChanged()
            return
        }
        p.ws.send(msg(Proto.T.PAIR_OK, "token" to token, "macId" to tv.store.deviceId, "macName" to tv.store.deviceName, "os" to Proto.OS).toString())
        Log.i("TwinDeskTV", "phones: paired with ${p.name}")
        notifyChanged()
    }

    private fun hello(ws: PeerServer.Ws, m: JSONObject) {
        if (m.optInt("v") != Proto.VERSION) return fail(ws, Proto.E.VERSION_MISMATCH, "Different TwinDesk version")
        val pid = m.optString("id")
        val token = m.optString("token")
        if (pid.isEmpty() || token.isEmpty()) return fail(ws, Proto.E.BAD_TOKEN, "Not paired with this TV")
        val tokenHash = Proto.sha256(token.toByteArray()).hex()
        val requestedName = m.optString("name").take(64)
        var replaced: PeerServer.Ws? = null
        var acceptedName: String? = null
        synchronized(lock) {
            val g = guests()
            val e = g.optJSONObject(pid)
            val savedHash = e?.optString("tokenHash").orEmpty()
            if (e == null || savedHash.isEmpty() || !java.security.MessageDigest.isEqual(tokenHash.toByteArray(), savedHash.toByteArray())) {
                return@synchronized
            }
            val nextName = requestedName.ifEmpty { e.optString("name") }
            e.put("name", nextName)
            g.put(pid, e)
            saveGuests(g)
            val old = this.ws
            if (old != null && old !== ws) replaced = old
            this.ws = ws
            this.id = pid
            this.name = nextName
            acceptedName = nextName
        }
        val connectedName = acceptedName ?: return fail(ws, Proto.E.BAD_TOKEN, "Not paired with this TV")
        replaced?.let { old ->
            old.send(msg(Proto.T.ERROR, "code" to Proto.E.REPLACED, "message" to "Another phone connected").toString())
            old.close()
        }
        ws.send(msg(Proto.T.WELCOME, "v" to Proto.VERSION, "macId" to tv.store.deviceId, "macName" to tv.store.deviceName, "os" to Proto.OS).toString())
        ws.send(msg("peer.key", "key" to Proto.randomHex(16)).toString())
        ws.send(msg("peer.info", "model" to Build.MODEL, "os" to Proto.OS, "caps" to jsonArray(listOf("tv", "trackpad"))).toString())
        Log.i("TwinDeskTV", "phones: $connectedName connected")
        main.post { inputState(); tv.phoneChanged() }
    }

    // ---- the trackpad ----

    fun inputState() { send(msg("tv.state", "input" to (InputService.running != null))) }

    private fun input(t: String, m: JSONObject) {
        val s = InputService.running ?: return inputState()
        when (t) {
            "tv.move" -> s.nudge(m.optDouble("dx", 0.0).toFloat(), m.optDouble("dy", 0.0).toFloat())
            "tv.click" -> s.clickHere(m.optBoolean("long"))
            "tv.scroll" -> s.scrollHere(m.optDouble("dx", 0.0).toFloat(), m.optDouble("dy", 0.0).toFloat())
            "tv.key" -> s.press(m.optString("k"))
        }
    }
}
