// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's screen, full screen: Mirror (the Mac's own screen) or Extend (a second screen for the
// Mac, sized to this one). The picture and the touches are viewer.html's; this activity adds a
// small bar (tap the handle at the top). A Mac uses the viewing toolbar (scale, resolution, touchpad,
// sound, rotate, screenshot) and hides the side rail. Windows and Linux keep Mirror / Extend, which
// display, Displays & desktops, previous/next desktop, keyboard, and close.
// When this Mac sends a desktop catalog, that sheet is the mirror, display, and desktop control.
// Stop, the keyboard, and Close stay on the bar. An older Mac, or a picture that is not sharing
// or not taking input, keeps Mirror, Extend, the display list, and previous/next.
package com.twindesk.android

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

class ViewerActivity : ComponentActivity() {
    private var host: WebHost? = null
    private lateinit var rail: MirrorRail
    private lateinit var fold: FoldWindow
    private var started by mutableStateOf(false)
    private var attached = false
    private var viewport: Pair<Int, Int>? = null
    private var previousSplit = false
    private var lockPage: LockPage? = null
    private var login by mutableStateOf(false)
    private val resize = Runnable {
        val h = host
        if (started && attached && h != null) Core.get(this).screen.publishViewerSize(h)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        val core = Core.get(this)
        rail = MirrorRail(this, orient = { on -> ViewerOrientation.requested(core.host?.os, on) })
        val h = WebHost(this, "viewer.html", core) { ev, data ->
            if (ev == "playing" && data != null) core.screen.playing(data.optInt("w"), data.optInt("h"))
            if (ev == "videoState" && data != null) host?.let {
                core.screen.videoState(it, data.optInt("generation"), data.optInt("session"), data.optBoolean("playing"), data.optInt("w"), data.optInt("h"))
            }
            if (ev == "videoMetrics" && data != null) host?.let {
                core.screen.videoMetrics(it, data.optInt("generation"), data.optInt("session"), data.optInt("w"), data.optInt("h"),
                    data.optInt("fps", -1), data.optInt("kbps", -1), data.optLong("dropped", -1))
            }
            if (ev == "videoDetail" && data != null) host?.let {
                core.screen.videoDetail(it, data.optInt("generation"), data.optInt("session"), data.optInt("height", -1))
            }
            if (ev.startsWith("viewer.scale.")) host?.let { core.screen.viewScaleChanged(it, ev.removePrefix("viewer.scale.")) }
        }
        host = h
        lockPage = LockPage(this, core) { h.view.post { login = false; lockPage?.close() } }
        fold = FoldWindow(this)
        h.view.addOnLayoutChangeListener { _, left, top, right, bottom, _, _, _, _ ->
            measureViewport(right - left, bottom - top)
        }
        setContent { Theme { fold.Content {
            ViewerOrientationEffect(core)
            Viewer(core, h, rail, started) { finish() }
        } } }
        rail.attach()
        rail.showEdge(core.host?.os != "mac")
    }

    override fun onStart() {
        super.onStart()
        started = true
        host?.view?.let { view -> measureViewport(view.width, view.height) }
    }

    @Composable
    private fun Viewer(core: Core, host: WebHost, rail: MirrorRail, started: Boolean, close: () -> Unit) {
        val locked = checkNotNull(lockPage)
        ViewerWithLogin(core, host, rail, started, locked, login, openLogin = {
            login = true
            locked.open()
        }, closeLogin = {
            login = false
            locked.close()
        }, close = close)
    }

    private fun measureViewport(w: Int, hpx: Int) {
        if (!started || w <= 0 || hpx <= 0) return
        val h = host ?: return
        val core = Core.get(this)
        val split = fold.splitsWindow
        val changedPane = previousSplit != split
        previousSplit = split
        // Mac Extend supports portrait. Other hosts expect a landscape virtual display.
        val next = if (core.host?.os == "mac") w to hpx else maxOf(w, hpx) to minOf(w, hpx)
        if (viewport == next && !changedPane) return
        viewport = next
        if (attached) {
            core.screen.measureViewerSize(h, next.first, next.second, paneChange = split || changedPane)
            h.view.removeCallbacks(resize)
            h.view.postDelayed(resize, 250)
        } else {
            attached = true
            core.screen.attach(h, next.first, next.second)
        }
    }

    override fun onStop() {
        android.util.Log.i("TwinDeskLock", "viewer-stopped")
        super.onStop()
        started = false
        login = false
        lockPage?.close()
        host?.view?.removeCallbacks(resize)
        host?.let { Core.get(this).screen.detach(it) }
        attached = false
        viewport = null
        previousSplit = false
    }

    override fun onDestroy() {
        lockPage?.destroy()
        lockPage = null
        host?.destroy()
        host = null
        super.onDestroy()
    }

    @Composable
    private fun ViewerOrientationEffect(core: Core) {
        val revision by core.version.collectAsState()
        LaunchedEffect(revision) {
            // A singleTask viewer is reused after the connected computer changes. Reapply the
            // rail's choice with the host rule: a lock stays locked, a Mac may be portrait,
            // and any other computer stays landscape.
            val auto = getSharedPreferences(ViewerOrientation.PREFS, android.content.Context.MODE_PRIVATE)
                .getBoolean(ViewerOrientation.AUTO, true)
            val orientation = ViewerOrientation.apply(requestedOrientation, core.host?.os, auto)
            if (requestedOrientation != orientation) requestedOrientation = orientation
        }
    }
}

@Composable
internal fun ViewerFrame(
    core: Core,
    host: WebHost,
    close: () -> Unit,
    pictureOverlay: @Composable BoxScope.() -> Unit = {},
    rail: MirrorRail,
    content: @Composable BoxScope.() -> Unit,
) {
    val v by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") v
    val s = core.screen
    // Opened because the computer started sharing: it closes when the computer stops.
    var seenOn by remember { mutableStateOf(false) }
    LaunchedEffect(s.sharing, v) {
        if (s.sharing) seenOn = true
        else if (seenOn && s.autoOpened && s.state != null) close()
    }

    val folded = LocalWindowHinge.current.value?.splitsWindow == true
    FoldLayout(Modifier.background(Color.Black).windowInsetsPadding(WindowInsets.displayCutout),
        content = {
            AndroidView(factory = { host.view.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } }, modifier = Modifier.fillMaxSize())
            pictureOverlay()
        },
        controlsModifier = Modifier.onGloballyPositioned {
            val p = it.positionInWindow()
            val left = p.x.roundToInt()
            val top = p.y.roundToInt()
            rail.alignEdge(if (folded) IntRect(left, top, left + it.size.width, top + it.size.height) else null)
        },
        controls = content,
    )
}

// Where the Mac viewer's bar sits: top centre, under the handle, 10 dp in from each side of the pane.
// Nothing else limits it: MacViewerToolbar.kt fits its one row to that width. A note under it (a
// desktop the Mac could not switch to) is as wide as the bar. Login and the other hosts use ViewerGripBar.
@Composable
internal fun BoxScope.ViewerBarOverlay(
    visible: Boolean,
    reduceMotion: Boolean,
    note: String,
    bar: @Composable () -> Unit,
) {
    AnimatedVisibility(visible,
        enter = if (reduceMotion) EnterTransition.None else fadeIn(),
        exit = if (reduceMotion) ExitTransition.None else fadeOut(),
        modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(top = 40.dp, start = 10.dp, end = 10.dp)) {
        val density = LocalDensity.current
        var barWidth by remember { mutableStateOf(Dp.Unspecified) }
        CreaseSafe(Modifier.fillMaxWidth()) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.onSizeChanged { barWidth = with(density) { it.width.toDp() } }) { bar() }
                if (note.isNotEmpty()) Text(
                    note,
                    color = Color.White,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 6.dp).widthIn(max = barWidth).fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }
    }
}

// The top grip and the toolbar it shows, for login and for the Windows and Linux viewer. They are one
// crease-safe column, so the toolbar is laid out under the grip on whichever side of a crease the
// column lands. Two sibling slots would let the later toolbar take taps on the lower half of the 48 dp grip.
@Composable
internal fun BoxScope.ViewerGripBar(
    visible: Boolean,
    reduceMotion: Boolean,
    onGrip: () -> Unit,
    bar: @Composable ColumnScope.() -> Unit,
) {
    CreaseSafe(Modifier.align(Alignment.TopCenter).fillMaxWidth()) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.padding(top = 4.dp).width(72.dp).height(foldTouchTarget(48.dp)).clickable(onClick = onGrip),
                contentAlignment = Alignment.TopCenter,
            ) {
                Box(Modifier.width(72.dp).height(18.dp).clip(RoundedCornerShape(9.dp)).background(Color(0x55FFFFFF)))
            }
            AnimatedVisibility(
                visible,
                enter = if (reduceMotion) EnterTransition.None else fadeIn(),
                exit = if (reduceMotion) ExitTransition.None else fadeOut(),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) { bar() }
            }
        }
    }
}

@Composable
internal fun BoxScope.ViewerChrome(
    core: Core,
    host: WebHost,
    rail: MirrorRail,
    started: Boolean,
    barState: MutableState<Boolean>,
    keyboard: Boolean,
    dockState: MutableState<DockModel.Visibility>,
    toggleKeyboard: () -> Unit,
    stop: () -> Unit,
    close: () -> Unit,
    moreEntries: () -> List<ViewerMenuEntry>,
    rowEntries: List<ViewerMenuEntry>,
) {
    val revision by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") revision
    var bar by barState
    var dock by dockState
    val dockOpen = dock.shown
    var autoRotate by remember { mutableStateOf(rail.autoOn) }
    var menu by remember(core.host?.id) { mutableStateOf("") }
    var action by remember { mutableStateOf(0) }
    val reduceMotion = android.provider.Settings.Global.getFloat(
        LocalContext.current.contentResolver,
        android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
        1f,
    ) == 0f
    val touchExploration = LocalContext.current.getSystemService(android.view.accessibility.AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
    val s = core.screen
    val folded = LocalWindowHinge.current.value?.splitsWindow == true
    val macViewer = core.host?.os == "mac"
    val modes = if (s.remote) s.modes else emptyList()
    LaunchedEffect(macViewer) {
        rail.showEdge(!macViewer)
        menu = ""
    }
    BackHandler(menu.isNotEmpty()) { menu = ""; action++ }
    LaunchedEffect(folded) { if (folded) bar = true }
    LaunchedEffect(bar, s.spaceNote, menu, dockOpen, action, keyboard, macViewer, s.sharing, touchExploration, folded) {
        if (!folded && bar && menu.isEmpty() && !dockOpen && s.spaceNote.isEmpty() && !keyboard &&
            (!macViewer || (s.sharing && !touchExploration))) {
            delay(4000)
            bar = false
        }
    }
    LaunchedEffect(s.spaceNote) {
        if (s.spaceNote.isNotEmpty()) bar = true
    }
    val desks = s.desktopCatalog
    // A catalog from this Mac, while it is sharing and taking input, is the Dock's (Dock.kt).
    // The bar's Displays & desktops button then opens the Dock instead of its menu.
    val dockReady = desks != null && desks.displays.isNotEmpty() && core.host?.os == "mac" && s.sharing && (s.inputOn || s.displayPicker)
    LaunchedEffect(dockOpen) { if (dockOpen) s.refreshDesktops() }
    LaunchedEffect(dockReady, s.sharing, s.remote, s.spaces) {
        if (!dockReady) dock = DockModel.Visibility()
        if ((menu == "view" && !s.sharing && !dockReady) || (menu == "display" && (dockReady || (!s.remote && !s.spaces)))) menu = ""
    }
    LaunchedEffect(dockOpen) { if (!dockOpen) action++ }
    val name = core.host?.name ?: "Mac"
    // The handle remains available when the Mac toolbar has faded. It is centred, so the hinge
    // check is the full width of the pane and the grip keeps its own size inside the clear side.
    if (macViewer && !dockOpen && (!bar || !keyboard)) {
        val label = if (bar) tr("Hide viewer controls") else tr("Show viewer controls")
        CreaseSafe(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(48.dp)) {
            Box(Modifier.width(64.dp).height(48.dp)
                .clip(RoundedCornerShape(16.dp)).semantics { contentDescription = label }
                .clickable(role = Role.Button) { bar = !bar; menu = "" }, contentAlignment = Alignment.TopCenter) {
                Box(Modifier.padding(top = 10.dp).width(34.dp).height(4.dp)
                    .clip(RoundedCornerShape(2.dp)).background(Color(0x99FFFFFF)))
            }
        }
    }
    if (macViewer) ViewerBarOverlay(bar && !dockOpen, reduceMotion, note = s.spaceNote) {
        val transport = doctorTransport(core)
        MacViewerToolbar(
            title = name,
            detail = listOfNotNull(transport, if (s.videoPlaying && s.sharing) s.lastDoctorSample?.summary()
                ?: s.decodedSize?.let { "${it.first} × ${it.second}" } else null).joinToString(" · "),
            menu = menu, onMenu = { menu = it; action++ },
            canDisplay = dockReady || modes.isNotEmpty() || (s.remote && s.displays.size > 1),
            canScale = s.sharing, scale = s.viewScale,
            canResolution = s.remote && s.sharing && core.link.connected,
            resolution = core.sync.value("res"),
            onResolution = { value -> if (core.link.connected && core.host?.os == "mac" && s.remote && s.sharing) core.sync.setValue("res", value) },
            onScale = { s.setViewScale(host, it) },
            dockReady = dockReady,
            onDock = {
                if (folded && keyboard) toggleKeyboard()
                dock = dock.toggle(android.os.SystemClock.uptimeMillis())
                menu = ""
                action++
            },
            modes = modes,
            mode = if (s.mode == "extend") "extend" else if (s.sharing) "mirror" else "",
            displays = if (s.remote) s.displays else emptyList(), displayId = s.displayId,
            spaces = s.spaces && s.sharing && s.inputOn,
            onMode = { s.pick(it) }, onDisplay = { s.pickDisplay(it) }, onSpace = { s.space(it) },
            keyboard = keyboard,
            onKeyboard = { toggleKeyboard(); action++ },
            touchpad = core.store.flag("screen.touchpad", true),
            onTouchpad = { s.setOpt("screen.touchpad", it) },
            moreEntries = moreEntries().map { entry ->
                entry.copy(action = { entry.action(); action++ })
            },
            onStop = if (s.remote && s.sharing) ({ stop() }) else null,
            onClose = { close() },
        )
    } else ViewerGripBar(bar && !dockOpen, reduceMotion, { bar = !bar }) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124))
                    .horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(name, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 8.dp).widthIn(max = 160.dp))
                // Which way the picture comes: the USB cable, or Wi-Fi.
                Text(
                    doctorTransport(core), color = Color.White, fontSize = 11.sp,
                    modifier = Modifier.padding(end = 4.dp).clip(RoundedCornerShape(6.dp))
                        .background(if (core.link.wired) Color(0xFF30D158).copy(alpha = 0.35f) else Color(0x33FFFFFF)).padding(horizontal = 6.dp, vertical = 2.dp),
                )
                if (s.remote) {
                    for (mode in if (dockReady) emptyList() else modes) {
                        val on = s.sharing && (s.mode == mode || (mode == "mirror" && s.mode == "custom" && s.displayId.isNotEmpty()))
                        val label = if (mode == "mirror") tr("Mirror") else tr("Extend")
                        if (on) FilledTonalButton(onClick = { bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(label) }
                        else TextButton(onClick = { s.pick(mode); bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(label, color = Color.White) }
                    }
                    if (s.sharing) TextButton(onClick = { stop() }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(tr("Stop"), color = Color.White) }
                }
                if (dockReady) TextButton(
                    onClick = { dock = dock.open(android.os.SystemClock.uptimeMillis()); bar = true },
                    modifier = Modifier.heightIn(min = foldTouchTarget(48.dp)),
                ) { Text(tr("Displays & desktops"), color = Color.White) }
                for (entry in rowEntries) TextButton(onClick = { entry.action(); bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) {
                    Text(entry.label, color = Color.White)
                }
                TextButton(onClick = { toggleKeyboard(); bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(if (keyboard) tr("Hide keyboard") else tr("Keyboard"), color = Color.White) }
                TextButton(onClick = { rail.screenshot(); bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(tr("Screenshot"), color = Color.White) }
                TextButton(onClick = { rail.toggleAuto(); autoRotate = rail.autoOn; bar = true }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) {
                    Text(if (autoRotate) tr("Auto-rotate on") else tr("Auto-rotate off"), color = Color.White)
                }
                TextButton(onClick = { s.end(); close() }, modifier = Modifier.heightIn(min = foldTouchTarget(48.dp))) { Text(tr("Close"), color = Color.White) }
            }
            if (s.viewing && s.videoPlaying && s.sharing) s.doctorSummary?.let {
                Text(it, color = Color(0xFFB9BDC6), fontSize = 11.sp,
                    modifier = Modifier.padding(top = 4.dp, start = 8.dp, end = 8.dp)
                        .clip(RoundedCornerShape(6.dp)).background(Color(0xE6202124))
                        .padding(horizontal = 8.dp, vertical = 4.dp))
            }

            if (!dockReady && s.remote && s.displays.size > 1) {
                Row(
                    Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).padding(horizontal = 8.dp, vertical = 2.dp),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    MacDisplayPick(s.displays, if (s.sharing && s.mode != "extend") s.displayId else "", onDark = true) { s.pickDisplay(it); bar = true }
                }
            }
        }
        if (s.spaceNote.isNotEmpty()) Text(
            s.spaceNote,
            color = Color.White,
            fontSize = 12.sp,
            modifier = Modifier.padding(top = 6.dp).fillMaxWidth()
                .clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).padding(horizontal = 12.dp, vertical = 8.dp),
        )
    }
    if (macViewer && dockReady) MacDock(
        state = dockState,
        items = DockModel.items(desks, s.pendingDisplayId, s.desktopControl, s::canSelectDisplay),
        note = s.spaceNote,
        reduceMotion = reduceMotion,
        onDisplay = s::selectDisplay,
        onDesktop = { displayId, spaceId -> s.selectDesktop(displayId, spaceId) },
    )
}

@Composable
internal fun viewerKeyboardVisible(): Boolean = WindowInsets.ime.getBottom(LocalDensity.current) > 0


internal fun viewerMoreEntries(core: Core, rail: MirrorRail): List<ViewerMenuEntry> {
    val audio = core.store.flag("screen.sound", false)
    return listOf(
        ViewerMenuEntry(tr("Sound"), audio) { core.screen.setOpt("screen.sound", !audio) },
        ViewerMenuEntry(tr("Auto-rotate"), rail.autoRotate, rail::toggleRotation),
        ViewerMenuEntry(tr("Screenshot"), false, rail::capture),
    )
}

internal fun viewerRowEntries(keyboard: Boolean, toggleKeyboard: () -> Unit, close: () -> Unit) = listOf(
    ViewerMenuEntry(if (keyboard) tr("Hide keyboard") else tr("Keyboard"), false, toggleKeyboard),
    ViewerMenuEntry(tr("Close"), false, close),
)
