// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (shared/rezume.js on the computer): go on with what's in use on the other device.
//   Offering: the app in front here (TwinDesk's Accessibility says which), and in a browser its
//   address (its address bar, read by its id), once it stayed in front STABLE_MS: rz.offer. The
//   computer opens a tab in its browser, an app in a phone window (wireless debugging). Without
//   Accessibility the computer asks through wireless debugging instead (policy detect: false).
//   Taking: the computer's tab or document as a quiet notification (the last one only); tapped, a
//   tab opens here, a document comes across (file.offer drop 'rezume') and opens. Sent on purpose
//   (the computer's Send to): opened at once when Android lets TwinDesk (Display over other apps),
//   else a notification that rings once.
//   "Open on computer" in the share sheet (ShareActivity) is there only while ReZume is on.
// Off until turned on: nothing is read, nothing runs.
package com.twindesk.android

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class Rezume(core: Core) : Feature(core) {
    class Offer(val id: String, val kind: String, val title: String, val url: String, val name: String, val size: Long, val app: String, val appName: String)

    fun opt(k: String, d: Boolean = true) = core.store.flag("rezume.$k", d)
    val on get() = opt("on", false)

    @Volatile var peer: JSONObject? = null; private set // the computer's rz.policy
    @Volatile var incoming: Offer? = null; private set // the computer's
    @Volatile var offered: String = ""; private set // what we offer, for the page
    @Volatile var message: String = ""; private set
    private var outId = ""
    private var outKey = ""
    private var outAt = 0L
    private var seenKey = ""
    private var seenSince = 0L
    private var last: JSONObject? = null // what was last in front here (again: offered at once when the computer comes)
    private var lastAt = 0L

    // The computer (re)connected or turned it on: what was last in front here goes at once while it's
    // fresh, not only once something else comes to the front.
    private fun again(p: JSONObject) {
        val a = last ?: return
        if (!(on && opt("send")) || outId.isNotEmpty() || System.currentTimeMillis() - lastAt > TTL_MS) return
        val kind = a.optString("kind")
        if (kind == "web" && !(opt("web") && p.optBoolean("web", true))) return
        if (kind == "app" && !(opt("apps") && p.optBoolean("apps", false))) return
        core.bg.execute { send(JSONObject(a.toString()), false) }
    }
    private var detectSaid: Boolean? = null
    private var safety: ScheduledFuture<*>? = null
    private var pendingPackageChange = false
    private var barFocused = false
    @Volatile private var treePkg = ""
    @Volatile private var treeAt = 0L
    private val tickLock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val debounced = Runnable { onDebounced() }
    private val settleFuture = AtomicReference<ScheduledFuture<*>?>(null)
    private val settleGate: RezumeSettle = RezumeSettle(::armSettleTask, ::cancelSettleTask)
    private val watch: RezumeWatch = RezumeWatch(
        postDebounce = { delay: Long ->
            // A newer window read replaces a settle that was waiting on the previous tree.
            settleGate.cancelAll()
            mainHandler.postDelayed(debounced, delay)
        },
        cancelDebounce = {
            mainHandler.removeCallbacks(debounced)
            pendingPackageChange = false
            settleGate.cancelAll()
        },
        startSafety = { period ->
            safety?.cancel(false)
            safety = core.bg.scheduleWithFixedDelay({
                runCatching { tick(packageChanged = false, safety = true) }.onFailure { Log.e("TwinDesk", "rezume", it) }
            }, period, period, TimeUnit.MILLISECONDS)
        },
        cancelSafety = {
            safety?.cancel(false)
            safety = null
            settleGate.cancelAll()
        },
    )
    private val icons = HashMap<String, String>()
    private val dismissed = HashSet<String>()

    private fun armSettleTask(delay: Long, generation: Int) {
        val task = Runnable {
            if (!settleGate.fired(generation, watch.live)) return@Runnable
            runCatching { tick(packageChanged = false, settling = true) }.onFailure { Log.e("TwinDesk", "rezume", it) }
        }
        settleFuture.getAndSet(core.bg.schedule(task, delay, TimeUnit.MILLISECONDS))?.cancel(false)
    }

    private fun cancelSettleTask() {
        settleFuture.getAndSet(null)?.cancel(false)
    }

    // sync: tell the computer (pair.sync), unless it's the computer's change being taken here.
    fun set(k: String, v: Boolean, sync: Boolean = true) {
        core.store.setFlag("rezume.$k", v)
        if (k == "on") shareTarget(v)
        apply()
        if (sync && (k == "on" || k == "send" || k == "receive")) core.sync.rezumeChanged()
    }

    // "Open on computer" in the share sheet only while ReZume is on.
    private fun shareTarget(v: Boolean) = runCatching {
        core.ctx.packageManager.setComponentEnabledSetting(
            ComponentName(core.ctx, "com.twindesk.android.OpenOnComputer"),
            if (v) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
        )
    }

    override fun onWelcome(host: Host) {
        incoming = null
        detectSaid = null
        synchronized(tickLock) {
            outId = ""; outKey = ""; seenKey = ""
            treePkg = ""; treeAt = 0L
        }
        settleGate.cancelAll()
        apply()
    }

    override fun onClosed() {
        peer = null
        incoming = null
        synchronized(tickLock) {
            outId = ""; outKey = ""
            treePkg = ""; treeAt = 0L
        }
        settleGate.cancelAll()
        timers()
        Notify.cancelRezume(core.ctx)
    }

    fun apply() {
        sendPolicy()
        if (!on || !opt("receive")) {
            incoming = null
            Notify.cancelRezume(core.ctx)
        }
        if (!(on && opt("send")) && outId.isNotEmpty()) clearOut()
        timers()
        core.changed()
    }

    private fun sendPolicy() {
        if (!core.link.connected) return
        val detect = InputService.running != null
        detectSaid = detect
        core.send(msg(Proto.T.RZ_POLICY, "on" to (on && opt("receive")), "web" to opt("web"), "docs" to opt("docs"), "apps" to false, "push" to opt("push"), "detect" to (on && opt("send") && detect)))
    }

    private fun timers() {
        val p = peer
        val want = rezumeWantsWatch(on, opt("send"), core.link.connected, p?.optBoolean("on") == true, InputService.running != null)
        // onWelcome runs on the link thread. The window, the screen and the debounce run on main.
        synchronized(watch) {
            watch.setInteractive(screenInteractive())
            watch.setArmed(want)
        }
    }

    // Accessibility came or went (InputService): the watch only runs with it, so nothing keeps ticking
    // when it is gone.
    fun accessibilityChanged() = timers()

    private fun screenInteractive(): Boolean =
        core.ctx.getSystemService(PowerManager::class.java)?.isInteractive != false

    // The screen came on or went off. Off cancels the safety read, so a dark screen does not wake the pool.
    fun onScreen(interactive: Boolean) = watch.setInteractive(interactive)

    // A window event the accessibility service already received. A package change is read; a fresh address is not.
    fun onWindow(packageChanged: Boolean) {
        synchronized(watch) {
            if (!watch.live) return
            if (packageChanged) pendingPackageChange = true
            val pkg = InputService.running?.activePackage.orEmpty()
            watch.onWindow(packageChanged, treeFresh(pkg))
        }
    }

    private fun onDebounced() {
        val changed = synchronized(watch) {
            val c = pendingPackageChange
            pendingPackageChange = false
            if (!watch.debounceFired()) return
            c
        }
        core.bg.execute { runCatching { tick(changed) }.onFailure { Log.e("TwinDesk", "rezume", it) } }
    }

    private fun treeFresh(pkg: String): Boolean = synchronized(tickLock) {
        rezumeTreeFresh(pkg, treePkg, SystemClock.elapsedRealtime(), treeAt)
    }

    // ---- offering ----

    private fun tick(packageChanged: Boolean, safety: Boolean = false, settling: Boolean = false) {
        val live = watch.live
        synchronized(tickLock) {
            val det = InputService.running != null
            if (det != detectSaid) sendPolicy() // Accessibility came or went: the computer asks through wireless debugging or not
            val p = peer ?: return
            if (outId.isNotEmpty() && System.currentTimeMillis() - outAt > TTL_MS) clearOut()
            val svc = InputService.running ?: return
            if (!screenInteractive()) return // the screen off: what was offered stays
            val hinted = svc.activePackage
            // The same app, read a moment ago: the address bar can wait for the safety pass. An app switch cannot.
            // A settle check is the one-shot that follows a new app or URL, so it cannot wait for that pass either.
            if (!rezumeShouldReadTree(packageChanged, treeFresh(hinted), safety, settling)) return
            // The window in front, from its own content: the keyboard opening (typing in the address bar) makes
            // it the "active package", and nothing says so when it closes again; the active window stays the app's.
            barFocused = false
            val pkg = runCatching { svc.rootInActiveWindow?.packageName?.toString() }.getOrNull()?.takeIf { it.isNotEmpty() && !NOT_AN_APP.containsMatchIn(it) } ?: hinted
            if (!rezumeTreeCacheable(pkg, addressFocused = false)) {
                treePkg = ""
                treeAt = 0L
                return say("nothing to offer in front ($pkg)")
            }
            val a = current(svc, pkg, p)
            if (!rezumeTreeCacheable(pkg, barFocused)) {
                // The address bar was focused: the next event has to read the page that opened.
                treePkg = ""
                treeAt = 0L
            } else {
                treePkg = pkg
                treeAt = SystemClock.elapsedRealtime()
            }
            if (a == null) return
            say("")
            last = JSONObject(a.second.toString())
            lastAt = System.currentTimeMillis()
            val now = SystemClock.elapsedRealtime()
            if (a.first == outKey) { outAt = System.currentTimeMillis(); return }
            if (a.first != seenKey || now < seenSince) {
                seenKey = a.first
                seenSince = now
            }
            if (rezumeOfferStep(a.first, seenKey, now, seenSince) == RezumeOfferStep.SEND) {
                settleGate.cancelAll()
                seenKey = ""
                send(a.second, false)
                return
            }
            settleGate.arm(now, seenSince, live)
        }
    }

    // (key, the offer) for what's in front: a browser's tab, else the app.
    private fun current(svc: InputService, pkg: String, p: JSONObject): Pair<String, JSONObject>? {
        val name = label(pkg)
        val ids = URL_BARS[pkg]
        if (ids != null) {
            if (!(opt("web") && p.optBoolean("web", true))) return null.also { say("web pages are off") }
            val url = addressOf(svc, pkg, ids) ?: return null
            val title = Uri.parse(url).host?.removePrefix("www.") ?: url
            return "web $url" to JSONObject().put("kind", "web").put("url", url).put("title", title).put("app", pkg).put("appName", name)
        }
        if (!(opt("apps") && p.optBoolean("apps", false)) || name.isEmpty()) return null
        return "app $pkg" to JSONObject().put("kind", "app").put("title", name).put("app", pkg).put("appName", name)
    }

    private fun addressOf(svc: InputService, pkg: String, ids: List<String>): String? {
        val root = runCatching { svc.rootInActiveWindow }.getOrNull() ?: return null.also { say("no window content ($pkg)") }
        if (root.packageName?.toString() != pkg) return null.also { say("the window in front is ${root.packageName}, not $pkg") }
        if (privateWindow(root, pkg)) return null.also { say("a private window") }
        for (id in ids) {
            val n: AccessibilityNodeInfo = root.findAccessibilityNodeInfosByViewId("$pkg:id/$id").orEmpty().firstOrNull { it.isVisibleToUser } ?: continue
            if (n.isFocused) { barFocused = true; return null.also { say("the address bar is being typed in") } } // being typed in
            return normalize(n.text?.toString() ?: "") ?: null.also { say("not an address in $id") }
        }
        return null.also { say("no address bar found in $pkg") }
    }

    // Chrome's own markers of a private window, never page text: the address bar's badge and the two
    // of its private new-tab page. Current Chrome hides the badge on a loaded private page (its tab
    // grid says so), so a loaded one cannot be told apart from here.
    private fun privateWindow(root: AccessibilityNodeInfo, pkg: String): Boolean {
        val found = REZUME_PRIVATE_IDS.flatMap { id ->
            runCatching { root.findAccessibilityNodeInfosByViewId("$pkg:id/$id").orEmpty().mapNotNull { it.viewIdResourceName } }.getOrDefault(emptyList())
        }
        return rezumePrivate(pkg, found)
    }

    // Why nothing is offered, in the log once each time it changes.
    private var said = ""
    private fun say(why: String) {
        if (why == said) return
        said = why
        if (why.isNotEmpty()) Log.i("TwinDesk", "rezume: $why")
    }

    private fun label(pkg: String): String = runCatching {
        val pm = core.ctx.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString().take(100)
    }.getOrDefault("")

    fun clearIcons() {
        synchronized(icons) { icons.clear() }
    }

    private fun icon(pkg: String): String = synchronized(icons) { icons.getOrPut(pkg) {
        if (core.link.ble) return "" // slow there: the computer has the phone's app list
        runCatching {
            val d = core.ctx.packageManager.getApplicationIcon(pkg)
            val size = 64
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            d.setBounds(0, 0, size, size)
            d.draw(Canvas(bmp))
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrDefault("")
    } }

    private fun send(o: JSONObject, push: Boolean) {
        val id = UUID.randomUUID().toString().replace("-", "").take(16)
        val app = o.optString("app")
        o.put("t", Proto.T.RZ_OFFER).put("id", id).put("at", System.currentTimeMillis()).put("icon", icon(app))
        if (push) o.put("push", true)
        outId = id
        outKey = if (o.optString("kind") == "web") "web " + o.optString("url") else "app $app"
        outAt = System.currentTimeMillis()
        offered = o.optString("title")
        core.send(o)
        Log.i("TwinDesk", "rezume: offered ${o.optString("kind")} ${o.optString("app")}${if (push) " (sent)" else ""}")
        core.changed()
    }

    private fun clearOut() {
        if (outId.isNotEmpty()) core.send(msg(Proto.T.RZ_CLEAR, "id" to outId))
        outId = ""; outKey = ""; offered = ""
        core.changed()
    }

    // The share sheet's "Open on computer": a link opened there now.
    fun pushUrl(text: String): String? {
        val url = linkIn(text) ?: return tr("That has no link to open")
        val p = peer
        val name = core.host?.name ?: tr("your computer")
        if (p == null) return tr("{name} has no ReZume yet: update TwinDesk there", "name" to name)
        if (!p.optBoolean("on") || !p.optBoolean("web", true)) return tr("ReZume is off on {name}", "name" to name)
        send(JSONObject().put("kind", "web").put("url", url).put("title", Uri.parse(url).host?.removePrefix("www.") ?: url).put("app", "").put("appName", ""), true)
        return null
    }

    // ---- taking ----

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.RZ_POLICY -> {
                val was = peer?.optBoolean("on") == true
                val first = peer == null
                if (peer?.optBoolean("on") != m.optBoolean("on")) Log.i("TwinDesk", "rezume: ${if (m.optBoolean("on")) "on" else "off"} on the computer")
                peer = m
                if (first) sendPolicy() // ours may have come before ReZume loaded there (when it's turned on)
                if (!m.optBoolean("on")) clearOut()
                else if (!was) again(m)
                timers()
                core.changed()
            }
            Proto.T.RZ_OFFER -> offer(m)
            Proto.T.RZ_CLEAR -> if (incoming?.id == m.optString("id")) {
                incoming = null
                Notify.cancelRezume(core.ctx)
                core.changed()
            }
            Proto.T.RZ_TAKE -> core.send(msg(Proto.T.RZ_DONE, "id" to m.optString("id"), "ok" to false, "why" to "The phone has no document to send"))
            Proto.T.RZ_DONE -> if (!m.optBoolean("ok")) { message = m.optString("why").take(200).ifEmpty { tr("It couldn’t be sent") }; core.changed() }
            else -> return false
        }
        return true
    }

    private fun offer(m: JSONObject) {
        if (!on || !opt("receive")) return
        val kind = m.optString("kind")
        val id = m.optString("id").take(64)
        if (id.isEmpty() || id in dismissed) return
        val o = when (kind) {
            "web" -> {
                val url = normalize(m.optString("url")) ?: return
                if (!opt("web")) return
                Offer(id, kind, m.optString("title").take(300).ifEmpty { url }, url, "", 0, m.optString("app").take(300), m.optString("appName").take(100))
            }
            "doc" -> {
                if (!opt("docs")) return
                val name = m.optString("name").substringAfterLast('/').substringAfterLast('\\').take(200).ifEmpty { "Document" }
                Offer(id, kind, m.optString("title").take(300).ifEmpty { name }, "", name, m.optLong("size", 0), m.optString("app").take(300), m.optString("appName").take(100))
            }
            else -> return
        }
        val push = m.optBoolean("push") && opt("push")
        Log.i("TwinDesk", "rezume: ${o.kind} from the computer${if (m.optBoolean("push")) " (sent)" else ""}")
        if (push && Settings.canDrawOverlays(core.ctx)) return take(o) // Android lets an app with the overlay open things
        incoming = o
        if (opt("notify") || push) Notify.rezume(core.ctx, core.host?.name ?: tr("your computer"), o, loud = push)
        core.changed()
    }

    fun dismiss() {
        incoming?.let { dismissed.add(it.id) }
        incoming = null
        Notify.cancelRezume(core.ctx)
        core.changed()
    }

    // The notification's tap (RezumeActivity), the page's Open, or a push.
    fun take(o: Offer? = incoming, ctx: android.content.Context = core.ctx) {
        o ?: return
        if (incoming?.id == o.id) incoming = null
        Notify.cancelRezume(core.ctx)
        message = ""
        when (o.kind) {
            "web" -> runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(o.url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { message = tr("No app here opens {url}", "url" to o.url) }
            "doc" -> {
                message = tr("Getting {name}…", "name" to o.name)
                core.files.expect("rz-${o.id}", Files.Target(true, onDone = { b -> opened(b, o.name) }))
                core.send(msg(Proto.T.RZ_TAKE, "id" to o.id))
            }
        }
        core.changed()
    }

    private fun opened(b: Files.Batch, name: String) {
        if (!rezumeTakesFile(on, opt("receive"))) return // switched off meanwhile: the file is not opened
        message = if (b.ok) "" else tr("{name} didn’t arrive", "name" to name)
        val f = b.placed.firstOrNull()
        if (b.ok && f != null) {
            val view = Notify.viewIntent(f.first, f.second)
            if (Settings.canDrawOverlays(core.ctx)) runCatching { core.ctx.startActivity(view) }
            Notify.rezumeReady(core.ctx, name, view) // Android may not let it open from here: tap to open
        }
        core.changed()
    }

    companion object {
        const val STABLE_MS = 2500L
        const val TTL_MS = 10 * 60 * 1000L
        // The address bar of each browser, by its view id.
        private val CHROMIUM = listOf("url_bar")
        val URL_BARS = mapOf(
            "com.android.chrome" to CHROMIUM, "com.chrome.beta" to CHROMIUM, "com.chrome.dev" to CHROMIUM, "com.chrome.canary" to CHROMIUM,
            "com.microsoft.emmx" to CHROMIUM, "com.brave.browser" to CHROMIUM, "com.vivaldi.browser" to CHROMIUM, "com.kiwibrowser.browser" to CHROMIUM,
            "org.mozilla.firefox" to listOf("mozac_browser_toolbar_url_view", "url_bar_title"), "org.mozilla.firefox_beta" to listOf("mozac_browser_toolbar_url_view"),
            "org.mozilla.fenix" to listOf("mozac_browser_toolbar_url_view"), "org.mozilla.focus" to listOf("mozac_browser_toolbar_url_view", "display_url"),
            "com.sec.android.app.sbrowser" to listOf("location_bar_edit_text", "custom_tab_toolbar_url_bar_text"),
            "com.opera.browser" to listOf("url_field"), "com.opera.mini.native" to listOf("url_field"),
            "com.duckduckgo.mobile.android" to listOf("omnibarTextInput"),
        )
        val NOT_AN_APP = Regex("launcher|\\.home$|miui\\.home|systemui|com\\.twindesk|inputmethod|\\.keyboard|permissioncontroller|packageinstaller", RegexOption.IGNORE_CASE)
        private val HOST = Regex("^([\\w-]+\\.)+[a-z]{2,}(:\\d+)?([/?#]|$)|^localhost(:\\d+)?([/?#]|$)", RegexOption.IGNORE_CASE)
        private val URL_IN = Regex("https?://\\S+", RegexOption.IGNORE_CASE)

        // http and https only ("example.com/page" as the bar shows it is https://example.com/page).
        fun normalize(v: String): String? {
            val s = v.trim()
            if (s.isEmpty() || s.contains(' ')) return null
            val u = if (s.startsWith("http://", true) || s.startsWith("https://", true)) s else if (HOST.containsMatchIn(s)) "https://$s" else return null
            val p = runCatching { Uri.parse(u) }.getOrNull() ?: return null
            return if ((p.scheme == "http" || p.scheme == "https") && !p.host.isNullOrEmpty() && u.length <= 8192) u else null
        }

        // The first http(s) link in shared text, checked as an offer's address would be.
        fun linkIn(text: String): String? = URL_IN.find(text)?.value?.let { normalize(it) }
    }
}

internal const val REZUME_DEBOUNCE_MS = 200L
internal const val REZUME_SAFETY_MS = 12_000L

/** A window event reads the tree when the front package changed, the last read is stale, or this is the safety or settle pass. */
internal fun rezumeShouldReadTree(packageChanged: Boolean, addressFresh: Boolean, safety: Boolean = false, settling: Boolean = false): Boolean =
    safety || settling || packageChanged || !addressFresh

/**
 * While ReZume is on, a peer is connected and the screen is interactive: window events coalesce into
 * one read after [REZUME_DEBOUNCE_MS], and one safety read repeats every [REZUME_SAFETY_MS].
 * Anything else cancels both.
 */
internal class RezumeWatch(
    private val postDebounce: (delayMs: Long) -> Unit,
    private val cancelDebounce: () -> Unit,
    private val startSafety: (periodMs: Long) -> Unit,
    private val cancelSafety: () -> Unit,
) {
    var armed = false
        private set
    var interactive = true
        private set
    private var safetyOn = false
    private var debounceOn = false

    val live: Boolean
        @Synchronized get() = armed && interactive

    @Synchronized
    fun setArmed(on: Boolean) {
        if (armed == on) return
        armed = on
        sync()
    }

    @Synchronized
    fun setInteractive(on: Boolean) {
        if (interactive == on) return
        interactive = on
        sync()
    }

    /** @return true when this event is coalesced into a tree read. */
    @Synchronized
    fun onWindow(packageChanged: Boolean, addressFresh: Boolean): Boolean {
        if (!live) return false
        if (!rezumeShouldReadTree(packageChanged, addressFresh)) return false
        if (debounceOn) return true
        debounceOn = true
        postDebounce(REZUME_DEBOUNCE_MS)
        return true
    }

    /** The debounced runnable finished. False when the screen or the feature went off while it waited. */
    @Synchronized
    fun debounceFired(): Boolean {
        debounceOn = false
        return live
    }

    private fun sync() {
        if (!live) {
            if (debounceOn) cancelDebounce()
            debounceOn = false
            if (safetyOn) {
                cancelSafety()
                safetyOn = false
            }
            return
        }
        if (!safetyOn) {
            startSafety(REZUME_SAFETY_MS)
            safetyOn = true
        }
        // The app already in front, without waiting for the next window event or the safety pass.
        if (!debounceOn) {
            debounceOn = true
            postDebounce(REZUME_DEBOUNCE_MS)
        }
    }
}

/** How long until an app or URL that was just seen counts as settled. A backward clock waits the full window. */
internal fun rezumeSettleDelay(now: Long, seenSince: Long): Long {
    val waited = now - seenSince
    if (waited < 0L) return Rezume.STABLE_MS
    val remain = Rezume.STABLE_MS - waited
    return if (remain < 0L) 0L else remain
}

internal enum class RezumeOfferStep { WAIT, SEND }

/** A new key waits. The same key sends once it has been in front for [Rezume.STABLE_MS]. */
internal fun rezumeOfferStep(key: String, seenKey: String, now: Long, seenSince: Long): RezumeOfferStep {
    if (key != seenKey) return RezumeOfferStep.WAIT
    if (rezumeSettleDelay(now, seenSince) > 0L) return RezumeOfferStep.WAIT
    return RezumeOfferStep.SEND
}

/**
 * One follow-up tree read, [rezumeSettleDelay] after the front app or URL was first seen.
 * A newer sighting or a dead watch replaces it. The generation keeps a cancelled run from
 * clearing the timer that replaced it.
 */
internal class RezumeSettle(
    private val schedule: (delayMs: Long, generation: Int) -> Unit,
    private val cancel: () -> Unit,
) {
    private val lock = Any()
    private var generation = 0
    private var posted = false

    /** @return the delay that was scheduled, or -1 when the watch is not live. */
    fun arm(now: Long, seenSince: Long, live: Boolean): Long = synchronized(lock) {
        generation++
        val gen = generation
        if (posted) cancel()
        posted = false
        if (!live) return -1L
        val delay = rezumeSettleDelay(now, seenSince)
        posted = true
        schedule(delay, gen)
        delay
    }

    fun cancelAll() = synchronized(lock) {
        generation++
        if (posted) cancel()
        posted = false
    }

    /** The one-shot ran. False when a newer settle replaced it, or the watch died while it waited. */
    fun fired(generation: Int, live: Boolean): Boolean = synchronized(lock) {
        if (!posted || generation != this.generation) return false
        posted = false
        live
    }
}

/** A keyboard, a launcher, or a focused address bar is not a tree we can skip for the safety interval. */
internal fun rezumeTreeCacheable(pkg: String, addressFocused: Boolean): Boolean =
    pkg.isNotEmpty() && !Rezume.NOT_AN_APP.containsMatchIn(pkg) && !addressFocused

/** True when [pkg] was read recently on the monotonic clock. A backward step is not fresh. */
internal fun rezumeTreeFresh(pkg: String, treePkg: String, now: Long, treeAt: Long): Boolean {
    if (!rezumeTreeCacheable(pkg, addressFocused = false)) return false
    if (pkg != treePkg) return false
    val age = now - treeAt
    if (age < 0L) return false
    return age < REZUME_SAFETY_MS
}

/** Chrome's resource ids that only a private window has: the address bar's badge, and its private new-tab page's icon and title. */
internal val REZUME_PRIVATE_IDS = listOf("location_bar_incognito_badge", "new_tab_incognito_icon", "new_tab_incognito_title")

/** Whether one of the view ids found in [pkg]'s tree is a private window's. Page text never counts: only Chrome's own resource ids do. */
internal fun rezumePrivate(pkg: String, foundViewIds: List<String>): Boolean =
    foundViewIds.any { it in REZUME_PRIVATE_IDS.map { id -> "$pkg:id/$id" } }

/** The phone offers only with ReZume on, Send on, the computer connected and its ReZume on, and Accessibility to see what is in front. */
internal fun rezumeWantsWatch(on: Boolean, send: Boolean, connected: Boolean, peerOn: Boolean, accessibility: Boolean): Boolean =
    on && send && connected && peerOn && accessibility

/** A document from an offer is opened only while ReZume is on and receiving. */
internal fun rezumeTakesFile(on: Boolean, receive: Boolean): Boolean = on && receive
