// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This device as the computer's remote (the Remote page): a touchpad and keyboard, or a gamepad
// whose sticks and buttons press the computer's keys. RemoteActivity shows remote.html, which
// sends remote.* straight to the computer; the computer moves its pointer and types while it lets
// this device control it (remote.state says whether it does, and why not). Windows, Mac and Linux;
// an older TwinDesk on a Mac or Linux doesn't answer, and the page says so.
package com.twindesk.android

import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale

class Remote(core: Core) : Feature(core) {
    @Volatile var allowed: Boolean? = null; private set // the computer's last answer; null: not asked yet (or no answer)
    @Volatile var why = ""; private set // why it doesn't take it now (the computer says), "" when it does
    @Volatile var active = false; private set // RemoteActivity is in front
    private var host: WebHost? = null
    private var answerRoute: Any? = null

    internal fun widgetAllowed(route: Link.TrustedRoute) = answerRoute !== route.marker || allowed != false
    private var mode = "pad"
    @Volatile private var ble: Boolean? = null // what the page was last told (through Bluetooth it sends moves less often)

    // The touchpad's pointer speed (also the gamepad's right stick and the screen viewer's touchpad).
    val speed: Float get() = core.store.prefsString("remote.speed", "1.0").toFloatOrNull()?.coerceIn(0.3f, 3f) ?: 1f
    fun setSpeed(v: Float) { core.store.setPrefsString("remote.speed", String.format(Locale.ROOT, "%.2f", v)); push() }

    // The computer eases each move out over about a frame (even motion, a frame later) instead of jumping.
    val smooth: Boolean get() = core.store.flag("remote.smooth", true)
    fun setSmooth(on: Boolean) { core.store.setFlag("remote.smooth", on); push() }

    // A quick tap left-clicks (a slide never does). Off: only the click buttons click.
    val tapClick: Boolean get() = core.store.flag("remote.tapClick", true)
    fun setTapClick(on: Boolean) { core.store.setFlag("remote.tapClick", on); push() }
    val flipScroll: Boolean get() = core.store.flag("remote.flipScroll", false) // the touchpad's and air mouse's scrolling the other way
    fun setFlipScroll(on: Boolean) { core.store.setFlag("remote.flipScroll", on); push() }

    // An older TwinDesk on a Mac or Linux doesn't take the remote (it never answers remote.hello).
    val unsupported: Boolean get() = allowed == null && active && core.host?.os.let { it == "mac" || it == "linux" }

    // What each gamepad control presses: a KeyboardEvent.code, "Mouse0/1/2" (left, right, middle), or "".
    fun padKey(id: String): String = overrides().optString(id, DEFAULTS[id] ?: "")
    fun setPad(id: String, code: String) {
        core.store.setPrefsString("remote.pad", overrides().put(id, code).toString())
        push()
    }
    fun resetPad() { core.store.setPrefsString("remote.pad", "{}"); push() }

    // The gamepad's layout (its Edit, remote.js): {items: {id: {x, y, s, hide, label}}, custom: [{id, label, key, x, y, s}]},
    // x and y the control's middle as a share of the screen. Kept as the page wrote it (checked to be JSON, 32 KB at most).
    fun layout(): JSONObject = runCatching { JSONObject(core.store.prefsString("remote.layout", "{}")) }.getOrDefault(JSONObject())
    fun setLayout(json: String) {
        if (json.length > 32_000) return
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return
        core.store.setPrefsString("remote.layout", o.toString())
    }
    private fun overrides(): JSONObject = runCatching { JSONObject(core.store.prefsString("remote.pad", "{}")) }.getOrDefault(JSONObject())
    private fun padMap(): JSONObject = JSONObject().also { o -> for ((id, _) in CONTROLS) o.put(id, padKey(id)) }

    fun opts(): JSONObject {
        ble = core.link.ble
        return msg("opts", "mode" to mode, "name" to (core.host?.name ?: tr("the computer")), "me" to core.store.deviceName, "connected" to (core.host != null),
            "os" to (core.host?.os ?: ""), "ble" to core.link.ble, "speed" to speed.toDouble(), "tap" to tapClick, "flip" to flipScroll, "smooth" to smooth, "pad" to padMap(), "layout" to layout(),
            "bt" to (core.btPadMade && core.btPad.connected), "btName" to (if (core.btPadMade) core.btPad.hostName else ""),
            // The gamepad's Keys: its controls and what each can press.
            "controls" to org.json.JSONArray(CONTROLS.map { org.json.JSONArray(listOf(it.first, it.second)) }),
            "keys" to org.json.JSONArray(KEYS.map { org.json.JSONArray(listOf(it.first, it.second)) }))
    }

    // As a Bluetooth gamepad (BtPad) connected or not: an open page follows.
    fun btChanged() {
        host?.post(opts())
        core.changed()
    }

    private fun push() {
        host?.post(opts())
        core.screen.repost()
        core.changed()
    }

    // The session moved between Bluetooth and Wi-Fi (Core.onChange): an open page follows.
    fun linkChanged() {
        if (host != null && ble != core.link.ble) host?.post(opts())
    }

    private fun hello() { if (core.link.connected) host?.sendRemote(msg(Proto.T.REMOTE_HELLO)) }

    fun attach(h: WebHost, mode: String) {
        host = h
        this.mode = mode
        active = true
        h.post(opts())
        allowed?.let { h.post(msg(Proto.T.REMOTE_STATE, "allowed" to it)) }
        hello()
        core.changed()
    }

    fun detach(h: WebHost) {
        if (host !== h) return
        host = null
        active = false
        if (core.link.connected) h.sendRemote(msg(Proto.T.REMOTE_RELEASE))
        core.changed()
    }

    override fun onWelcome(host: Host) {
        answerRoute = null
        allowed = null
        this.host?.post(opts())
        if (active) hello()
    }

    override fun onClosed() {
        answerRoute = null
        allowed = null
        host?.post(opts())
    }

    override fun onMessage(t: String, m: JSONObject): Boolean =
        onMessage(t, m, core.link.currentTrustedRoute())

    internal fun onMessage(t: String, m: JSONObject, route: Link.TrustedRoute?): Boolean {
        if (t != Proto.T.REMOTE_STATE) return false
        if (route != null && !core.link.accepts(route)) return true
        answerRoute = route?.marker
        allowed = m.optBoolean("allowed", false)
        why = m.optString("why")
        host?.post(m)
        core.changed()
        return true
    }

    companion object {
        // The gamepad's controls, in the order the Remote page lists them.
        val CONTROLS get() = listOf(
            "lsUp" to tr("Left stick up"), "lsLeft" to tr("Left stick left"), "lsDown" to tr("Left stick down"), "lsRight" to tr("Left stick right"),
            "l3" to "L3", "r3" to "R3",
            "a" to "A", "b" to "B", "x" to "X", "y" to "Y",
            "lb" to "LB", "rb" to "RB", "lt" to "LT", "rt" to "RT",
            "up" to tr("D-pad up"), "down" to tr("D-pad down"), "left" to tr("D-pad left"), "right" to tr("D-pad right"),
            "back" to tr("gamepad|Back"), "start" to tr("gamepad|Start"),
        )

        // Common PC game keys: move on WASD, jump on A, aim and fire on the triggers.
        val DEFAULTS = mapOf(
            "lsUp" to "KeyW", "lsLeft" to "KeyA", "lsDown" to "KeyS", "lsRight" to "KeyD",
            "l3" to "ShiftLeft", "r3" to "KeyV",
            "a" to "Space", "b" to "ControlLeft", "x" to "KeyR", "y" to "KeyE",
            "lb" to "KeyQ", "rb" to "KeyF", "lt" to "Mouse1", "rt" to "Mouse0",
            "up" to "ArrowUp", "down" to "ArrowDown", "left" to "ArrowLeft", "right" to "ArrowRight",
            "back" to "Tab", "start" to "Escape",
        )

        // What a control can press (the picker's list).
        val KEYS: List<Pair<String, String>> get() = buildList {
            add("" to tr("Nothing"))
            add("Mouse0" to tr("Left click")); add("Mouse1" to tr("Right click")); add("Mouse2" to tr("Middle click"))
            for (c in 'A'..'Z') add("Key$c" to "$c")
            for (d in 0..9) add("Digit$d" to "$d")
            addAll(listOf(
                "Space" to tr("Space"), "Enter" to "Enter", "Escape" to "Esc", "Tab" to "Tab", "Backspace" to "Backspace",
                "ShiftLeft" to "Shift", "ControlLeft" to "Ctrl", "AltLeft" to "Alt",
                "ArrowUp" to tr("Up arrow"), "ArrowDown" to tr("Down arrow"), "ArrowLeft" to tr("Left arrow"), "ArrowRight" to tr("Right arrow"),
                "Minus" to "-", "Equal" to "=", "BracketLeft" to "[", "BracketRight" to "]", "Semicolon" to ";", "Quote" to "'",
                "Comma" to ",", "Period" to ".", "Slash" to "/", "Backquote" to "`",
            ))
            for (f in 1..12) add("F$f" to "F$f")
            addAll(listOf("Insert" to "Insert", "Delete" to "Delete", "Home" to "Home", "End" to "End", "PageUp" to "Page Up", "PageDown" to "Page Down"))
        }

        fun keyName(code: String): String = KEYS.firstOrNull { it.first == code }?.second ?: code
    }
}

// remote.css, in CSS pixels (one dp in the WebView). Voice: #top 48, #voice-view
// padding 12 and 14, #voice-card min-height 140, the 12px gap, #voice-keys 50.
// Touchpad: #top 48, #pad-view padding 10 and 14, #keys 40, two 10px gaps, #pad
// min-height 120, #clicks 64. Gamepad, air, and present are not this stack.
internal val RemoteVoicePaneMin = (48 + 12 + 140 + 12 + 50 + 14).dp
internal val RemotePadPaneMin = (48 + 10 + 40 + 10 + 120 + 10 + 64 + 14).dp

// Full screen: the touchpad and keyboard (any way up), the gamepad (held sideways), or voice typing.
class MacWidgetTouchpadActivity : RemoteActivity()

open class RemoteActivity : ComponentActivity() {
    private var host: WebHost? = null
    private var mode = "pad"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = if (this is MacWidgetTouchpadActivity) {
            val running = Core.running()
            val owner = running?.let { MacWidget.touchpad(this, intent, it) }
            if (running == null || owner == null) {
                MacWidget.refreshRejectedTap(this, intent)
                finish()
                return
            }
            lifecycleScope.launch {
                running.version.collect {
                    if (!owner.current(running)) finish()
                }
            }
            owner
        } else null
        mode = when (val m = intent.getStringExtra("mode")) { "gamepad", "voice", "air", "present" -> m; else -> "pad" }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Voice typing keeps the system bars, and the page sits inside them and above the keyboard
        // (edge to edge is enforced, so by the insets: below), its box and keys in sight while
        // Gboard's microphone listens.
        if (mode != "voice") {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            WindowInsetsControllerCompat(window, window.decorView).apply {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }
        val h = WebHost(this, "remote.html", Core.get(this), widgetPad = pad) { ev, _ ->
            when (ev) {
                "close" -> finish()
                // The touchpad's Rotate: sideways and back (the gamepad is always sideways).
                "rotate" -> OrientationPolicy.user(this,
                    if (resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE) ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
                    else ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE)
                "keyboard" -> host?.keyboard(true)
                "padReset" -> Core.get(this).remote.resetPad() // the gamepad's Keys › Reset
                "keyboardOff" -> host?.keyboard(false)
            }
        }
        host = h
        val fold = FoldWindow(this)
        setContent {
            fold.Content {
                // The gamepad is held sideways on the cover screen; the inner screen keeps its own
                // shape (the hold is automatic, so OrientationPolicy drops it there).
                LaunchedEffect(mode, LocalConfiguration.current.smallestScreenWidthDp) {
                    if (mode == "gamepad") OrientationPolicy.hold(this@RemoteActivity, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE)
                }
                val insets = if (mode == "voice") Modifier.safeDrawingPadding()
                    else Modifier.windowInsetsPadding(WindowInsets.displayCutout)
                // Gamepad, air, and present stay in the lower pane: they are not this chrome.
                val paneMin = when (mode) {
                    "voice" -> RemoteVoicePaneMin
                    "pad" -> RemotePadPaneMin
                    else -> Dp.Unspecified
                }
                FoldLayout(Modifier.background(Color(0xFF0B0B0D)).then(insets), useControlsPane = true, controlsPaneMin = paneMin, content = {
                    AndroidView({ h.view }, Modifier.fillMaxSize())
                })
            }
        }
    }

    // The presentation remote: the volume keys go back (up) and forward (down) a slide, as on a clicker.
    override fun dispatchKeyEvent(e: android.view.KeyEvent): Boolean {
        val dir = when (e.keyCode) { android.view.KeyEvent.KEYCODE_VOLUME_UP -> 1; android.view.KeyEvent.KEYCODE_VOLUME_DOWN -> -1; else -> 0 }
        if (mode != "present" || dir == 0) return super.dispatchKeyEvent(e)
        if (e.action == android.view.KeyEvent.ACTION_DOWN && e.repeatCount == 0) host?.post(JSONObject().put("t", "volkey").put("dir", dir))
        return true
    }

    override fun onStart() {
        super.onStart()
        host?.let {
            it.allowWidgetInput(true)
            Core.get(this).remote.attach(it, mode)
        }
    }

    override fun onStop() {
        super.onStop()
        host?.let {
            Core.get(this).remote.detach(it)
            it.allowWidgetInput(false)
        }
    }

    override fun onDestroy() {
        host?.destroy()
        host = null
        super.onDestroy()
    }
}
