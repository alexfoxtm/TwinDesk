// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's mouse and keyboard on this phone without wireless debugging (the session through
// Bluetooth, or adb not set up): the computer sends phone.in (shared/phoneinput.js) and we apply it
// with an Accessibility service, which the person switches on once, when they first move the
// cursor over here that way (phone.input.ask: a notification to the settings).
//   Touch: a click is a tap, a long press a long press, a drag a swipe along its path (replayed
//   when the button comes up: Accessibility can't hold a touch open across messages).
//   Wheel: a short swipe. Keys: Back / Home / Recents / notifications as system actions; typing
//   goes into the focused text field (characters, Backspace, Delete, arrows, Enter, Ctrl+A/C/X/V).
//   With no text field focused, Space / Enter tap and the arrows swipe at the shown arrow, else
//   the last touch, for touch games (GameKeys.kt).
package com.twindesk.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.hypot

// Only a nonempty set of application windows all owned by pkg is unambiguous.
// Stop before fetching more accessibility roots once a window rules that out.
internal inline fun <T> multipleApplications(
    windows: List<T>, pkg: String, isApp: (T) -> Boolean, owner: (T) -> String?,
): Boolean {
    if (pkg.isEmpty()) return true
    var found = false
    for (window in windows) {
        if (!isApp(window)) continue
        if (owner(window) != pkg) return true
        found = true
    }
    return !found
}

class InputService : AccessibilityService() {
    companion object {
        @Volatile var running: InputService? = null; private set
        // The chat apps whose Send the computer's Enter presses (shared/phonechat.js), and their buttons' ids.
        private val SEND_IDS = mapOf(
            "com.whatsapp" to listOf("send"), "com.whatsapp.w4b" to listOf("send"),
            "com.instagram.android" to listOf("row_thread_composer_button_send", "row_thread_composer_send_button_container", "button_send"),
        )
        private val CHATS = SEND_IDS.keys + setOf("com.instagram.lite", "org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "com.facebook.orca", "com.facebook.mlite")
    }

    override fun onServiceConnected() {
        running = this
        val core = Core.get(this)
        core.pointer.onInputServiceChanged()
        core.input.changed()
        core.input.applySoftKeyboard()
    }

    // While a computer is connected, Android keeps its on-screen keyboard closed when requested.
    fun softKeyboard(hide: Boolean) {
        runCatching { softKeyboardController.showMode = if (hide) SHOW_MODE_HIDDEN else SHOW_MODE_AUTO }
    }

    override fun onDestroy() {
        if (running === this) running = null
        val core = Core.get(this)
        core.pointer.onInputServiceChanged(leaving = this)
        core.input.changed()
        core.rezume.accessibilityChanged()
        super.onDestroy()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        if (running === this) running = null
        val core = Core.get(this)
        core.pointer.onInputServiceChanged(leaving = this)
        core.input.changed()
        core.rezume.accessibilityChanged()
        return super.onUnbind(intent)
    }

    // The app in front, for the computer: Enter in a chat app there sends the message (phone.send,
    // shared/phonechat.js). Said again after each connect (resend).
    @Volatile var activePackage: String = ""; private set
    @Volatile private var multipleApps = true

    private fun multipleApplications(pkg: String): Boolean = runCatching {
        multipleApplications(windows, pkg, { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }) {
            it.root?.packageName?.toString()
        }
    }.getOrDefault(true)

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val type = event?.eventType
        val window = type == AccessibilityEvent.TYPE_WINDOWS_CHANGED || type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
        val before = activePackage
        try {
            onWindowEvent(event)
        } finally {
            if (window) runCatching { Core.get(this).rezume.onWindow(activePackage != before) }
        }
    }

    private fun onWindowEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            val multi = multipleApplications(activePackage)
            if (multi != multipleApps) { multipleApps = multi; resend() }
            return
        }
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: ""
        if (pkg == "com.android.systemui") {
            if (runCatching { rootInActiveWindow?.packageName?.toString() }.getOrNull() != pkg) return
            if (activePackage.isNotEmpty()) {
                activePackage = ""
                val core = Core.get(this)
                multipleApps = true
                if (core.link.connected) core.send(msg(Proto.T.PHONE_ACTIVE_APP, "pkg" to "", "multi" to true))
            }
            return
        }
        if (pkg.isEmpty()) return
        val multi = multipleApplications(pkg)
        if (pkg == activePackage && multi == multipleApps) return
        runCatching { Core.get(this).bank.front(pkg) } // a banking app: debugging off, TwinDesk exits (BankGuard.kt)
        activePackage = pkg
        multipleApps = multi
        resend()
    }

    fun resend() {
        val core = Core.get(this)
        if (core.link.connected) core.send(msg(Proto.T.PHONE_ACTIVE_APP, "pkg" to activePackage, "multi" to multipleApps))
    }
    override fun onInterrupt() {}

    // ---- touch ----

    private val path = ArrayList<FloatArray>() // x, y
    private var downAt = 0L
    // The last touch (x, y), where a game key acts while no arrow is shown; null until one arrives.
    @Volatile private var lastAt: FloatArray? = null

    fun touch(a: String, x: Float, y: Float) {
        if (x.isFinite() && y.isFinite()) lastAt = floatArrayOf(x, y)
        when (a) {
            "d" -> { path.clear(); path.add(floatArrayOf(x, y)); downAt = System.currentTimeMillis() }
            "m" -> if (path.isNotEmpty()) path.add(floatArrayOf(x, y))
            "u" -> {
                if (path.isEmpty()) return
                path.add(floatArrayOf(x, y))
                val held = (System.currentTimeMillis() - downAt).coerceIn(1, 10000)
                val first = path.first()
                val far = path.any { hypot(it[0] - first[0], it[1] - first[1]) > 12 }
                val p = Path().apply { moveTo(first[0], first[1]) }
                if (far) {
                    // At most ~40 points along the way, at its pace (capped so a slow drag isn't endless).
                    val step = maxOf(1, path.size / 40)
                    for (i in step until path.size step step) p.lineTo(path[i][0], path[i][1])
                    p.lineTo(path.last()[0], path.last()[1])
                }
                val dur = if (far) held.coerceIn(80, 3000) else if (held > 450) held.coerceAtMost(3000) else 40L
                path.clear()
                gesture(p, dur)
            }
        }
    }

    // Wheel steps (+ = up / left, like the wheel): a swipe the other way, as a finger scrolls.
    // The leftover of each axis waits here: a slow trackpad's 1/64 notch is 1.875 px at density 2,
    // and a stroke no longer than the touch slop is a tap, so steps add up to a drag (ScrollSteps).
    private var scrollH = 0f
    private var scrollV = 0f

    fun scroll(x: Float, y: Float, h: Double, v: Double) {
        val dm = resources.displayMetrics
        val px = dm.density * 60
        val slop = ViewConfiguration.get(this).scaledTouchSlop.toFloat()
        // A list starts dragging only past the slop, never at it, so the floor is one pixel more.
        val floor = slop + 1f
        val sh = ScrollSteps.take(scrollH, (h * px).toFloat(), floor)
        val sv = ScrollSteps.take(scrollV, (v * px).toFloat(), floor)
        scrollH = sh.rest
        scrollV = sv.rest
        if (sh.send == 0f && sv.send == 0f) return
        val toX = (x + sh.send).coerceIn(1f, dm.widthPixels - 1f)
        val toY = (y + sv.send).coerceIn(1f, dm.heightPixels - 1f)
        if (abs(toX - x) < floor && abs(toY - y) < floor) return
        gesture(Path().apply { moveTo(x, y); lineTo(toX, toY) }, 120)
    }

    // A touchpad's pinch (shared/pinch.js): two fingers on each side of (x, y) along the long side
    // (vertical: up and down), from `from` px off the middle to `to`. One stroke each, as
    // Accessibility can't hold a touch open across messages; each batch is a pinch of its own.
    fun pinch(x: Float, y: Float, from: Float, to: Float, vertical: Boolean) {
        if (!x.isFinite() || !y.isFinite() || !from.isFinite() || !to.isFinite() || abs(to - from) < 2) return
        val dm = resources.displayMetrics
        val w = dm.widthPixels - 1f
        val h = dm.heightPixels - 1f
        val b = GestureDescription.Builder()
        for (sign in floatArrayOf(-1f, 1f)) {
            val p = Path()
            if (vertical) { p.moveTo(x.coerceIn(1f, w), (y + sign * from).coerceIn(1f, h)); p.lineTo(x.coerceIn(1f, w), (y + sign * to).coerceIn(1f, h)) }
            else { p.moveTo((x + sign * from).coerceIn(1f, w), y.coerceIn(1f, h)); p.lineTo((x + sign * to).coerceIn(1f, w), y.coerceIn(1f, h)) }
            b.addStroke(GestureDescription.StrokeDescription(p, 0, 150))
        }
        dispatchGesture(b.build(), null, null)
    }

    private fun gesture(p: Path, ms: Long) {
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, ms)).build()
        dispatchGesture(g, null, null)
    }

    fun quickSettings() {
        performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
    }

    private fun adjustVolume(code: Int) {
        val am = getSystemService(AudioManager::class.java) ?: return
        val dir = when (code) {
            KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
            KeyEvent.KEYCODE_VOLUME_DOWN -> AudioManager.ADJUST_LOWER
            else -> AudioManager.ADJUST_TOGGLE_MUTE
        }
        runCatching { am.adjustSuggestedStreamVolume(dir, AudioManager.USE_DEFAULT_STREAM_TYPE, AudioManager.FLAG_SHOW_UI) }
    }

    // ---- keys ----

    fun key(down: Boolean, code: Int, meta: Int) {
        if (!down) return
        when (code) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> { performGlobalAction(GLOBAL_ACTION_BACK); return }
            KeyEvent.KEYCODE_HOME -> { performGlobalAction(GLOBAL_ACTION_HOME); return }
            KeyEvent.KEYCODE_APP_SWITCH -> { performGlobalAction(GLOBAL_ACTION_RECENTS); return }
            KeyEvent.KEYCODE_NOTIFICATION -> { performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); return }
            // The phone's Launcher key opens the drawer directly when available. Going Home
            // would leave the current app, so older phones ignore the key.
            KeyEvent.KEYCODE_ALL_APPS -> { GameKeys.allAppsAction(Build.VERSION.SDK_INT)?.let { performGlobalAction(it) }; return }
            KeyEvent.KEYCODE_POWER -> { performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN); return }
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE -> { adjustVolume(code); return }
        }
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }
        if (node == null) { gameKey(code, meta); return }
        val ctrl = meta and KeyEvent.META_CTRL_ON != 0
        if (ctrl) {
            when (code) {
                KeyEvent.KEYCODE_A -> select(node, 0, text(node).length)
                KeyEvent.KEYCODE_C -> node.performAction(AccessibilityNodeInfo.ACTION_COPY)
                KeyEvent.KEYCODE_X -> node.performAction(AccessibilityNodeInfo.ACTION_CUT)
                KeyEvent.KEYCODE_V -> node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
            }
            return
        }
        val t = text(node)
        var s = node.textSelectionStart.takeIf { it >= 0 } ?: t.length
        var e = node.textSelectionEnd.takeIf { it >= 0 } ?: t.length
        if (s > e) s = e.also { e = s }
        s = s.coerceIn(0, t.length)
        e = e.coerceIn(0, t.length)
        when (code) {
            KeyEvent.KEYCODE_DEL -> when {
                s != e -> setText(node, t.removeRange(s, e), s)
                s > 0 -> setText(node, t.removeRange(s - 1, s), s - 1)
            }
            KeyEvent.KEYCODE_FORWARD_DEL -> when {
                s != e -> setText(node, t.removeRange(s, e), s)
                s < t.length -> setText(node, t.removeRange(s, s + 1), s)
            }
            KeyEvent.KEYCODE_DPAD_LEFT -> select(node, (s - 1).coerceAtLeast(0), (s - 1).coerceAtLeast(0))
            KeyEvent.KEYCODE_DPAD_RIGHT -> select(node, (e + 1).coerceAtMost(t.length), (e + 1).coerceAtMost(t.length))
            KeyEvent.KEYCODE_MOVE_HOME, KeyEvent.KEYCODE_DPAD_UP -> select(node, 0, 0)
            KeyEvent.KEYCODE_MOVE_END, KeyEvent.KEYCODE_DPAD_DOWN -> select(node, t.length, t.length)
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                val ime = Build.VERSION.SDK_INT >= 30 && node.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }
                if (ime) node.performAction(android.R.id.accessibilityActionImeEnter)
                else if (node.isMultiLine) insert(node, t, s, e, "\n")
            }
            else -> {
                val ch = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).get(code, meta and (KeyEvent.META_SHIFT_MASK or KeyEvent.META_CAPS_LOCK_ON))
                if (ch > 0 && ch and KeyCharacterMap.COMBINING_ACCENT == 0) insert(node, t, s, e, ch.toChar().toString())
            }
        }
    }

    // No editable field: Space / Enter a tap, the arrows a swipe at the shown arrow, else the last
    // touch (GameKeys).
    private fun gameKey(code: Int, meta: Int) {
        val shown = Core.get(this).pointer.shownPoint()
        val touched = lastAt
        val at = GameKeys.anchor(shown?.first?.toFloat(), shown?.second?.toFloat(), touched?.get(0), touched?.get(1))
        val dm = resources.displayMetrics
        when (val p = GameKeys.plan(code, meta, false, at?.first, at?.second, dm.density, dm.widthPixels, dm.heightPixels)) {
            is KeyPlan.Tap -> gesture(Path().apply { moveTo(p.x, p.y) }, p.ms)
            is KeyPlan.Swipe -> gesture(Path().apply { moveTo(p.fromX, p.fromY); lineTo(p.toX, p.toY) }, p.ms)
            else -> {}
        }
    }

    // The computer's Enter in a chat app (phone.send): the app's own Send button, found by its id
    // (WhatsApp, Instagram) or, in that app only, a button named Send (Telegram and Messenger have no ids we know); else
    // the keyboard's Enter action on the field (it sends where the app makes Enter send).
    // all: Enter sends in every app (the computer's Phone settings, #359): outside the chat apps a
    // multi-line field's Send, Post, Reply or Comment button, else the field's own Enter action
    // (search, go, next), else a new line in a multi-line field.
    fun sendMessage(all: Boolean = false) {
        val root = rootInActiveWindow ?: return
        val pkg = root.packageName?.toString() ?: ""
        if (all && pkg !in CHATS) return sendAnywhere(root)
        val ids = SEND_IDS[pkg]
        if (ids != null) {
            for (id in ids) {
                val btn = root.findAccessibilityNodeInfosByViewId("$pkg:id/$id").orEmpty().firstOrNull { it.isVisibleToUser && it.isEnabled }
                if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
            }
        }
        if (pkg in CHATS) {
            val btn = root.findAccessibilityNodeInfosByText("Send").orEmpty().firstOrNull {
                it.isVisibleToUser && it.isEnabled && (it.contentDescription?.toString().equals("Send", true) || it.text?.toString().equals("Send", true))
            }
            if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
        }
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (Build.VERSION.SDK_INT >= 30 && field.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }) {
            field.performAction(android.R.id.accessibilityActionImeEnter)
        }
    }

    private val SEND_WORDS = setOf("send", "post", "reply", "comment", "submit")

    private fun sendAnywhere(root: AccessibilityNodeInfo) {
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        val ime = Build.VERSION.SDK_INT >= 30 && field.actionList.any { it.id == android.R.id.accessibilityActionImeEnter }
        if (field.isMultiLine) {
            val btn = findSend(root)
            if (btn != null && clickable(btn)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) return
        }
        if (ime && field.performAction(android.R.id.accessibilityActionImeEnter)) return
        if (field.isMultiLine) {
            val t = text(field)
            val s = field.textSelectionStart.takeIf { it >= 0 }?.coerceAtMost(t.length) ?: t.length
            val e = field.textSelectionEnd.takeIf { it >= 0 }?.coerceIn(s, t.length) ?: s
            insert(field, t, s, e, "\n")
        }
    }

    // A visible, enabled button named Send, Post, Reply, Comment or Submit (by its label or its
    // description, in English: most apps name their send icon so for TalkBack).
    private fun findSend(n: AccessibilityNodeInfo, depth: Int = 0): AccessibilityNodeInfo? {
        if (depth > 40) return null
        if (n.isVisibleToUser && n.isEnabled && n.className?.toString()?.contains("EditText") != true) {
            val label = (n.contentDescription ?: n.text)?.toString()?.trim()?.lowercase() ?: ""
            if (label in SEND_WORDS && (n.isClickable || n.parent?.isClickable == true)) return n
        }
        for (i in 0 until n.childCount) {
            val c = n.getChild(i) ?: continue
            findSend(c, depth + 1)?.let { return it }
        }
        return null
    }

    // The node itself, or the nearest one above it that takes a click (an icon inside a button).
    private fun clickable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var c: AccessibilityNodeInfo? = n
        for (i in 0 until 3) {
            if (c == null || c.isClickable) return c
            c = c.parent
        }
        return null
    }

    // The field's text (not its hint, which some fields report as their text while empty).
    private fun text(node: AccessibilityNodeInfo): String =
        if (node.isShowingHintText) "" else node.text?.toString() ?: ""

    private fun insert(node: AccessibilityNodeInfo, t: String, s: Int, e: Int, add: String) =
        setText(node, t.substring(0, s) + add + t.substring(e), s + add.length)

    private fun setText(node: AccessibilityNodeInfo, t: String, cursor: Int) {
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t)
        })
        select(node, cursor, cursor)
    }

    private fun select(node: AccessibilityNodeInfo, s: Int, e: Int) {
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, s)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, e)
        })
    }
}

// The session's side: phone.in to the service, phone.input {on, via} to the computer, the ask.
// via: how the computer's mouse and keyboard reach this phone, "adb" (wireless debugging, else this
// service) or "phone" (always this service: Wi-Fi, direct Wi-Fi or Bluetooth, no developer options).
// The same choice as on the computer: whichever side changes it last (phone.input.via from there).
// "auto" until one is picked: ADB once wireless debugging is there, else Accessibility, whose
// permission is asked for only then.
class Input(core: Core) : Feature(core) {
    // The service is only in the full build (src/full): Play Protect blocks downloaded apps with one.
    val supported get() = BuildConfig.ACCESSIBILITY
    val on get() = InputService.running != null
    val via get() = core.store.prefsString("inputVia", "auto")
    // What the computer's mouse and keyboard go through now.
    val effective get() = if (via == "auto") (if (core.adb.wifiDebugging || core.adb.paired) "adb" else "phone") else via
    private var told: String? = null

    fun setVia(v: String) {
        if (v != "adb" && v != "phone" && v != "auto" || v == via) return
        core.store.setPrefsString("inputVia", v)
        changed()
    }

    fun changed() {
        if (core.link.connected && told != "$on/$via") {
            told = "$on/$via"
            core.link.send(msg(Proto.T.PHONE_INPUT, "on" to on, "via" to via))
        }
        if (on) Notify.cancelInput(core.ctx)
        core.changed()
    }

    // Keyboard › Hide the on-screen keyboard (off): while a computer is connected (#359).
    val hideSoftKeyboard get() = core.store.flag("hideSoftKb", false)
    fun setHideSoftKeyboard(on: Boolean) { core.store.setFlag("hideSoftKb", on); applySoftKeyboard(); core.changed() }
    fun applySoftKeyboard() { InputService.running?.softKeyboard(hideSoftKeyboard && core.link.connected) }

    override fun onWelcome(host: Host) {
        told = null
        changed()
        applySoftKeyboard()
        InputService.running?.resend() // the app in front, for Enter in a chat app there
    }

    override fun onClosed() { told = null; InputService.running?.softKeyboard(false) }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.PHONE_IN -> {
                val s = InputService.running ?: return true
                val x = m.optDouble("x", 0.0).toFloat()
                val y = m.optDouble("y", 0.0).toFloat()
                when (val a = m.optString("a")) {
                    "d", "m", "u" -> s.touch(a, x, y)
                    "s" -> s.scroll(x, y, m.optDouble("h", 0.0), m.optDouble("v", 0.0))
                    "z" -> s.pinch(x, y, m.optDouble("from", 0.0).toFloat(), m.optDouble("to", 0.0).toFloat(), m.optInt("vert") == 1)
                    "k" -> s.key(m.optInt("d") == 1, m.optInt("k"), m.optInt("m"))
                    "qs" -> s.quickSettings()
                }
            }
            Proto.T.PHONE_INPUT_ASK -> if (!on) Notify.input(core.ctx, core.host?.name ?: tr("Your computer"), supported) else changed()
            Proto.T.PHONE_INPUT_VIA -> {
                val v = m.optString("via")
                if (v == "adb" || v == "phone" || v == "auto") { core.store.setPrefsString("inputVia", v); told = "$on/$v"; core.changed() }
            }
            Proto.T.PHONE_SEND -> InputService.running?.sendMessage(m.optBoolean("all"))
            else -> return false
        }
        return true
    }

    // The Accessibility settings (the person finds TwinDesk there and switches it on).
    fun openSettings() {
        runCatching { core.ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
