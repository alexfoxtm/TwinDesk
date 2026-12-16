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
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var tv: Tv
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private lateinit var scroller: ScrollView
    private val rail = LinkedHashMap<String, Button>()
    private var tab = "overview"
    private var drawn: String? = null
    private var chrome: Chrome? = null
    private var dotState = ""
    private var shownTab = ""
    private val redraw: () -> Unit = { render() }
    private var pendingShare: List<Uri> = emptyList()
    private var pickerFor: String? = null // the computer and pairing the file picker was opened for
    private val dp get() = resources.displayMetrics.density

    private val tabs = listOf("overview" to "Overview", "connection" to "Connection", "screen" to "Screen", "sound" to "Sound", "files" to "Files", "general" to "General", "about" to "About")
    private val icons = mapOf("overview" to R.drawable.ic_overview, "connection" to R.drawable.ic_connection, "screen" to R.drawable.ic_screen, "sound" to R.drawable.ic_sound,
        "files" to R.drawable.ic_files, "general" to R.drawable.ic_general, "about" to R.drawable.ic_about)
    private lateinit var dot: View
    private lateinit var linkLine: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = Tv.get(this)
        val d = dp
        val root = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setBackgroundColor(0xFF111114.toInt()) }

        // The rail: the logo and the tabs.
        val side = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF0A0A0D.toInt())
            setPadding((24 * d).toInt(), (32 * d).toInt(), (24 * d).toInt(), (24 * d).toInt())
        }
        val brand = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        brand.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams((44 * d).toInt(), (44 * d).toInt()))
        brand.addView(TextView(this).apply { text = "TwinDesk TV"; textSize = 22f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding((12 * d).toInt(), 0, 0, 0) })
        side.addView(brand)
        // Under the title: a dot (green while connected), the computer and the ping.
        val state = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding((4 * d).toInt(), (10 * d).toInt(), 0, (24 * d).toInt()) }
        dot = View(this)
        state.addView(dot, LinearLayout.LayoutParams((10 * d).toInt(), (10 * d).toInt()))
        linkLine = TextView(this).apply { textSize = 15f; setTextColor(0xFFB0B0B8.toInt()); setPadding((10 * d).toInt(), 0, 0, 0); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }
        state.addView(linkLine)
        side.addView(state)
        for ((id, label) in tabs) {
            // OK on a tab goes into its page; a tap (a phone's trackpad, touch mode) opens it.
            val b = button(label, "tab:$id") { if (tab != id) { tab = id; render() } else firstInBody()?.requestFocus() }
            b.gravity = Gravity.CENTER_VERTICAL or Gravity.START
            b.setCompoundDrawablesRelativeWithIntrinsicBounds(icons.getValue(id), 0, 0, 0)
            b.compoundDrawablePadding = (16 * d).toInt()
            b.compoundDrawableTintList = resources.getColorStateList(R.color.button_text, theme)
            b.setOnFocusChangeListener { _, has -> if (has && tab != id) { tab = id; render() } }
            rail[id] = b
            side.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, (4 * d).toInt(), 0, (4 * d).toInt()) })
        }
        root.addView(ScrollView(this).apply {
            addView(side)
            isFillViewport = true
            setBackgroundColor(0xFF0A0A0D.toInt())
            // The tabs take the focus, not the rail itself: a focused ScrollView shows nothing and
            // OK on it does nothing (the page's scroller below is the same).
            isFocusable = false
            descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
        }, LinearLayout.LayoutParams((280 * d).toInt(), ViewGroup.LayoutParams.MATCH_PARENT))

        // The page.
        val page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((48 * d).toInt(), (32 * d).toInt(), (48 * d).toInt(), (24 * d).toInt()) }
        title = TextView(this).apply { textSize = 30f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, 0, 0, (14 * d).toInt()); A11y.heading(this) }
        status = TextView(this).apply { textSize = 16f; setTextColor(0xFFB0B0B8.toInt()); setPadding(0, (6 * d).toInt(), 0, (14 * d).toInt()) }
        page.addView(title)
        page.addView(status)
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // Not focusable itself, so a page without buttons (About) doesn't take the focus and scroll away.
        scroller = ScrollView(this).apply { addView(body); isFillViewport = true; isFocusable = false; descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS }
        page.addView(scroller, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(page, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        setContentView(root)

        // Android 7 to 9 save received files straight into Downloads: that needs the storage permission.
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2)
        }
        shared(intent)
        rail.getValue(tab).requestFocus()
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
        drawn = null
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
        if (requestCode != 1) return
        val openedFor = pickerFor
        pickerFor = null
        if (resultCode != RESULT_OK || data == null) return
        // The person may have forgotten this computer or paired another while the picker was open:
        // the files go only to the session that asked for them.
        if (!PickerOwner.maySend(openedFor, PickerOwner.key(tv.link.host), tv.link.connected)) {
            val why = tv.link.message
            Toast.makeText(this, if (why.isNotEmpty()) why else "Connect to a computer to send", Toast.LENGTH_LONG).show()
            return
        }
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
        if (ok) pickerFor = PickerOwner.key(tv.link.host)
        else Toast.makeText(this, "This TV has no file picker. Use Share in another app and pick TwinDesk TV.", Toast.LENGTH_LONG).show()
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
        val line = ChromeLine.of(p?.name, pp?.name, link.connected, ph.connected, link.state == "connecting", link.message, tv.discovery.error, h?.name, link.rttMs, ph.name)
        // An unchanged push touches no view: each line is written only when it differs. The ping is
        // such a push: it moves the link line's ms and nothing else (and the line is not announced).
        if (line != chrome) {
            chrome = line
            if (status.text.toString() != line.status) status.text = line.status
            status.visibility = if (line.status.isEmpty()) View.GONE else View.VISIBLE
            if (linkLine.text.toString() != line.link) linkLine.text = line.link
            if (dotState != line.dotState) {
                dotState = line.dotState
                dot.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(line.dot) }
                dot.contentDescription = line.dotState
            }
            A11y.announce(status, line.live)
        }
        if (shownTab != tab) {
            shownTab = tab
            for ((id, b) in rail) A11y.chosen(b, id == tab)
        }
        // Rebuilt only when something on it changed, so the focus stays where it was.
        val key = listOf(tab, link.state, link.message, p?.phase, p?.code, p?.name, p?.error, h?.id, h?.name, tv.files.line, tv.files.recent.joinToString(), InputService.running != null, tv.inputAsked,
            s.sound, s.volume, s.mode, s.value("res", "1080"), s.value("pace", "fast"), s.autoConnect, s.autoShow, storageOk(), tv.screen.sharing, tv.screen.modes, tv.screen.mode,
            tv.discovery.list().joinToString { it.id + it.name + it.invited }, s.hosts().joinToString { it.id + it.name },
            ph.connected, ph.name, pp?.name, pp?.code, pp?.allowed, ph.paired().joinToString()).joinToString("|")
        if (key == drawn) return
        drawn = key
        // Where the focus was, by identity and by place, read before the old page goes.
        val oldOrder = all().filter { it.isFocusable }.mapNotNull { it.tag as? String }
        val focused = currentFocus?.takeIf { isInBody(it) }?.let { it.tag as? String }
        val focusIndex = focused?.let { oldOrder.indexOf(it) }?.takeIf { it >= 0 } ?: 0
        if (title.tag != tab) scroller.scrollTo(0, 0)
        title.tag = tab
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
        if (link.connected && pendingShare.isNotEmpty()) { tv.files.send(pendingShare); pendingShare = emptyList() }
        // Back on the same control after a rebuild; a control the page no longer has goes to its
        // nearest neighbour, and a page with no control leaves the focus on the rail's selected tab.
        val order = all().filter { it.isFocusable }.mapNotNull { it.tag as? String }
        val want = FocusKeeper.next(focused, focusIndex, order, "tab:$tab", p?.phase == "code" || pp?.code?.isNotEmpty() == true)
        if (want != null) {
            if (want.startsWith("tab:")) rail[want.removePrefix("tab:")]?.requestFocus()
            else all().firstOrNull { it.tag == want }?.requestFocus()
        }
    }

    private fun all(): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) { if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i)) else out.add(v) }
        walk(body)
        return out
    }

    private fun firstInBody() = all().firstOrNull { it.isFocusable }

    private fun isInBody(v: View): Boolean {
        var x: View? = v
        while (x != null) { if (x === body) return true; x = x.parent as? View }
        return false
    }

    private fun needsComputer(what: String): Boolean {
        if (tv.link.connected) return false
        text("Connect to a computer to $what.", 18f)
        row(button("Go to Connection", "goconn") { rail.getValue("connection").requestFocus() })
        return true
    }

    private fun overview() {
        val h = tv.link.host
        if (!tv.link.connected || h == null) {
            text("TwinDesk TV shows a computer’s screen and plays its sound, sends files both ways and takes its mouse and keyboard.", 18f)
            val paired = tv.store.hosts()
            if (paired.isNotEmpty()) {
                heading("Your computers")
                for (c in paired) row(button("Connect to ${c.name}", "c:${c.id}") { tv.connect(c) })
            }
            row(button("Pair with a computer", "goconn") { rail.getValue("connection").requestFocus() })
            if (tv.phones.connected) { heading("Phone"); text("${tv.phones.name} is connected. Its trackpad moves a pointer on this TV.", 16f) }
            return
        }
        big(h.name)
        text(osName(h.os), 16f)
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
            text(osName(h.os), 16f)
            row(button("Disconnect", "disconnect") { tv.disconnect() })
        }
        if ((tv.link.connected && h != null) || tv.phones.connected) {
            heading("Cursor and keyboard")
            val who = listOfNotNull(h?.takeIf { tv.link.connected }?.let { "${it.name}’s mouse and keyboard" }, tv.phones.takeIf { it.connected }?.let { "${it.name}’s trackpad" }).joinToString(" and ")
            if (InputService.running != null) text(if (tv.link.connected && h != null) "On. Move the pointer past the edge of ${h.name}’s screen towards this TV, as you place it on ${h.name}." else "On. ${tv.phones.name}’s trackpad moves the pointer here.", 16f)
            else {
                text((if (tv.inputAsked && h != null) "${h.name}’s cursor came over. " else "") + "To use $who here, switch on TwinDesk TV in Accessibility.", 16f)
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
            if (tv.link.state == "failed") text(tv.link.message, 16f)
        }
        val known = tv.store.hosts()
        val others = found.filter { f -> known.none { it.id == f.id } }
        if (others.isNotEmpty() || !tv.link.connected) {
            heading(if (others.isEmpty()) "Looking for computers…" else "Pair with a computer")
            for (f in others) row(button((if (f.invited) "Pair: ${f.name} asked" else "Pair with ${f.name}") + " (${osName(f.os)})", "p:${f.id}") { tv.pair(f) })
            if (others.isEmpty()) text("Computers with TwinDesk open on this network show here.", 16f)
        }
    }

    private fun storageOk() = Build.VERSION.SDK_INT >= 29 || checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }

    private fun general() {
        choices("Connect when this app opens", listOf("on" to "On", "off" to "Off"), if (tv.store.autoConnect) "on" else "off") { tv.store.autoConnect = it == "on"; tv.changed() }
        text("Connects to the computer this TV used last.", 15f)
        choices("Open the screen when a computer shares", listOf("on" to "On", "off" to "Off"), if (tv.store.autoShow) "on" else "off") { tv.store.autoShow = it == "on"; tv.changed() }
        text("When a computer picks this TV in Share screen, its screen opens here. With Off, open it from Screen.", 15f)
        heading("This TV’s name")
        text("Computers see this TV as ${tv.store.deviceName}. Change it in the TV’s Settings, under Device Preferences › About › Device name.", 16f)
        if (Build.VERSION.SDK_INT < 29) {
            heading("Storage")
            if (storageOk()) text("Allowed. Received files go to Downloads › TwinDesk.", 16f)
            else {
                text("Allow storage so this TV can save files it receives.", 16f)
                row(button("Allow storage", "storage") { requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2) })
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun about() {
        val info = runCatching { packageManager.getPackageInfo(packageName, 0) }.getOrNull()
        val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toInt() else it.versionCode }
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, 0, 0, (12 * dp).toInt()) }
        r.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams((88 * dp).toInt(), (88 * dp).toInt()))
        val words = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((20 * dp).toInt(), 0, 0, 0) }
        words.addView(TextView(this).apply { text = "TwinDesk TV"; textSize = 26f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })
        for (line in AboutVersion.lines(info?.versionName, code)) {
            words.addView(TextView(this).apply { text = line; textSize = 16f; setTextColor(0xFFB0B0B8.toInt()) })
        }
        r.addView(words)
        body.addView(r)
        text("A computer’s screen, sound, files, mouse and keyboard on this TV. Works with TwinDesk on Mac, Windows and Linux.", 16f)
        heading("This TV")
        fact("Name", tv.store.deviceName)
        fact("Model", listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).joinToString(" "))
        fact("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        fact("System WebView", when { tv.webView == 0 -> "Unknown"; tv.webViewOk -> "${tv.webView}"; else -> "${tv.webView}, needs 72 or later" })
        heading("TwinDesk")
        fact("License", "GPL-3.0")
        fact("Source", "github.com/alexfoxtm/TwinDesk")
        text("Copyright © 2026 inukaasith", 15f)
    }

    private fun screen() {
        if (needsComputer("see its screen here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) {
            text("This TV’s Android System WebView (version ${tv.webView}) is too old for ${h.name}’s screen and sound. Update Android System WebView in the Play Store, then open TwinDesk TV again. Files and the cursor work now.", 16f)
            row(button("Open the Play Store", "webview") { openWebViewStore() })
            return
        }
        if (tv.screen.sharing) row(button("Show ${h.name}’s screen", "show") { showScreen() }, button("Stop sharing", "stop") { tv.screen.end() })
        else row(button("Show ${h.name}’s screen", "show") { showScreen() })
        val modes = listOf("mirror" to "Mirror", "extend" to "Extend").filter { it.first in tv.screen.modes }
        choices("Mode", modes, tv.screen.mode) { tv.screen.pick(it) }
        text(if (tv.screen.mode == "extend") "This TV is a second screen next to ${h.name}’s." else "This TV shows what is on ${h.name}’s screen.", 15f)
        choices("Resolution", tv.RES.map { it.first.toString() to it.second }, tv.store.value("res", "1080")) { tv.setValue("res", it.toInt()) }
        choices("Smoothness", tv.PACE, tv.store.value("pace", "fast")) { tv.setValue("pace", it) }
        text("The same settings as Share screen on ${h.name}: a change on either one changes both.", 15f)
    }

    private fun sound() {
        if (needsComputer("play its sound here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) { text("Sound needs a newer Android System WebView. See Screen.", 16f); return }
        choices("Play ${h.name}’s sound here", listOf("on" to "On", "off" to "Off"), if (tv.store.sound) "on" else "off") { tv.setSound(it == "on") }
        heading("Volume")
        val r = row(
            button("−", "vol-", "Volume down") { tv.setVolume(tv.store.volume - 10) },
            TextView(this).apply { text = "${tv.store.volume}%"; textSize = 22f; setTextColor(0xFFFFFFFF.toInt()); gravity = Gravity.CENTER; minWidth = (90 * dp).toInt() },
            button("+", "vol+", "Volume up") { tv.setVolume(tv.store.volume + 10) },
        )
        r.tag = "volrow"
        text("Over the TV’s own volume. The computer keeps playing on its own speakers too unless you mute it there.", 15f)
    }

    private fun files() {
        if (needsComputer("send and receive files")) return
        val h = tv.link.host ?: return
        row(button("Send files to ${h.name}", "send") { pickFiles() })
        text("Files from ${h.name} go to Downloads › TwinDesk. You can also use Share in another app and pick TwinDesk TV.", 15f)
        heading("Recent")
        val recent = tv.files.recent.toList()
        if (recent.isEmpty()) text(tv.files.line.ifEmpty { "Nothing yet." }, 16f)
        else {
            if (tv.files.line.endsWith("…")) text(tv.files.line, 16f)
            for (l in recent) text(l, 16f)
        }
    }

    private fun pairing(p: PairState) {
        when (p.phase) {
            "code" -> {
                text("Check that ${p.name} shows the same code:", 18f)
                body.addView(codeView(this, p.code))
                row(button("The codes match", "match") { tv.link.confirmCode() }, button("Cancel", "cancel") { tv.link.cancelPairing() })
            }
            "failed" -> { text(p.error, 18f, live = true); row(button("Back", "back") { tv.link.cancelPairing() }) }
            "waiting" -> { text("Waiting for ${p.name} to confirm…", 18f); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
            else -> { text("Connecting to ${p.name}…", 18f); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
        }
    }

    // A phone pairing with this TV (Phones.kt): the code shows here and on the phone.
    private fun phonePairing(p: Phones.PairReq) {
        when {
            p.code.isEmpty() -> { text("Pairing with ${p.name}…", 18f); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            p.allowed -> { text("Waiting for ${p.name}: tap Pair there when the codes match.", 18f); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            else -> {
                text("Check that ${p.name} shows the same code:", 18f)
                body.addView(codeView(this, p.code))
                row(button("The codes match", "pmatch") { tv.phones.respondPair(true) }, button("Cancel", "pcancel") { tv.phones.respondPair(false) })
            }
        }
    }

    // Phones: the one connected (its trackpad), the paired ones, how to add one.
    private fun phones() {
        val ph = tv.phones
        heading("Phones")
        if (ph.connected) {
            text("${ph.name} is connected. Its trackpad moves a pointer on this TV.", 16f)
            row(button("Disconnect ${ph.name}", "pdisc") { ph.disconnect() })
        }
        for ((pid, pname) in ph.paired().filter { it.first != ph.id || !ph.connected }) row(button("Forget $pname", "pf:$pid") { ph.forget(pid) })
        text("On a phone, open TwinDesk, then Connection › Connect with Android, and pick this TV.", 15f)
    }

    private fun osName(os: String) = when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" }

    // ---- views ----

    private fun heading(s: String) = body.addView(TextView(this).apply {
        text = s; textSize = 20f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, (22 * dp).toInt(), 0, 8)
        A11y.heading(this)
    })

    private fun big(s: String) = body.addView(TextView(this).apply {
        text = s; textSize = 26f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD
        A11y.heading(this)
    })

    private fun text(s: String, size: Float, live: Boolean = false) = body.addView(TextView(this).apply {
        text = s; textSize = size; setTextColor(0xFFD0D0D8.toInt()); setPadding(0, 6, 0, 10)
        if (live) A11y.announce(this, true)
    })

    private fun fact(label: String, value: String) {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, (4 * dp).toInt(), 0, (4 * dp).toInt()) }
        r.addView(TextView(this).apply { text = label; textSize = 17f; setTextColor(0xFFB0B0B8.toInt()) }, LinearLayout.LayoutParams((220 * dp).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT))
        r.addView(TextView(this).apply { text = value; textSize = 17f; setTextColor(0xFFFFFFFF.toInt()) })
        body.addView(r)
    }

    // A heading and its options in a row; the chosen one is blue, and says it is chosen.
    private fun choices(label: String, options: List<Pair<String, String>>, chosen: String, pick: (String) -> Unit) {
        heading(label)
        row(*options.map { (id, name) -> button(name, "$label:$id") { pick(id) }.apply { A11y.chosen(this, id == chosen) } }.toTypedArray())
    }

    private fun row(vararg views: View): LinearLayout {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val m = (8 * dp).toInt()
        for (v in views) r.addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, m / 2, m, m / 2) })
        body.addView(r)
        return r
    }

    private fun button(label: String, id: String, description: String? = null, click: () -> Unit) = Button(this).apply {
        text = label
        tag = id
        description?.let { contentDescription = it }
        isAllCaps = false
        textSize = 18f
        setTextColor(resources.getColorStateList(R.color.button_text, theme))
        setBackgroundResource(R.drawable.button)
        setPadding((22 * dp).toInt(), (10 * dp).toInt(), (22 * dp).toInt(), (10 * dp).toInt())
        isFocusable = true
        setOnClickListener { click() }
    }
}
