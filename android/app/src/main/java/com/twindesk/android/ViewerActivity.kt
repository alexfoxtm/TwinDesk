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

import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import org.json.JSONObject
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
    private var volumePercent by mutableStateOf<Int?>(null)
    private val volume = ComputerVolume()
    private var volumeSession: Any? = null
    private var volumeReport: JSONObject? = null
    private val hideVolumeBanner = Runnable {
        volume.clearTarget()
        volumePercent = null
    }
    private val sendVolume = Runnable {
        val core = Core.get(this)
        if (lifecycle.currentState == Lifecycle.State.RESUMED && readComputerVolume(core) != null) {
            flushVolume(core)
        }
    }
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
        rail = MirrorRail(this, orient = { on ->
            ViewerOrientation.requested(core.host?.os, on,
                getSharedPreferences(ViewerOrientation.PREFS, android.content.Context.MODE_PRIVATE)
                    .getInt(ViewerOrientation.LOCKED, 0))
        })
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
            ViewerConnectionEffect(core)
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

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val direction = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> 1
            KeyEvent.KEYCODE_VOLUME_DOWN -> -1
            else -> return super.dispatchKeyEvent(event)
        }
        if (lifecycle.currentState != Lifecycle.State.RESUMED) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP) {
            return volume.keyUp(direction, event.downTime) || super.dispatchKeyEvent(event)
        }
        if (event.action != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event)

        val core = Core.get(this)
        val level = readComputerVolume(core)
        if (!volume.keyDown(direction, event.downTime, event.repeatCount > 0, level, SystemClock.uptimeMillis())) {
            return super.dispatchKeyEvent(event)
        }
        if (level != null) {
            volumePercent = volume.target?.let { (it * 100).roundToInt() }
            window.decorView.removeCallbacks(hideVolumeBanner)
            window.decorView.postDelayed(hideVolumeBanner, 1_600L)
            flushVolume(core)
        }
        return true
    }

    private fun readComputerVolume(core: Core): Double? {
        val connected = core.host != null
        val session = if (connected) core.link.sessionMarker() else null
        if (volumeSession !== session) {
            volumeSession = session
            volumeReport = null
            window.decorView.removeCallbacks(hideVolumeBanner)
            hideVolumeBanner.run()
        }
        val computer = core.dev.computer
        val level = computer?.optDouble("volume", -1.0)
        val can = computer?.optJSONObject("can")?.optBoolean("volume", level != null && level >= 0)
        val reported = reportedComputerVolume(connected, level, can)
        if (computer !== volumeReport || reported == null) {
            volumeReport = computer
            volume.report(reported)
            if (volume.pendingSendAt == null) window.decorView.removeCallbacks(sendVolume)
        }
        return reported
    }

    private fun flushVolume(core: Core) {
        val decor = window.decorView
        val now = SystemClock.uptimeMillis()
        decor.removeCallbacks(sendVolume)
        if (volumeSession !== core.link.sessionMarker()) return
        volume.takeSend(now)?.let { core.dev.ask("volume", "level" to it) }
        volume.pendingSendAt?.let { decor.postDelayed(sendVolume, it - now) }
    }

    override fun onPause() {
        window.decorView.removeCallbacks(sendVolume)
        window.decorView.removeCallbacks(hideVolumeBanner)
        hideVolumeBanner.run()
        volume.clearKeys()
        super.onPause()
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
        }, pictureOverlay = {
            volumePercent?.let { percent ->
                Text(
                    "${tr("Volume")} $percent%",
                    color = Color.White,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(Space.s12)
                        .background(Color(0xE6202124), MaterialTheme.shapes.large)
                        .padding(horizontal = Space.s12, vertical = Space.s8),
                )
            }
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
    private fun ViewerConnectionEffect(core: Core) {
        val revision by core.version.collectAsState()
        LaunchedEffect(revision, LocalConfiguration.current.smallestScreenWidthDp) {
            readComputerVolume(core)
            // A singleTask viewer is reused after the connected computer changes. Reapply the
            // rail's choice with the host rule: a lock stays on the picture it was taken on (a
            // fold may have changed the window's rotation since), a Mac may be portrait, and
            // any other computer stays landscape.
            val prefs = getSharedPreferences(ViewerOrientation.PREFS, android.content.Context.MODE_PRIVATE)
            val auto = prefs.getBoolean(ViewerOrientation.AUTO, true)
            val orientation = ViewerOrientation.apply(requestedOrientation, core.host?.os, auto,
                prefs.getInt(ViewerOrientation.LOCKED, 0))
            // Auto on is the computer's hold, dropped on the inner screen; Auto off is the person's
            // own lock, kept on every screen.
            if (auto) OrientationPolicy.hold(this@ViewerActivity, orientation)
            else OrientationPolicy.user(this@ViewerActivity, orientation)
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

    FoldLayout(Modifier.background(ViewerBackdrop).windowInsetsPadding(FullScreenInsets),
        content = {
            AndroidView(factory = { host.view.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } }, modifier = Modifier.fillMaxSize())
            pictureOverlay()
        },
        controlsModifier = Modifier.onGloballyPositioned {
            val p = it.positionInWindow()
            val left = p.x.roundToInt()
            val top = p.y.roundToInt()
            // The rail's handle sits inside the padded controls pane, not under the cutout.
            rail.alignEdge(IntRect(left, top, left + it.size.width, top + it.size.height))
        },
        controls = content,
    )
}

// Where the viewer's bar sits: top centre, under the handle. Nothing here limits the Mac viewer's bar but
// the pane, 8 dp in from each side: MacViewerToolbar.kt fits its one row to that width. A note under it
// (a desktop the Mac could not switch to) is as wide as the bar.
@Composable
internal fun BoxScope.ViewerBarOverlay(
    visible: Boolean,
    macViewer: Boolean,
    reduceMotion: Boolean,
    note: String,
    bar: @Composable () -> Unit,
) {
    AnimatedVisibility(visible,
        enter = if (reduceMotion) EnterTransition.None else fadeIn(),
        exit = if (reduceMotion) ExitTransition.None else fadeOut(),
        modifier = Modifier.align(Alignment.TopCenter).padding(top = if (macViewer) Space.s40 else 28.dp,
            start = if (macViewer) Space.s8 else 0.dp, end = if (macViewer) Space.s8 else 0.dp)) {
        val density = LocalDensity.current
        var barWidth by remember { mutableStateOf(Dp.Unspecified) }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (macViewer) Box(Modifier.onSizeChanged { barWidth = with(density) { it.width.toDp() } }) { bar() } else bar()
            if (note.isNotEmpty()) Text(
                note,
                color = Color.White,
                fontSize = TypeSize.s12,
                modifier = Modifier.padding(top = Space.s8).widthIn(max = if (macViewer) barWidth else Dp.Unspecified).fillMaxWidth()
                    .clip(MaterialTheme.shapes.large).background(Color(0xE6202124)).padding(horizontal = Space.s12, vertical = Space.s8),
            )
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
    dockShield: DockShield,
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
    val motionReduced = reduceMotion()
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
    // The apps row follows the Dock's visibility, this composition's disposal and the viewer's
    // lifecycle: the client keeps its own eligibility and invalidates independently of this.
    val dockApps = s.dockApps
    val lifecycleOwner = LocalLifecycleOwner.current
    val openNow by rememberUpdatedState(dockOpen)
    // The Apps row is only offered, and only acts, while this viewer is the resumed one: a pause
    // behind a translucent activity clears it synchronously instead of waiting for a stop.
    var resumed by remember(lifecycleOwner) {
        mutableStateOf(lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
    }
    // A pause and a resume can both arrive before the next frame. Counting resumes gives the
    // effect below a key that changed even when it reads the same resumed value it had before,
    // so an immediate return re-evaluates the row (one fresh list) instead of staying hidden
    // until some other key moves.
    var resumes by remember(lifecycleOwner) { mutableStateOf(0) }
    val resumedNow by rememberUpdatedState(resumed)
    DisposableEffect(lifecycleOwner, dockApps) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> { resumed = true; resumes++ }
                Lifecycle.Event.ON_PAUSE -> { resumed = false; dockApps.hide() }
                Lifecycle.Event.ON_START -> if (openNow && resumed) dockApps.show()
                Lifecycle.Event.ON_STOP -> dockApps.hide()
                else -> {}
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            dockApps.hide()
        }
    }
    // Visibility comes from the state, not from recomposition: a close delivered between two
    // frames withdraws the row at once, and each opening gets a fresh client identity.
    var appsFit by remember { mutableStateOf(false) }
    // Keyed to the holder too: the login surface replaces the visibility state, and a collector
    // left on the old one would never see the new pane close.
    LaunchedEffect(dockApps, dock) {
        snapshotFlow { dock.shown }.collect { shown ->
            if (!shown) { dockApps.hide(); appsFit = false }
        }
    }
    // Eligibility can arrive while the Dock is already open, and the measured height decides
    // whether the row can be shown at all: show() is idempotent while open and lists once for this
    // opening, so an ordinary redraw never retries a request. The resume count makes a pause and
    // resume that coalesce before a frame re-evaluate this instead of leaving the row hidden.
    LaunchedEffect(dockOpen, resumed, resumes, dockApps, dockApps.available, appsFit) {
        if (dockOpen && resumed && appsFit) dockApps.show() else dockApps.hide()
    }
    LaunchedEffect(dockReady, s.sharing, s.remote, s.spaces) {
        if (!dockReady) { dock = DockModel.Visibility(); dockApps.hide(); appsFit = false }
        if ((menu == "view" && !s.sharing && !dockReady) || (menu == "display" && (dockReady || (!s.remote && !s.spaces)))) menu = ""
    }
    LaunchedEffect(dockOpen) { if (!dockOpen) action++ }
    val name = core.host?.name ?: "Mac"
    // The handle remains available when the Mac toolbar has faded.
    if (macViewer && !dockOpen && (!bar || !keyboard)) {
        val label = if (bar) tr("Hide viewer controls") else tr("Show viewer controls")
        Box(Modifier.align(Alignment.TopCenter).width(64.dp).height(48.dp)
            .clip(MaterialTheme.shapes.large).semantics { contentDescription = label }
            .clickable(role = Role.Button) { bar = !bar; menu = "" }, contentAlignment = Alignment.TopCenter) {
            Box(Modifier.padding(top = Space.s12).width(34.dp).height(4.dp)
                .clip(CircleShape).background(Color(0x99FFFFFF)))
        }
    }
    if (!macViewer) Box(
        Modifier.align(Alignment.TopCenter).padding(top = Space.s4).width(72.dp).height(18.dp)
            .clip(CircleShape).background(Color(0x55FFFFFF)).clickable { bar = !bar },
    )
    ViewerBarOverlay(bar && !dockOpen, macViewer, motionReduced, note = s.spaceNote) {
        if (macViewer) {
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
                onRow = ViewerQuickTools.allowed(core.store::flag),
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
        } else Column(Modifier.fillMaxWidth().padding(horizontal = Space.s8), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(
                Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color(0xE6202124))
                    .horizontalScroll(rememberScrollState()).padding(horizontal = Space.s8, vertical = Space.s4),
                horizontalArrangement = Arrangement.spacedBy(Space.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(name, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = Space.s8).widthIn(max = 160.dp))
                // Which way the picture comes: the USB cable, or Wi-Fi.
                Text(
                    doctorTransport(core), color = Color.White, fontSize = TypeSize.s11,
                    modifier = Modifier.padding(end = Space.s4).clip(MaterialTheme.shapes.small)
                        .background(if (core.link.wired) Color(0xFF30D158).copy(alpha = 0.35f) else Color(0x33FFFFFF)).padding(horizontal = Space.s8, vertical = Space.s2),
                )
                if (s.remote) {
                    for (mode in if (dockReady) emptyList() else modes) {
                        val on = s.sharing && (s.mode == mode || (mode == "mirror" && s.mode == "custom" && s.displayId.isNotEmpty()))
                        val label = if (mode == "mirror") tr("Mirror") else tr("Extend")
                        if (on) FilledTonalButton(onClick = { bar = true }) { Text(label) }
                        else TextButton(onClick = { s.pick(mode); bar = true }) { Text(label, color = Color.White) }
                    }
                    if (s.sharing) TextButton(onClick = { stop() }) { Text(tr("Stop"), color = Color.White) }
                }
                if (dockReady) TextButton(
                    onClick = { dock = dock.open(android.os.SystemClock.uptimeMillis()); bar = true },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(tr("Displays & desktops"), color = Color.White) }
                for (entry in rowEntries) TextButton(onClick = { entry.action(); bar = true }) {
                    Text(entry.label, color = Color.White)
                }
                TextButton(onClick = { toggleKeyboard(); bar = true }) { Text(if (keyboard) tr("Hide keyboard") else tr("Keyboard"), color = Color.White) }
                TextButton(onClick = { rail.screenshot(); bar = true }) { Text(tr("Screenshot"), color = Color.White) }
                TextButton(onClick = { rail.toggleAuto(); autoRotate = rail.autoOn; bar = true }) {
                    Text(if (autoRotate) tr("Auto-rotate on") else tr("Auto-rotate off"), color = Color.White)
                }
                TextButton(onClick = { s.end(); close() }) { Text(tr("Close"), color = Color.White) }
            }
            if (s.viewing && s.videoPlaying && s.sharing) s.doctorSummary?.let {
                Text(it, color = Color(0xFFB9BDC6), fontSize = TypeSize.s11,
                    modifier = Modifier.padding(top = Space.s4, start = Space.s8, end = Space.s8)
                        .clip(MaterialTheme.shapes.small).background(Color(0xE6202124))
                        .padding(horizontal = Space.s8, vertical = Space.s4))
            }

            if (!dockReady && s.remote && s.displays.size > 1) {
                Row(
                    Modifier.padding(top = Space.s8).fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color(0xE6202124)).padding(horizontal = Space.s8, vertical = Space.s2),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    MacDisplayPick(s.displays, if (s.sharing && s.mode != "extend") s.displayId else "", onDark = true) { s.pickDisplay(it); bar = true }
                }
            }
        }
    }
    if (macViewer && dockReady) MacDock(
        state = dockState,
        shield = dockShield,
        items = DockModel.items(desks, s.pendingDisplayId, s.desktopControl, s::canSelectDisplay),
        note = s.spaceNote,
        reduceMotion = motionReduced,
        onDisplay = s::selectDisplay,
        onDesktop = { displayId, spaceId -> s.selectDesktop(displayId, spaceId) },
        apps = if (resumed && dockApps.available) dockApps.rows else emptyList(),
        onApp = { app -> if (resumedNow) dockApps.activate(app) else false },
        onHide = { dockApps.hide(); appsFit = false },
        onAppsFit = { appsFit = it },
    )
}

// A floating IME can be visible without occupying the bottom inset.
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
internal fun viewerKeyboardVisible(): Boolean = if (Build.VERSION.SDK_INT >= 30) WindowInsets.isImeVisible
    else WindowInsets.ime.getBottom(LocalDensity.current) > 0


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
