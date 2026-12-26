// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV's app, plain Views for the remote's D-pad, laid out as TV settings are: a rail on the left (the
// logo, then Overview, Connection, Screen, Sound, Files; moving the focus onto one opens it) and that page
// on the right. Connection pairs and connects (the code shows here and on the computer), Screen shows the
// computer's screen (Mirror or Extend, Resolution, Smoothness), Sound plays it here, Files sends and lists.
// Another app's Share to TwinDesk TV lands here too and goes to the connected computer.
package com.twindesk.tv

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

// The rail: the safe area, a tab, and the gap to the page.
private const val RAIL_WIDTH = 304

class MainActivity : Activity() {
    private lateinit var tv: Tv
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private lateinit var scroller: ScrollView
    private val rail = LinkedHashMap<String, Button>()
    private var tab = "overview"
    private var drawn = ""
    private val redraw: () -> Unit = { render() }
    private var pendingShare: List<Uri> = emptyList()
    private val PENDING_SHARE = "pendingShare"

    private val tabs = listOf("overview" to "Overview", "connection" to "Connection", "screen" to "Screen", "sound" to "Sound", "files" to "Files", "general" to "General", "about" to "About")
    private val icons = mapOf("overview" to R.drawable.ic_overview, "connection" to R.drawable.ic_connection, "screen" to R.drawable.ic_screen, "sound" to R.drawable.ic_sound,
        "files" to R.drawable.ic_files, "general" to R.drawable.ic_general, "about" to R.drawable.ic_about)
    private lateinit var dot: View
    private lateinit var linkLine: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = Tv.get(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setBackgroundColor(0xFF111114.toInt()) }

        // The rail: the logo and the tabs.
        val side = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF0A0A0D.toInt())
            setPadding(px(SafeArea.SIDES), px(SafeArea.TOP_BOTTOM), px(Space.s24), px(SafeArea.TOP_BOTTOM))
        }
        val brand = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        brand.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams(px(Space.s40), px(Space.s40)))
        brand.addView(TextView(this).apply { text = "TwinDesk TV"; textSize = TypeSize.s22; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(px(Space.s12), 0, 0, 0) })
        side.addView(brand)
        // Under the title: a dot (green while connected), the computer and the ping.
        val state = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(px(Space.s4), px(Space.s8), 0, px(Space.s12)) }
        dot = View(this)
        state.addView(dot, LinearLayout.LayoutParams(px(10), px(10)))
        linkLine = TextView(this).apply { textSize = TypeSize.s15; setTextColor(0xFFB0B0B8.toInt()); setPadding(px(Space.s8), 0, 0, 0); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }
        state.addView(linkLine)
        side.addView(state)
        for ((id, label) in tabs) {
            // OK on a tab goes into its page; a tap (a phone's trackpad, touch mode) opens it.
            val b = button(label, "tab:$id") { if (tab != id) { tab = id; render() } else (firstInBody() ?: scroller).requestFocus() }
            b.gravity = Gravity.CENTER_VERTICAL or Gravity.START
            b.setCompoundDrawablesRelativeWithIntrinsicBounds(icons.getValue(id), 0, 0, 0)
            b.compoundDrawablePadding = px(Space.s16)
            b.compoundDrawableTintList = resources.getColorStateList(R.color.button_text, theme)
            b.setOnFocusChangeListener { _, has -> if (has && tab != id) { tab = id; render() } }
            b.id = View.generateViewId()
            rail[id] = b
            side.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, px(Space.s4), 0, px(Space.s4)) })
        }
        root.addView(ScrollView(this).apply { addView(side); isFillViewport = true; setBackgroundColor(0xFF0A0A0D.toInt()) }, LinearLayout.LayoutParams(px(RAIL_WIDTH), ViewGroup.LayoutParams.MATCH_PARENT))

        // The page.
        val page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(px(Space.s24), px(SafeArea.TOP_BOTTOM), px(SafeArea.SIDES), px(SafeArea.TOP_BOTTOM)) }
        title = TextView(this).apply { textSize = TypeSize.s32; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, 0, 0, px(Space.s12)) }
        status = TextView(this).apply { textSize = TypeSize.s16; setTextColor(0xFFB0B0B8.toInt()); setPadding(0, px(Space.s4), 0, px(Space.s12)) }
        page.addView(title)
        page.addView(status)
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // A page scrolls to its focused button. One without any (About) takes the focus itself and the
        // remote scrolls it (render() decides). The outline it shows then stands clear of the text by
        // the padding, which the margins take back in a frame that does not clip: every page keeps its place.
        scroller = ScrollView(this).apply {
            id = View.generateViewId()
            nextFocusUpId = id
            nextFocusDownId = id
            addView(body)
            isFillViewport = true
            isFocusable = false
            descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            setBackgroundResource(R.drawable.page_focus)
            setPadding(px(Space.s12), px(Space.s12), px(Space.s12), px(Space.s12))
        }
        val frame = FrameLayout(this).apply {
            clipChildren = false
            addView(scroller, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { setMargins(-px(Space.s12), -px(Space.s12), -px(Space.s12), -px(Space.s12)) })
        }
        page.clipChildren = false
        page.clipToPadding = false
        page.addView(frame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(page, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        setContentView(root)

        // Android 7 to 9 save received files straight into Downloads: that needs the storage permission.
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2)
        }
        // Once: rebuilt with the same intent (night mode, language), the file was already taken. One
        // still waiting for a computer comes back from the saved state.
        if (savedInstanceState == null) shared(intent)
        else {
            @Suppress("DEPRECATION") val waiting = savedInstanceState.getParcelableArrayList<Uri>(PENDING_SHARE)
            pendingShare = waiting.orEmpty()
            if (pendingShare.isNotEmpty()) tab = "files"
        }
        rail.getValue(tab).requestFocus()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (pendingShare.isNotEmpty()) outState.putParcelableArrayList(PENDING_SHARE, ArrayList(pendingShare))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        shared(intent)
    }

    // Share to TwinDesk TV from another app: to the connected computer, or once one connects.
    @Suppress("DEPRECATION")
    private fun shared(i: Intent?) {
        val uris = when (i?.action) {
            Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> emptyList()
        }
        if (uris.isEmpty()) return
        tab = "files"
        if (tv.link.connected) tv.files.send(uris) else { pendingShare = uris; Toast.makeText(this, "Connect to a computer to send", Toast.LENGTH_LONG).show() }
    }

    override fun onStart() {
        super.onStart()
        tv.watch(redraw)
        tv.shown(true)
        drawn = ""
        render()
    }

    override fun onStop() {
        tv.unwatch(redraw)
        tv.shown(false)
        super.onStop()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 1 || resultCode != RESULT_OK || data == null) return
        val uris = data.clipData?.let { c -> (0 until c.itemCount).map { c.getItemAt(it).uri } } ?: listOfNotNull(data.data)
        tv.files.send(uris)
    }

    private fun openWebViewStore() {
        val pkg = "com.google.android.webview"
        val ok = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg"))) }.isSuccess
        if (!ok) Toast.makeText(this, "Find Android System WebView in your TV’s app store and update it.", Toast.LENGTH_LONG).show()
    }

    private fun pickFiles() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        val ok = runCatching { startActivityForResult(i, 1) }.isSuccess
        if (!ok) Toast.makeText(this, "This TV has no file picker. Use Share in another app and pick TwinDesk TV.", Toast.LENGTH_LONG).show()
    }

    private fun showScreen() = startActivity(Intent(this, ViewerActivity::class.java))

    // ---- what's shown ----

    private fun render() {
        val link = tv.link
        val p = link.pair
        val h = link.host
        val s = tv.store
        val ph = tv.phones
        val pp = ph.pairing
        val message = when {
            p != null -> "Pairing with ${p.name}"
            link.connected -> ""
            link.state == "connecting" -> "Connecting to ${h?.name}…"
            link.message.isNotEmpty() -> link.message
            tv.discovery.error.isNotEmpty() -> tv.discovery.error
            else -> "Not connected. Open TwinDesk on your computer, on the same network as this TV."
        }
        // Pings and discovery refreshes often leave the header unchanged. Avoid resetting
        // the text layouts and drawable, but still update them independently of the page key.
        if (status.text != message) status.text = message
        status.visibility = if (message.isEmpty()) View.GONE else View.VISIBLE
        for ((id, b) in rail) b.isActivated = id == tab
        val color = when { link.connected || ph.connected -> 0xFF34C759; link.state == "connecting" || p != null || pp != null -> 0xFFFFB020; else -> 0xFF6E6E76 }.toInt()
        if ((dot.background as? GradientDrawable)?.color?.defaultColor != color) {
            dot.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
        }
        val line = when {
            link.connected -> (h?.name ?: "Connected") + (link.rttMs?.let { ", $it ms" } ?: "")
            ph.connected -> ph.name
            p != null || pp != null -> "Pairing"
            link.state == "connecting" -> "Connecting…"
            else -> "Not connected"
        }
        if (linkLine.text != line) linkLine.text = line
        // Rebuilt only when something on it changed, so the focus stays where it was.
        val key = listOf(tab, link.state, p?.phase, p?.code, p?.error, h?.id, h?.name, tv.files.line, tv.files.recent.joinToString(), InputService.running != null, tv.inputAsked,
            s.sound, s.volume, s.mode, s.value("res", "1080"), s.value("pace", "fast"), s.autoConnect, s.autoShow, storageOk(), tv.screen.sharing, tv.screen.modes, tv.screen.mode,
            tv.discovery.list().joinToString { it.id + it.name + it.invited }, s.hosts().joinToString { it.id + it.name },
            ph.connected, ph.name, pp?.name, pp?.code, pp?.allowed, ph.paired().joinToString()).joinToString("|")
        if (key == drawn) return
        drawn = key
        val focus = body.findFocus()?.tag
        if (title.tag != tab) scroller.scrollTo(0, 0)
        title.tag = tab
        // Removing a focused button can focus Overview and open it mid-render. Park focus on
        // this page's tab until the replacement button is ready.
        if (body.hasFocus()) rail.getValue(tab).requestFocus()
        body.removeAllViews()
        title.text = if (p != null || pp != null) "Pairing" else tabs.first { it.first == tab }.second
        when {
            p != null -> pairing(p)
            pp != null -> phonePairing(pp)
            tab == "connection" -> connection()
            tab == "screen" -> screen()
            tab == "sound" -> sound()
            tab == "files" -> files()
            tab == "general" -> general()
            tab == "about" -> about()
            else -> overview()
        }
        // From a page without buttons, the way to the tabs (right in a right-to-left language) goes back to
        // its own tab, and not to the one level with it.
        val own = rail.getValue(tab).id
        if (resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL) scroller.nextFocusRightId = own else scroller.nextFocusLeftId = own
        if (firstInBody() == null) scroller.isFocusable = true
        else { if (scroller.isFocused) firstInBody()?.requestFocus(); scroller.isFocusable = false }
        if (link.connected && pendingShare.isNotEmpty()) { tv.files.send(pendingShare); pendingShare = emptyList() }
        // Back on the same button after a rebuild when the focus was on the page (a pairing code takes it).
        if (focus != null || p?.phase == "code" || pp?.code?.isNotEmpty() == true) {
            val previous = if (focus != null) body.firstLeaf { it.tag == focus } else null
            (previous ?: firstInBody())?.requestFocus()
        }
    }

    private fun View.firstLeaf(matches: (View) -> Boolean): View? {
        if (this !is ViewGroup) return takeIf(matches)
        for (i in 0 until childCount) getChildAt(i).firstLeaf(matches)?.let { return it }
        return null
    }

    private fun firstInBody() = body.firstLeaf { it.isFocusable }

    private fun needsComputer(what: String): Boolean {
        if (tv.link.connected) return false
        text("Connect to a computer to $what.", TypeSize.s16)
        row(button("Go to Connection", "goconn") { rail.getValue("connection").requestFocus() })
        return true
    }

    private fun overview() {
        val h = tv.link.host
        if (!tv.link.connected || h == null) {
            text("TwinDesk TV shows a computer’s screen and plays its sound, sends files both ways and takes its mouse and keyboard.", TypeSize.s16)
            val paired = tv.store.hosts()
            if (paired.isNotEmpty()) {
                heading("Your computers")
                for (c in paired) row(button("Connect to ${c.name}", "c:${c.id}") { tv.connect(c) })
            }
            row(button("Pair with a computer", "goconn") { rail.getValue("connection").requestFocus() })
            if (tv.phones.connected) { heading("Phone"); text("${tv.phones.name} is connected. Its trackpad moves a pointer on this TV.", TypeSize.s16) }
            return
        }
        big(h.name)
        text(osName(h.os), TypeSize.s16)
        if (tv.webViewOk) row(button("Show ${h.name}’s screen", "show") { showScreen() }, button("Send files", "send") { pickFiles() }, button("Disconnect", "disconnect") { tv.disconnect() })
        else row(button("Send files", "send") { pickFiles() }, button("Disconnect", "disconnect") { tv.disconnect() })
        heading("At a glance")
        fact("Screen", if (!tv.webViewOk) "Needs a newer Android System WebView" else listOf(
            if (tv.screen.sharing) "Showing" else "Not showing",
            if (tv.screen.mode == "extend") "Extend" else "Mirror",
            tv.RES.firstOrNull { it.first.toString() == tv.store.value("res", "1080") }?.second ?: "1080p",
            tv.PACE.firstOrNull { it.first == tv.store.value("pace", "fast") }?.second ?: "Fast",
        ).joinToString(", "))
        fact("Sound", if (tv.store.sound) "On, ${tv.store.volume}%" else "Off")
        fact("Cursor and keyboard", if (InputService.running != null) "On" else "Off, switch on in Connection")
        if (tv.phones.connected) fact("Phone", "${tv.phones.name}, trackpad")
        fact("Files", tv.files.line.ifEmpty { "Downloads › TwinDesk" })
    }

    private fun connection() {
        val h = tv.link.host
        if (tv.link.connected && h != null) {
            big(h.name)
            text(osName(h.os), TypeSize.s16)
            row(button("Disconnect", "disconnect") { tv.disconnect() })
        }
        if ((tv.link.connected && h != null) || tv.phones.connected) {
            heading("Cursor and keyboard")
            val who = listOfNotNull(h?.takeIf { tv.link.connected }?.let { "${it.name}’s mouse and keyboard" }, tv.phones.takeIf { it.connected }?.let { "${it.name}’s trackpad" }).joinToString(" and ")
            if (InputService.running != null) text(if (tv.link.connected && h != null) "On. Move the pointer past the edge of ${h.name}’s screen towards this TV, as you place it on ${h.name}." else "On. ${tv.phones.name}’s trackpad moves the pointer here.", TypeSize.s16)
            else {
                text((if (tv.inputAsked && h != null) "${h.name}’s cursor came over. " else "") + "To use $who here, switch on TwinDesk TV in Accessibility.", TypeSize.s16)
                row(button("Open Accessibility settings", "a11y") { tv.openInputSettings() })
            }
        }
        phones()
        val paired = tv.store.hosts().filter { it.id != h?.id || !tv.link.connected }
        val found = tv.discovery.list()
        if (paired.isNotEmpty()) {
            heading(if (tv.link.connected) "Your other computers" else "Your computers")
            for (c in paired) {
                val here = found.any { it.id == c.id }
                row(button("Connect to ${c.name}" + if (here) "" else " (not seen)", "c:${c.id}") { tv.connect(c) }, button("Forget", "f:${c.id}") { tv.forget(c.id) })
            }
            if (tv.link.state == "failed") text(tv.link.message, TypeSize.s16)
        }
        val known = tv.store.hosts()
        val others = found.filter { f -> known.none { it.id == f.id } }
        if (others.isNotEmpty() || !tv.link.connected) {
            heading(if (others.isEmpty()) "Looking for computers…" else "Pair with a computer")
            for (f in others) row(button((if (f.invited) "Pair: ${f.name} asked" else "Pair with ${f.name}") + " (${osName(f.os)})", "p:${f.id}") { tv.pair(f) })
            if (others.isEmpty()) text("Computers with TwinDesk open on this network show here.", TypeSize.s16)
        }
    }

    private fun storageOk() = Build.VERSION.SDK_INT >= 29 || checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }

    private fun general() {
        choices("Connect when this app opens", listOf("on" to "On", "off" to "Off"), if (tv.store.autoConnect) "on" else "off") { tv.store.autoConnect = it == "on"; tv.changed() }
        text("Connects to the computer this TV used last.", TypeSize.s15)
        choices("Open the screen when a computer shares", listOf("on" to "On", "off" to "Off"), if (tv.store.autoShow) "on" else "off") { tv.store.autoShow = it == "on"; tv.changed() }
        text("When a computer picks this TV in Share screen, its screen opens here. With Off, open it from Screen.", TypeSize.s15)
        heading("This TV’s name")
        text("Computers see this TV as ${tv.store.deviceName}. Change it in the TV’s Settings, under Device Preferences › About › Device name.", TypeSize.s16)
        if (Build.VERSION.SDK_INT < 29) {
            heading("Storage")
            if (storageOk()) text("Allowed. Received files go to Downloads › TwinDesk.", TypeSize.s16)
            else {
                text("Allow storage so this TV can save files it receives.", TypeSize.s16)
                row(button("Allow storage", "storage") { requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2) })
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun about() {
        val info = runCatching { packageManager.getPackageInfo(packageName, 0) }.getOrNull()
        val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toInt() else it.versionCode }
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, 0, 0, px(Space.s12)) }
        r.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams(px(88), px(88)))
        val words = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(px(Space.s20), 0, 0, 0) }
        words.addView(TextView(this).apply { text = "TwinDesk TV"; textSize = TypeSize.s26; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })
        for (line in AboutVersion.lines(info?.versionName, code)) {
            words.addView(TextView(this).apply { text = line; textSize = TypeSize.s16; setTextColor(0xFFB0B0B8.toInt()) })
        }
        r.addView(words)
        body.addView(r)
        text("A computer’s screen, sound, files, mouse and keyboard on this TV. Works with TwinDesk on Mac, Windows and Linux.", TypeSize.s16)
        heading("This TV")
        fact("Name", tv.store.deviceName)
        fact("Model", listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).joinToString(" "))
        fact("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        fact("System WebView", when { tv.webView == 0 -> "Unknown"; tv.webViewOk -> "${tv.webView}"; else -> "${tv.webView}, needs 72 or later" })
        heading("TwinDesk")
        fact("License", "GPL-3.0")
        fact("Source", "github.com/alexfoxtm/TwinDesk")
        text("Copyright © 2026 inukaasith", TypeSize.s15)
    }

    private fun screen() {
        if (needsComputer("see its screen here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) {
            text("This TV’s Android System WebView (version ${tv.webView}) is too old for ${h.name}’s screen and sound. Update Android System WebView in the Play Store, then open TwinDesk TV again. Files and the cursor work now.", TypeSize.s16)
            row(button("Open the Play Store", "webview") { openWebViewStore() })
            return
        }
        if (tv.screen.sharing) row(button("Show ${h.name}’s screen", "show") { showScreen() }, button("Stop sharing", "stop") { tv.screen.end() })
        else row(button("Show ${h.name}’s screen", "show") { showScreen() })
        val modes = listOf("mirror" to "Mirror", "extend" to "Extend").filter { it.first in tv.screen.modes }
        choices("Mode", modes, tv.screen.mode) { tv.screen.pick(it) }
        text(if (tv.screen.mode == "extend") "This TV is a second screen next to ${h.name}’s." else "This TV shows what is on ${h.name}’s screen.", TypeSize.s15)
        choices("Resolution", tv.RES.map { it.first.toString() to it.second }, tv.store.value("res", "1080")) { tv.setValue("res", it.toInt()) }
        choices("Smoothness", tv.PACE, tv.store.value("pace", "fast")) { tv.setValue("pace", it) }
        text("The same settings as Share screen on ${h.name}: a change on either one changes both.", TypeSize.s15)
    }

    private fun sound() {
        if (needsComputer("play its sound here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) { text("Sound needs a newer Android System WebView. See Screen.", TypeSize.s16); return }
        choices("Play ${h.name}’s sound here", listOf("on" to "On", "off" to "Off"), if (tv.store.sound) "on" else "off") { tv.setSound(it == "on") }
        heading("Volume")
        val r = row(
            button("−", "vol-", "Volume down") { tv.setVolume(tv.store.volume - 10) },
            TextView(this).apply { text = "${tv.store.volume}%"; textSize = TypeSize.s22; setTextColor(0xFFFFFFFF.toInt()); gravity = Gravity.CENTER; minWidth = px(90) },
            button("+", "vol+", "Volume up") { tv.setVolume(tv.store.volume + 10) },
        )
        r.tag = "volrow"
        text("Over the TV’s own volume. The computer keeps playing on its own speakers too unless you mute it there.", TypeSize.s15)
    }

    private fun files() {
        if (needsComputer("send and receive files")) return
        val h = tv.link.host ?: return
        row(button("Send files to ${h.name}", "send") { pickFiles() })
        text("Files from ${h.name} go to Downloads › TwinDesk. You can also use Share in another app and pick TwinDesk TV.", TypeSize.s15)
        heading("Recent")
        val recent = tv.files.recent.toList()
        if (recent.isEmpty()) text(tv.files.line.ifEmpty { "Nothing yet." }, TypeSize.s16)
        else {
            if (tv.files.line.endsWith("…")) text(tv.files.line, TypeSize.s16)
            for (l in recent) text(l, TypeSize.s16)
        }
    }

    private fun pairing(p: PairState) {
        when (p.phase) {
            "code" -> {
                text("Check that ${p.name} shows the same code:", TypeSize.s16)
                body.addView(TextView(this).apply { text = p.code.chunked(3).joinToString(" "); textSize = 64f /* optical: the pairing code, read from across the room */; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.MONOSPACE; setPadding(0, px(Space.s8), 0, px(Space.s12)) })
                row(button("The codes match", "match") { tv.link.confirmCode() }, button("Cancel", "cancel") { tv.link.cancelPairing() })
            }
            "failed" -> { text(p.error, TypeSize.s16); row(button("Back", "back") { tv.link.cancelPairing() }) }
            "waiting" -> { text("Waiting for ${p.name} to confirm…", TypeSize.s16); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
            else -> { text("Connecting to ${p.name}…", TypeSize.s16); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
        }
    }

    // A phone pairing with this TV (Phones.kt): the code shows here and on the phone.
    private fun phonePairing(p: Phones.PairReq) {
        when {
            p.code.isEmpty() -> { text("Pairing with ${p.name}…", TypeSize.s16); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            p.allowed -> { text("Waiting for ${p.name}: tap Pair there when the codes match.", TypeSize.s16); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            else -> {
                text("Check that ${p.name} shows the same code:", TypeSize.s16)
                body.addView(TextView(this).apply { text = p.code.chunked(3).joinToString(" "); textSize = 64f /* optical: the pairing code, read from across the room */; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.MONOSPACE; setPadding(0, px(Space.s8), 0, px(Space.s12)) })
                row(button("The codes match", "pmatch") { tv.phones.respondPair(true) }, button("Cancel", "pcancel") { tv.phones.respondPair(false) })
            }
        }
    }

    // Phones: the one connected (its trackpad), the paired ones, how to add one.
    private fun phones() {
        val ph = tv.phones
        heading("Phones")
        if (ph.connected) {
            text("${ph.name} is connected. Its trackpad moves a pointer on this TV.", TypeSize.s16)
            row(button("Disconnect ${ph.name}", "pdisc") { ph.disconnect() })
        }
        for ((pid, pname) in ph.paired().filter { it.first != ph.id || !ph.connected }) row(button("Forget $pname", "pf:$pid") { ph.forget(pid) })
        text("On a phone, open TwinDesk, then Connection › Connect with Android, and pick this TV.", TypeSize.s15)
    }

    private fun osName(os: String) = when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" }

    // ---- views ----

    private fun heading(s: String) = body.addView(TextView(this).apply {
        text = s; textSize = TypeSize.s22; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, px(Space.s20), 0, px(Space.s4))
    })

    private fun big(s: String) = body.addView(TextView(this).apply { text = s; textSize = TypeSize.s26; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })

    private fun text(s: String, size: Float) = body.addView(TextView(this).apply { text = s; textSize = size; setTextColor(0xFFD0D0D8.toInt()); setPadding(0, px(Space.s4), 0, px(Space.s4)) })

    private fun fact(label: String, value: String) {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, px(Space.s4), 0, px(Space.s4)) }
        r.addView(TextView(this).apply { text = label; textSize = TypeSize.s16; setTextColor(0xFFB0B0B8.toInt()) }, LinearLayout.LayoutParams(px(220), ViewGroup.LayoutParams.WRAP_CONTENT))
        r.addView(TextView(this).apply { text = value; textSize = TypeSize.s16; setTextColor(0xFFFFFFFF.toInt()) })
        body.addView(r)
    }

    // A heading and its options in a row; the chosen one is blue.
    private fun choices(label: String, options: List<Pair<String, String>>, chosen: String, pick: (String) -> Unit) {
        heading(label)
        row(*options.map { (id, name) -> button(name, "$label:$id") { pick(id) }.apply { isActivated = id == chosen } }.toTypedArray())
    }

    private fun row(vararg views: View): FlowRow {
        val r = FlowRow(this)
        for (v in views) r.addView(v, ViewGroup.MarginLayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, px(Space.s4), px(Space.s8), px(Space.s4)) })
        body.addView(r)
        return r
    }

    private fun button(label: String, id: String, description: String? = null, click: () -> Unit) = Button(this).apply {
        text = label
        tag = id
        description?.let { contentDescription = it }
        isAllCaps = false
        textSize = TypeSize.s16
        setTextColor(resources.getColorStateList(R.color.button_text, theme))
        setBackgroundResource(R.drawable.button)
        setPadding(px(Space.s24), px(Space.s8), px(Space.s24), px(Space.s8))
        isFocusable = true
        setOnClickListener { click() }
    }
}
