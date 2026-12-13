// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps row in the Mac viewer's Dock: a bounded list of the Mac's real apps over the same
// Deck session, and one activation. Nothing here is drawn; Dock.kt reads rows and calls
// show(), hide() and activate(). Every request and reply is bound to this viewer's primary
// socket tenure, its decoded capture session and viewed display generation, and to the
// snapshot the rows came with. A stale result, click or decode never carries that forward.
// Only the Mac decides which app an item is: this side never sees a bundle id or a path.
package com.twindesk.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.UUID
import java.util.concurrent.Executor

// One app the Mac listed, as the strip shows it: a name, an optional icon already decoded in
// memory, and whether it runs (the front one runs too). The handle it was listed under stays in
// ViewerDockApps, mapped to this exact object, so an old object cannot name a newer row.
internal class ViewerDockApp(
    val name: String,
    val icon: Bitmap?,
    val running: Boolean,
    val front: Boolean,
)

// The screen.apps exchange's shapes and bounds (shared/protocol.js T, docs/protocol.md). Strict:
// an unexpected field, type, size or a duplicate handle drops that row; it is never an action.
internal object DockAppsWire {
    const val MAX_APPS = 12
    const val MAX_ICON_BYTES = 32 * 1024
    const val MAX_RESPONSE_BYTES = 384 * 1024
    const val MAX_ICON_SIDE = 128
    private const val ICON_PREFIX = "data:image/png;base64,"
    private val PNG = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    private val UUID_TEXT = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    fun uuid(): String = UUID.randomUUID().toString()

    fun isUuid(value: Any?): Boolean = value is String && UUID_TEXT.matches(value)

    // Exactly the four fields every request and result carries.
    fun request(request: String, session: Int, viewGen: Long): JSONObject =
        msg(Proto.T.SCREEN_APPS, "request" to request, "session" to session, "viewGen" to viewGen)

    // The tap: the four fields plus the snapshot it was listed in and that row's handle. No app
    // or bundle id, no path, no tile.
    fun activate(request: String, session: Int, viewGen: Long, snapshot: String, handle: String): JSONObject =
        msg(Proto.T.SCREEN_APP_ACTIVATE,
            "request" to request, "session" to session, "viewGen" to viewGen,
            "snapshot" to snapshot, "handle" to handle)

    // A whole number of the right type inside the range. JSONObject.optInt would also take "12".
    fun intField(m: JSONObject, key: String, min: Long, max: Long): Long? {
        if (!m.has(key)) return null
        val value = m.opt(key)
        if (value !is Number) return null
        val d = value.toDouble()
        if (!d.isFinite() || d != Math.floor(d) || d < min || d > max) return null
        return value.toLong()
    }

    internal class Row(val handle: String, val name: String, val icon: ByteArray?, val running: Boolean, val front: Boolean)

    class Listing(val snapshot: String, internal val rows: List<Row>) {
        // The strip builds its own objects; a row's bytes are never exposed.
        internal fun rowsFor(decode: (ByteArray) -> Bitmap?): List<Pair<ViewerDockApp, String>> =
            rows.map { ViewerDockApp(it.name, it.icon?.let(decode), it.running, it.front) to it.handle }
    }

    // A successful result: a snapshot and up to 12 well-formed rows. Malformed rows are dropped;
    // a bad icon becomes a null icon (the strip shows the name's initial instead).
    fun parseListing(m: JSONObject): Listing? {
        // Exactly a successful result envelope: the four echoed fields, ok, a snapshot and apps.
        if (m.keys().asSequence().toSet() != setOf("t", "request", "session", "viewGen", "ok", "snapshot", "apps")) return null
        if (m.optString("t") != Proto.T.SCREEN_APPS_RESULT || m.opt("ok") != true) return null
        if (!isUuid(m.opt("request")) || intField(m, "session", 1, 0xffffffffL) == null ||
            intField(m, "viewGen", 0, 0xffffffffL) == null) return null
        val snapshot = m.opt("snapshot")
        if (!isUuid(snapshot)) return null
        val apps = m.opt("apps") as? JSONArray ?: return null
        if (apps.length() > MAX_APPS) return null
        val raw = m.toString().toByteArray(Charsets.UTF_8).size
        val kept = ArrayList<Pair<Row, Int>>(MAX_APPS)
        for (i in 0 until apps.length()) {
            val o = apps.optJSONObject(i) ?: continue
            if (o.length() != 5 || !o.has("handle") || !o.has("name") || !o.has("icon") ||
                !o.has("running") || !o.has("front")) continue
            val handle = o.opt("handle")
            if (!isUuid(handle)) continue
            val handleText = handle as String
            val name = o.opt("name")
            if (name !is String || name.length !in 1..80 || name.any { it < ' ' || it == '\u007f' }) continue
            val running = o.opt("running")
            val front = o.opt("front")
            if (running !is Boolean || front !is Boolean || (front && !running)) continue
            val iconText = o.opt("icon")
            if (iconText !is String) continue
            val bytes = if (iconText.isEmpty()) null else iconBytes(iconText)
            kept.add(Row(handleText, name, bytes, running, front) to
                (if (bytes != null) iconText.toByteArray(Charsets.UTF_8).size else 0))
        }
        // A handle that appears twice names no single app: every occurrence is ambiguous and drops.
        val counts = kept.groupingBy { it.first.handle }.eachCount()
        val rows = kept.filter { counts[it.first.handle] == 1 }.map { it.first }.toMutableList()
        val iconSizes = kept.filter { counts[it.first.handle] == 1 }.map { it.second }
        // The whole encoded response is capped: keep the first icons that fit, clear the rest.
        var over = raw - MAX_RESPONSE_BYTES
        for (i in rows.indices.reversed()) {
            if (over <= 0) break
            if (rows[i].icon == null) continue
            rows[i] = Row(rows[i].handle, rows[i].name, null, rows[i].running, rows[i].front)
            over -= iconSizes[i]
        }
        if (over > 0) return null
        return Listing(snapshot as String, rows)
    }

    // A PNG data URL within one icon's bound, verified (signature, IHDR, 1..128 per side) before
    // anything decodes it off the UI thread.
    fun iconBytes(dataUrl: String): ByteArray? {
        if (!dataUrl.startsWith(ICON_PREFIX)) return null
        if (dataUrl.toByteArray(Charsets.UTF_8).size > MAX_ICON_BYTES) return null
        val text = dataUrl.substring(ICON_PREFIX.length)
        if (text.isEmpty()) return null
        val bytes = try { Base64.getDecoder().decode(text) } catch (e: IllegalArgumentException) { return null }
        return bytes.takeIf { pngSize(it) != null }
    }

    // The size a PNG declares in its IHDR, only when it is a whole 1..128 pixel picture.
    fun pngSize(bytes: ByteArray): Pair<Int, Int>? {
        if (bytes.size < 24) return null
        for (i in PNG.indices) if (bytes[i] != PNG[i]) return null
        if (be32(bytes, 8) != 13) return null
        if (bytes[12] != 'I'.code.toByte() || bytes[13] != 'H'.code.toByte() ||
            bytes[14] != 'D'.code.toByte() || bytes[15] != 'R'.code.toByte()) return null
        val w = be32(bytes, 16)
        val h = be32(bytes, 20)
        if (w !in 1..MAX_ICON_SIDE || h !in 1..MAX_ICON_SIDE) return null
        return w to h
    }

    private fun be32(b: ByteArray, at: Int): Int =
        ((b[at].toInt() and 0xff) shl 24) or ((b[at + 1].toInt() and 0xff) shl 16) or
            ((b[at + 2].toInt() and 0xff) shl 8) or (b[at + 3].toInt() and 0xff)
}

// The Apps strip's client for one Screen. Main thread only except the icon decode.
internal class ViewerDockApps(
    private val core: Core,
    private val screen: Screen,
    private val decode: (ByteArray) -> Bitmap? = { BitmapFactory.decodeByteArray(it, 0, it.size) },
    private val worker: Executor = core.bg,
    private val clock: () -> Long = SystemClock::elapsedRealtime,
) {
    companion object {
        const val LIST_TIMEOUT_MS = 5000L // one listing; the Mac's own limit is 5 s
        const val LIST_LIFE_MS = 8000L // a snapshot older than this is not usable
        const val ACTIVATE_TIMEOUT_MS = 5000L
    }

    private val main = Handler(Looper.getMainLooper())

    // What the strip draws. Replaced whole; read by Compose after core.version changes.
    var rows: List<ViewerDockApp> = emptyList(); private set

    // True while this viewer may offer Apps at all: same viewer, permission, lock, module,
    // route tenure and Mac support. A frame is needed to list, not to show the row.
    val available: Boolean get() = eligible()

    private class Entry(val app: ViewerDockApp, val handle: String)
    private class Asking(val request: String, val session: Int, val viewGen: Long, val route: Link.TrustedRoute, val at: Long)
    private data class Identity(val marker: Any?, val revision: Any?, val session: Int, val viewGen: Long, val capture: Long, val display: String)

    private var open = false
    private var generation = 0L
    private var identity: Identity? = null
    private var asking: Asking? = null
    private var activation: Asking? = null
    private var snapshot = ""
    private var snapshotAt = 0L
    private var snapshotSession = 0
    private var snapshotViewGen = 0L
    private var snapshotRoute: Link.TrustedRoute? = null
    private var entries: List<Entry> = emptyList()
    private var listDeadline: Runnable? = null
    private var expiry: Runnable? = null
    private var activationDeadline: Runnable? = null

    // ---- what the Mac's state allows ----

    private fun eligible(): Boolean {
        if (!screen.viewing || core.lockView.locked) return false
        if (core.host?.os != "mac") return false
        if (!core.moduleOn("deck")) return false
        val route = core.link.currentTrustedRoute() ?: return false
        if (!core.link.admitted(route)) return false
        if (screen.dockPolicyRoute() !== route.marker) return false
        if (core.link.isEmbeddedRoute(route) && !core.link.embeddedMediaReady(route)) return false
        val state = screen.state ?: return false
        if (!state.optBoolean("on")) return false
        val offered = (state.opt("dockApps") as? Number)?.toInt() ?: 0
        if (offered < 1) return false
        // The Mac's current input, including an explicit off in screen.state and a hold that pauses
        // it (Mission Control). A held or input-off Mac lists and activates nothing.
        if (!screen.remote || !screen.pointerInput() || screen.spaceHeld()) return false
        return true
    }

    // The rtc session that actually decoded, and the viewed display's generation, from the
    // same catalog and capture desktop selection uses.
    private fun frame(): Pair<Int, Long>? {
        val session = screen.dockSession() ?: return null
        val catalog = screen.desktopCatalog ?: return null
        if (catalog.viewing.isEmpty()) return null
        val viewGen = catalog.viewGen ?: return null
        val capture = catalog.capture ?: return null
        if (screen.dockDecodedCapture() != capture) return null
        return session to viewGen
    }

    private fun identityOf(): Identity {
        val route = core.link.currentTrustedRoute()
        val frame = frame()
        return Identity(route?.marker, route?.revision, frame?.first ?: 0, frame?.second ?: 0L,
            screen.dockDecodedCapture() ?: 0L, screen.displayId)
    }

    // ---- the strip's API ----

    // Shown (Compose visibility): one list for this opening, or a fresh one after eligibility changed.
    fun show() {
        if (!available) { hide(); return }
        if (open) return
        open = true
        identity = identityOf()
        core.uiChanged()
        load()
    }

    // Hidden, disposed or lost: cancel what waits, forget rows, snapshot and open intent.
    fun hide() {
        val had = open || rows.isNotEmpty() || asking != null || snapshot.isNotEmpty()
        open = false
        dropListing()
        snapshot = ""
        snapshotRoute = null
        entries = emptyList()
        if (rows.isNotEmpty()) rows = emptyList()
        if (had) core.uiChanged()
    }

    // A tap on one row. Only the exact object still listed can act, and its snapshot must still
    // be fresh on the route it was listed on; the message goes out before the strip hides.
    // Returns whether it was submitted.
    fun activate(app: ViewerDockApp): Boolean {
        if (!open || !eligible() || core.lockView.locked) return false
        if (activation != null) return false
        // A refetch in flight is not a reason to cancel it: there is simply nothing to tap yet.
        if (snapshot.isEmpty()) return false
        if (clock() - snapshotAt > LIST_LIFE_MS) {
            lose()
            load()
            if (asking == null) hide()
            return false
        }
        val entry = entries.firstOrNull { it.app === app } ?: return false
        val route = snapshotRoute ?: return false
        if (!core.link.live(route)) { lose(); return false }
        val (session, viewGen) = frame() ?: return false
        // The row was listed for this capture and this view; a newer picture is a new list.
        if (session != snapshotSession || viewGen != snapshotViewGen) { lose(); return false }
        if (core.link.isEmbeddedRoute(route) && !core.link.embeddedMediaReady(route)) return false
        val request = DockAppsWire.uuid()
        if (!core.link.sendForLive(route, DockAppsWire.activate(request, session, viewGen, snapshot, entry.handle))) {
            lose()
            return false
        }
        val ask = Asking(request, session, viewGen, route, clock())
        activation = ask
        val deadline = Runnable {
            if (activation === ask) {
                activation = null
                activationDeadline = null
            }
        }
        activationDeadline = deadline
        main.postDelayed(deadline, ACTIVATE_TIMEOUT_MS)
        hide()
        return true
    }

    // ---- the wire ----

    private fun load() {
        if (!open || asking != null) return
        if (!eligible()) return
        val route = core.link.currentTrustedRoute() ?: return
        val (session, viewGen) = frame() ?: return
        if (core.link.isEmbeddedRoute(route) && !core.link.embeddedMediaReady(route)) return
        val request = DockAppsWire.uuid()
        if (!core.link.sendForLive(route, DockAppsWire.request(request, session, viewGen))) return
        val ask = Asking(request, session, viewGen, route, clock())
        asking = ask
        val deadline = Runnable {
            if (asking === ask) {
                asking = null
                listDeadline = null
                if (snapshot.isEmpty()) clearRows()
                core.uiChanged()
            }
        }
        listDeadline = deadline
        main.postDelayed(deadline, LIST_TIMEOUT_MS)
    }

    // A state, input, lock, offer, picture or selection change: anything that moved invalidates
    // what waited, even if it later comes back (A->B->A gets a new route revision or generation).
    // Link's welcome runs on its socket thread, so a call from another thread is delivered on main.
    internal fun onState() {
        if (Looper.myLooper() != Looper.getMainLooper()) { main.post { onState() }; return }
        if (!open) return
        if (!screen.viewing) { hide(); return }
        // A loss of permission or picture empties the rows and forgets the identity, so the next
        // available state lists again even when it looks the same as the one before.
        if (!available) { identity = null; lose(); return }
        val now = identityOf()
        if (now == identity) return
        identity = now
        lose()
        load()
    }

    // The viewer is gone: a submitted activation can no longer be acknowledged.
    internal fun onViewerClosed() {
        activation = null
        activationDeadline?.let(main::removeCallbacks)
        activationDeadline = null
        hide()
    }

    // A result from the primary socket, delivered with the route it arrived on.
    internal fun onResult(t: String, m: JSONObject, route: Link.TrustedRoute?) {
        if (route == null || !core.link.live(route)) return
        if (core.link.isEmbeddedRoute(route) && !core.link.embeddedMediaReady(route)) return
        when (t) {
            Proto.T.SCREEN_APPS_RESULT -> takeListing(m, route)
            Proto.T.SCREEN_APP_ACTIVATE_RESULT -> takeActivation(m, route)
        }
    }

    private fun takeListing(m: JSONObject, route: Link.TrustedRoute) {
        val ask = asking ?: return
        if (!open || !echoes(m, ask)) return
        if (route.marker !== ask.route.marker || route.revision !== ask.route.revision) return
        // A deadline is elapsed time, not the looper's punctuality: an answer that queued behind a
        // stalled main thread is late even when its timeout callback has not run yet.
        if (clock() - ask.at > LIST_TIMEOUT_MS) {
            asking = null
            listDeadline?.let(main::removeCallbacks)
            listDeadline = null
            return
        }
        // Permission, route or the picture moved while it waited: drop it and ask again only if
        // the current state can still list.
        if (!core.link.live(ask.route) || !eligible() || frame() != (ask.session to ask.viewGen)) { onState(); return }
        asking = null
        listDeadline?.let(main::removeCallbacks)
        listDeadline = null
        if (m.opt("ok") != true) { hide(); return } // a refusal hides Apps; it never retries
        val listing = DockAppsWire.parseListing(m) ?: run { hide(); return }
        // Rows, handles and the snapshot are published together, after any icon decode.
        publish(listing, generation, ask)
    }

    private fun takeActivation(m: JSONObject, route: Link.TrustedRoute) {
        val ask = activation ?: return
        if (clock() - ask.at > ACTIVATE_TIMEOUT_MS) {
            activation = null
            activationDeadline?.let(main::removeCallbacks)
            activationDeadline = null
            return
        }
        if (!echoes(m, ask)) return
        if (route.marker !== ask.route.marker || route.revision !== ask.route.revision) return
        activation = null
        activationDeadline?.let(main::removeCallbacks)
        activationDeadline = null
        // The acknowledgement is final: no retry and no follow-up for this selection.
    }

    private fun echoes(m: JSONObject, ask: Asking): Boolean {
        if (m.opt("request") != ask.request) return false
        if (DockAppsWire.intField(m, "session", 1, 0xffffffffL) != ask.session.toLong()) return false
        if (DockAppsWire.intField(m, "viewGen", 0, 0xffffffffL) != ask.viewGen) return false
        return true
    }

    // Icons decode off the UI thread; the route, frame and generation are checked again before
    // anything is published, and the snapshot becomes usable only with its rows.
    private fun publish(listing: DockAppsWire.Listing, gen: Long, ask: Asking) {
        if (listing.rows.none { it.icon != null }) {
            install(listing, listing.rowsFor { null }, gen, ask)
            return
        }
        worker.execute {
            val decoded = listing.rowsFor { bytes -> runCatching { decode(bytes) }.getOrNull() }
            main.post { install(listing, decoded, gen, ask) }
        }
    }

    private fun install(listing: DockAppsWire.Listing, next: List<Pair<ViewerDockApp, String>>, gen: Long, ask: Asking) {
        if (!open || generation != gen) return
        if (!core.link.live(ask.route) || !eligible() || frame() != (ask.session to ask.viewGen)) {
            lose()
            if (open && eligible()) load()
            return
        }
        snapshot = listing.snapshot
        snapshotAt = clock()
        snapshotSession = ask.session
        snapshotViewGen = ask.viewGen
        snapshotRoute = ask.route
        entries = next.map { Entry(it.first, it.second) }
        rows = entries.map { it.app }
        scheduleExpiry()
        core.uiChanged()
    }

    // A snapshot is short lived: past its life, retire it and ask again with a fresh one, or hide.
    private fun scheduleExpiry() {
        expiry?.let(main::removeCallbacks)
        val task = Runnable {
            expiry = null
            if (!open) return@Runnable
            if (!eligible()) { hide(); return@Runnable }
            lose()
            load()
            if (asking == null) hide()
        }
        expiry = task
        main.postDelayed(task, LIST_LIFE_MS)
    }

    private fun dropListing() {
        generation++
        asking = null
        listDeadline?.let(main::removeCallbacks)
        listDeadline = null
        expiry?.let(main::removeCallbacks)
        expiry = null
    }

    // Rows are no longer backed by a usable snapshot, but the strip may stay open for a retry.
    private fun lose() {
        dropListing()
        snapshot = ""
        snapshotRoute = null
        entries = emptyList()
        if (rows.isNotEmpty()) {
            rows = emptyList()
            core.uiChanged()
        }
    }

    private fun clearRows() {
        entries = emptyList()
        if (rows.isNotEmpty()) {
            rows = emptyList()
            core.uiChanged()
        }
    }
}
