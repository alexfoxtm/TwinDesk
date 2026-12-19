// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's window. Aurora (shared/aurora-shell.css) is the shell: a sidebar on a tablet and on a
// book fold, tabs along the bottom on a phone and on a tabletop fold, device cards on Overview and
// Connection, and the command for search. Each page stays a heading over its own cards. The
// building blocks are in Ui.kt.
package com.twindesk.android

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.BorderStroke
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.luminance
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.structuralEqualityPolicy
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

class MainActivity : ComponentActivity() {
    private var resumed = mutableStateOf(0)
    private val focusGains = mutableStateOf(0)
    private var widgetEntry = false
    private var widgetConnect: MacWidget.Request? = null
    private var widgetConnectWait: Job? = null
    private var enteredForeground = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        widgetEntry = intent?.action == MacWidget.DISPATCH_CONNECT
        if (widgetEntry) {
            widgetConnect = MacWidget.takeConnect(intent)
            if (widgetConnect == null) {
                val restored = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
                if (!restored) {
                    finish()
                    return
                }
                // Android may restore the task's original intent after the one-use ticket is gone.
                widgetEntry = false
                setIntent(Intent(Intent.ACTION_MAIN).setComponent(componentName))
            }
        }
        if (!widgetEntry) TwinService.start(this)
        val fold = FoldWindow(this)
        setContent { Theme { fold.Content {
            App(Core.get(this@MainActivity), resumed.value, focusGains)
        } } }
        openTab.value = intent?.getStringExtra("tab")
        if (intent?.getBooleanExtra("update", false) == true) Core.get(this).updates.installNow() // the update notification
    }

    // A notification opened a page (the computer's media: Media).
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == MacWidget.DISPATCH_CONNECT) {
            val request = MacWidget.takeConnect(intent) ?: return
            widgetEntry = true
            widgetConnect = request
            if (enteredForeground) dispatchWidgetConnect(Core.get(this))
            return
        }
        widgetEntry = false
        widgetConnect = null
        widgetConnectWait?.cancel()
        setIntent(intent)
        intent.getStringExtra("tab")?.let { openTab.value = it }
        if (intent.getBooleanExtra("update", false)) Core.get(this).updates.installNow()
    }

    override fun onResume() {
        super.onResume()
        if (isFinishing) return
        val request = widgetConnect
        if (request != null && MacWidget.saved(this, Core.running()?.store ?: Store(this), request) == null) {
            widgetConnect = null
            if (intent.action == MacWidget.DISPATCH_CONNECT) {
                finish()
                return
            }
        }
        if (intent.action == MacWidget.DISPATCH_CONNECT) setIntent(Intent(Intent.ACTION_MAIN).setComponent(componentName))
        shown = true
        enteredForeground = true
        resumed.value++ // permissions may have changed in Settings
        val core = Core.get(this)
        core.foreground(reconnect = !widgetEntry)
        if (widgetConnect != null) dispatchWidgetConnect(core)
        Core.get(this).adb.check() // back from Settings: is wireless debugging on now?
        core.photos.permsChanged() // photo backup stops if photo or location access changed in Settings
        Core.get(this).hub.let { if (it.callsOn || it.messagesOn || it.mediaOn || it.filesOn) it.permsChanged() }
        Core.get(this).taskAlerts.linkChanged()
        Core.get(this).laptopPower.linkChanged()
        Core.get(this).share.let { if (it.on && it.serving != it.allowed) it.core.bg.execute { it.sync() } } // All files access just allowed (or taken away)
        Core.get(this).folderSync.foreground() // a folder pass runs only while the window is shown
        Core.get(this).unlock.opened() // opened from "is locked": the Unlock asks at once
    }

    private fun dispatchWidgetConnect(core: Core) {
        val request = widgetConnect ?: return
        widgetConnect = null
        widgetConnectWait?.cancel()
        if (MacWidget.saved(this, core.store, request) == null) return
        val result = core.connectFromWidget(request)
        // A valid widget tap also opens TwinDesk. Keep the usual service running even when its
        // specific attempt cannot connect, or a foreground network wait is cancelled.
        TwinService.start(this)
        if (result == MacWidget.ConnectResult.WAITING_FOR_NETWORK) {
            widgetConnectWait = lifecycleScope.launch {
                withTimeoutOrNull(10_000) {
                    core.version.first { core.connectFromWidget(request) != MacWidget.ConnectResult.WAITING_FOR_NETWORK }
                }
            }
        }
    }

    override fun onPause() {
        super.onPause()
        widgetConnectWait?.cancel()
        widgetEntry = false
        if (!enteredForeground) return
        enteredForeground = false
        shown = false
        // A Check waiting while the app goes away is dropped: its result must not land unseen.
        Core.get(this).link.dismissRoundTripCheck()
        Core.get(this).background()
        Core.get(this).folderSync.background() // the file on its way stops; the grant waits for the resume
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) focusGains.value++
        // In front: Android lets us read the clipboard now.
        if (hasFocus && !widgetEntry && !isFinishing) Core.get(this).let { if (it.sync.get("clipboard", "out")) it.clip.sendCurrent(false); it.peer.clipNow() }
    }

    companion object {
        @Volatile var shown = false // on screen: Android lets us open a prompt (Hub.ask)
        val openTab = mutableStateOf<String?>(null) // a page to open (Tab's name), from a notification
    }
}

private fun grad(a: Long, b: Long) = listOf(Color(a), Color(b))

// The pages, with the Mac's tile colours and groups.
internal enum class Tab(val title: String, val icon: ImageVector, val colors: List<Color>, val group: String) {
    // Overview: the computer itself, only while connected; Connection: pairing, Nearby, the link.
    Overview("Overview", Ico.overview, grad(0xFF8E8E93, 0xFF636366), ""),
    Connection("Connection", Ico.link, grad(0xFF5AC8FA, 0xFF0A84FF), ""),
    // On the computer, from this phone (Hub.kt): their settings here.
    Calls("Calls", Ico.call, grad(0xFF5EE07A, 0xFF30B94D), "Phone"),
    Messages("Messages", Ico.message, grad(0xFF5EE07A, 0xFF30B94D), "Phone"),
    Photos("Photos", Ico.photo, grad(0xFFFFD60A, 0xFFFF9F0A), "Phone"),
    FileAccess("File access", Ico.folder, grad(0xFF64D2FF, 0xFF0A84FF), "Phone"),
    Screen("Screen", Ico.display, grad(0xFF5AC8FA, 0xFF0A84FF), "Display"),
    Cursor("Mouse", Ico.cursor, grad(0xFFFFB340, 0xFFFF9500), "Input"),
    Keyboard("Keyboard", Ico.keyboard, grad(0xFFD1D1D6, 0xFF8E8E93), "Input"),
    Remote("Remote", Ico.remote, grad(0xFFBF5AF2, 0xFF8944AB), "Input"),
    Deck("Deck", Ico.deck, grad(0xFFBF5AF2, 0xFF5E5CE6), "Input"), // only while the computer offers it (Deck.kt)
    Clipboard("Clipboard", Ico.clipboard, grad(0xFF64D2FF, 0xFF30B0C7), "Share"),
    Notifications("Notifications", Ico.bell, grad(0xFFFF6961, 0xFFFF3B30), "Share"),
    Files("Files", Ico.files, grad(0xFF64D2FF, 0xFF0A84FF), "Share"),
    Rezume("ReZume", Ico.rezume, grad(0xFF64D2FF, 0xFF0A84FF), "Share"),
    Drop("Drop", Ico.message, grad(0xFFFFCC00, 0xFFFF9500), "Share"), // one conversation with every device (Drop.kt)
    Activity("Activity", Ico.activity, grad(0xFFBF5AF2, 0xFF5E5CE6), "Share"), // clipboard, notifications, files, newest first (ActivityPage.kt); a module
    Sound("Sound", Ico.audio, grad(0xFFFF6482, 0xFFFF2D55), "More"),
    Media("Media", Ico.media, grad(0xFFFF6482, 0xFFBF5AF2), "More"),
    Camera("Camera", Ico.camera, grad(0xFFBF5AF2, 0xFF8944AB), "More"),
    General("General", Ico.general, grad(0xFFAEAEB2, 0xFF636366), "bottom"),
    About("About", Ico.about, grad(0xFF64D2FF, 0xFF0A84FF), "bottom"),
}

// Another phone holds the session (Peer.kt; one at a time, so no computer): the pages are that
// phone's, and only those both phones can do (its caps in peer.info), as a computer's pages adapt to a phone.
private fun peerMode(core: Core) = core.host == null && core.peer.connected
private fun peerShown(core: Core, t: Tab): Boolean {
    val p = core.peer
    val mine = p.myCaps()
    return when (t) {
        Tab.Overview, Tab.Connection, Tab.General, Tab.About -> true
        Tab.Screen -> p.can("screen")
        Tab.Clipboard -> p.can("clip")
        Tab.Notifications -> p.can("notifs")
        Tab.Files -> p.can("files")
        Tab.Messages -> p.can("messages") || "messages" in mine
        Tab.Photos -> p.can("photos") || "photos" in mine
        Tab.FileAccess -> p.can("fs") || "fs" in mine
        Tab.Sound -> p.can("sound")
        Tab.Activity -> p.can("clip") || p.can("notifs") || p.can("files")
        Tab.Remote -> p.can("trackpad") // a TwinDesk TV: its trackpad (PeerUi TvPad)
        else -> false // Calls, Mouse, Keyboard, Remote, ReZume, Media, Camera: a computer's
    }
}

// The pages in the person's order (Arrange.kt), General and About last.
private fun ordered(core: Core): List<Tab> =
    NavOrder.sort(core.store, Tab.entries.filter { it.group != "bottom" }) { it.name.lowercase() } + Tab.entries.filter { it.group == "bottom" }

// The bottom bar, four pages and More: Overview first while connected, Connection second; before that Connection first.
// Arranged: the first pages shown, as many as chosen.
private fun bottom(core: Core): List<Tab> = NavOrder.load(core.store)?.let { s -> ordered(core).filter { it.group != "bottom" && shown(core, it) }.take(s.bar) } ?: when {
    core.host != null -> listOf(Tab.Overview, Tab.Connection, Tab.Screen, Tab.Files)
    peerMode(core) -> listOf(Tab.Overview, Tab.Connection, Tab.Remote, Tab.Screen, Tab.Files).filter { peerShown(core, it) }.take(4)
    else -> listOf(Tab.Connection, Tab.Screen, Tab.Files, Tab.Clipboard)
}
// M3: a bottom bar shows at most five destinations, and More is one of them.
internal const val BOTTOM_BAR_MAX = 5
internal fun barPages(pages: List<Tab>, more: Boolean): List<Tab> = pages.take(BOTTOM_BAR_MAX - if (more) 1 else 0)

// The app's start page: the connected computer's Overview, else Connection (where pairing is).
internal fun startTab(connected: Boolean): Tab = if (connected) Tab.Overview else Tab.Connection

// Back from anywhere but the start page returns there; from the start page it leaves the app.
internal fun backToStart(current: Tab, more: Boolean, start: Tab): Boolean = more || current != start

// Overview only while connected (elsewhere, Connection shows); with a phone, only what it can do.
private fun shown(core: Core, t: Tab) = core.moduleOn(t.name.lowercase()) && // General › Modules (Modules.kt)
    (t != Tab.Deck || (core.host != null && core.deck.offered)) && // the computer has the Deck on
    if (peerMode(core)) peerShown(core, t) else t != Tab.Overview || core.host != null

// The sidebar's green dot: the page's feature is on.
private fun isOn(core: Core, t: Tab): Boolean = if (peerMode(core)) when (t) {
    Tab.Connection -> true
    Tab.Clipboard -> core.peer.clipOn
    Tab.Notifications -> core.peer.notifsOn
    Tab.Files -> core.peer.busyLine != null
    Tab.Sound -> core.peer.shareSound || core.peer.screenSound
    else -> false
} else isOnPc(core, t)

private fun isOnPc(core: Core, t: Tab): Boolean = when (t) {
    Tab.Screen -> core.screen.viewing
    Tab.Cursor -> core.kvm.linked && core.sync.get("cursor", "in")
    Tab.Keyboard -> core.sync.value("keyboard") == "true"
    Tab.Remote -> core.remote.active
    Tab.Clipboard -> core.sync.get("clipboard", "in") || core.sync.get("clipboard", "out")
    Tab.Notifications -> core.sync.get("notifs", "in") || core.sync.get("notifs", "out")
    Tab.Sound -> core.sync.get("audio", "in") || core.sync.get("audio", "out")
    Tab.Media -> core.pcMedia.now?.playing == true
    Tab.Camera -> core.adb.camera.on
    Tab.Rezume -> core.rezume.on
    Tab.Drop -> core.drop.on
    Tab.Calls -> core.hub.callsOn
    Tab.Messages -> core.hub.messagesOn
    Tab.Photos -> core.hub.mediaOn
    Tab.FileAccess -> core.hub.filesOn
    else -> false
} && core.host != null

private fun them(core: Core) = core.host?.name ?: core.hosts().firstOrNull()?.name ?: tr("the computer")

// Pages that can't work over Bluetooth and don't move the session onto Wi-Fi by themselves
// (sound streams over the network; the computer's Photos): shown as they are while the session
// is on Bluetooth, saying so, with Connect with Wi-Fi Direct (WifiGate).
private fun wifiOnly(core: Core, t: Tab) = (t == Tab.Sound || t == Tab.Photos) && core.host != null && core.link.ble

internal data class AppShell(
    val connected: Boolean,
    val peerMode: Boolean,
    val tabs: List<Tab>,
    val adbOff: Boolean,
    val ble: Boolean,
    val debugHost: String,
    val ringing: Boolean,
    val hostName: String?,
    val invite: Found?,
    val pair: PairState?,
    val listener: Boolean,
    val accessibility: Boolean,
)

internal fun appShellState(version: State<Int>, read: () -> AppShell) =
    derivedStateOf(structuralEqualityPolicy()) {
        version.value
        read()
    }

@Composable
private fun CoreUpdates(core: Core, content: @Composable (Int) -> Unit) {
    val version by core.version.collectAsState()
    content(version)
}

@Composable
internal fun App(core: Core, resumed: Int, focusGains: State<Int>) {
    val version = core.version.collectAsState()
    val shell by remember(core, version) {
        appShellState(version) {
            AppShell(
                core.host != null || core.peer.connected, peerMode(core), Tab.entries.filter { shown(core, it) },
                core.adb.off, core.link.ble, if (core.adb.off) them(core) else "",
                core.dev.ringing, core.host?.name, core.invite, core.link.pair,
                NotifListener.running != null, InputService.running != null,
            )
        }
    }
    var tab by rememberSaveable { mutableStateOf(Tab.Connection) }
    // Connected (to a computer or a phone): its Overview (from Connection); not connected: Connection in its place.
    val connected = shell.connected
    var wasConnected by rememberSaveable { mutableStateOf(false) }
    if (connected && !wasConnected && tab == Tab.Connection) tab = Tab.Overview
    wasConnected = connected
    if (!connected && tab == Tab.Overview) tab = Tab.Connection
    if (tab !in shell.tabs) tab = startTab(connected) // a page the other device can't do
    @Suppress("UNUSED_EXPRESSION") NavOrder.version.intValue // redraw when arranged
    val BOTTOM = bottom(core).filter { core.moduleOn(it.name.lowercase()) } // General › Modules
    var more by rememberSaveable { mutableStateOf(false) }
    MainActivity.openTab.value?.let { name ->
        Tab.entries.firstOrNull { it.name == name }?.takeIf { shown(core, it) }?.let { tab = it; more = false }
        MainActivity.openTab.value = null
    }
    val hinge = LocalWindowHinge.current.value
    val windowClass = LocalWindowClass.current
    // A book fold gives the controls pane a full-height side, so the sidebar lives there. A tabletop
    // fold keeps the bottom bar in the lower pane. Width, not the device model, decides the rest.
    val sideNav = shellNav(windowClass, hinge) == ShellNav.Sidebar
    val book = sideNav && hinge?.splitsWindow == true && hinge.vertical
    val showDock = windowClass.width != WidthClass.Compact
    val pageState = rememberSaveableStateHolder()
    // Ask once when wireless debugging turns off, unless this device opted out of the reminder.
    var adbAsked by rememberSaveable { mutableStateOf(false) }
    if (!shell.adbOff) adbAsked = false
    if (shell.adbOff && !adbAsked && !shell.ble && !core.store.flag("adb.noAsk", false)) {
        val name = shell.debugHost
        FoldAlertDialog(
            onDismissRequest = { adbAsked = true },
            containerColor = pal.card,
            title = { Text(tr("Turn on wireless debugging"), color = pal.text) },
            text = {
                Text(
                    tr("{name} uses it to show this screen, control this {device} with its mouse and keyboard, and play sound. ", "name" to name, "device" to "phone") +
                        tr("Some phones (MIUI, HyperOS) turn it off after a network change, screen lock or restart.\n\n") +
                        tr("Developer options will open. Turn on USB debugging and Wireless debugging, then return to TwinDesk."),
                    color = pal.muted,
                )
            },
            confirmButton = { TextButton(onClick = { adbAsked = true; core.adb.openSettings() }) { Text(tr("Open Settings"), color = pal.accent) } },
            dismissButton = {
                FlowRow(horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = {
                        core.store.setFlag("adb.noAsk", true)
                        adbAsked = true
                    }) { Text(tr("Don’t ask again"), color = pal.muted) }
                    TextButton(onClick = { adbAsked = true }) { Text(tr("Not now"), color = pal.muted) }
                }
            },
        )
    }

    // Another device rang this phone (its Overview › Ring): Stop over whatever page is open, not
    // only on the notification and the Connection page.
    if (shell.ringing) {
        val who = shell.hostName ?: tr("Your computer")
        FoldAlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("Ringing"), color = pal.text) },
            text = { Text(tr("{name} is ringing this phone.", "name" to who), color = pal.muted) },
            confirmButton = { TextButton(onClick = { core.dev.stopRing() }) { Text(tr("Stop"), color = pal.bad) } },
        )
    }

    // A computer wants to pair, or its code is up: over whatever page is open, not only the
    // notification and the Overview.
    shell.invite?.let { inv ->
        FoldAlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("{name} wants to pair", "name" to inv.name), color = pal.text) },
            text = { Text(tr("Tap Pair to pair this {device} with {name}. You’ll confirm that both devices show the same code.", "device" to "phone", "name" to inv.name), color = pal.muted) },
            confirmButton = { TextButton(onClick = { core.pair(inv) }) { Text(tr("Pair"), color = pal.accent) } },
            dismissButton = { TextButton(onClick = { core.dismissInvite() }) { Text(tr("Not now"), color = pal.muted) } },
        )
    }
    shell.pair?.takeIf { it.phase == "code" && !it.wired && !it.qr }?.let { p ->
        FoldAlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("Pair with {name}?", "name" to p.name), color = pal.text) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(tr("Check that {name} shows the same code.", "name" to p.name), color = pal.muted)
                    Text("${p.code.take(3)} ${p.code.drop(3)}", fontSize = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = pal.text)
                }
            },
            confirmButton = { TextButton(onClick = { core.link.confirmCode() }) { Text(tr("Codes match"), color = pal.accent) } },
            dismissButton = { TextButton(onClick = { core.link.cancelPairing() }) { Text(tr("Cancel"), color = pal.muted) } },
        )
    }

    CoreUpdates(core) { PeerDialogs(core, it) } // another phone (Connect with Android): asks to connect, or its pairing code

    // Setup first while something needed isn't allowed (Skip for now remembers what was skipped).
    val ctx = LocalContext.current
    var setupDone by rememberSaveable { mutableStateOf(false) }
    if (!setupDone) {
        var permissionResult by remember { mutableStateOf(0) }
        val debuggingChanges = setupDebuggingChanges(ctx)
        if (SetupGate(
            focusGains = focusGains,
            inputs = { visible, tick, focus ->
                setupPermissionInputs(
                    resumed, permissionResult,
                    if (visible) NotifListener.running != null else shell.listener,
                    if (visible) InputService.running != null else shell.accessibility,
                    debuggingChanges, I18n.lang, focus, tick, version, visible,
                )
            },
            readItems = { SetupCheck.items(ctx, core) },
            shouldShow = { SetupCheck.shouldShow(core, it) },
        ) { items ->
            FoldLayout(content = { SetupScreen(core, ctx, items, { permissionResult++ }) { setupDone = true } })
        }) return
    }
    // The wireless debugging guide when opened from General › Setup / Cursor (Overview has it as a card).
    if (Guide.open.value) return FoldLayout(content = { CoreUpdates(core) { WirelessGuide(core, ctx, it + resumed) } })

    if (NavOrder.open.value) {
        val items = ordered(core).filter { it.group != "bottom" && core.moduleOn(it.name.lowercase()) }
            .map { ArrangeItem(it.name.lowercase(), tr(it.title), it.icon, it.colors) }
        ArrangeDialog(core.store, items, NavOrder.load(core.store)?.bar ?: BOTTOM.size) { NavOrder.open.value = false }
    }
    // A history's own view (History.kt): from its page or an Overview shortcut.
    History.view.value?.let { what -> return FoldLayout(content = { CoreUpdates(core) { HistoryScreen(core, it, what) } }) }
    val go = { t: Tab, m: Boolean -> tab = t; more = m }
    if (Search.open.value) return FoldLayout(content = {
        CoreUpdates(core) { revision ->
            @Suppress("UNUSED_EXPRESSION") revision
            SearchScreen(Tab.entries.filter { shown(core, it) }.map { it.name to it.title }, core.unlock.settingsAvailable) { name ->
                Tab.entries.firstOrNull { it.name == name }?.takeIf { shown(core, it) }?.let { go(it, false) }
            }
        }
    })
    // Back goes to the start page, then leaves the app: it does not walk the tab history.
    val start = startTab(connected)
    androidx.activity.compose.BackHandler(enabled = backToStart(tab, more, start)) {
        more = false
        tab = start
    }
    FoldLayout(
        Modifier.background(pal.content).auroraCanvas(pal.text.luminance() > 0.5f).safeDrawingPadding(),
        flatControls = if (sideNav) FlatControls.Start else FlatControls.Bottom,
        content = {
            Column(Modifier.fillMaxSize()) {
                CoreUpdates(core) { version ->
                    @Suppress("UNUSED_EXPRESSION") version
                    AuroraTopBar(
                        peer = linkStatus(core),
                        live = core.host != null || (core.host == null && core.peer.connected),
                        waiting = core.host == null && !core.peer.connected && (core.link.pair != null || core.link.state == "connecting"),
                    )
                }
                // An expanded window caps the page column so rows don't stretch across 1000+ dp.
                val capPage = windowClass.width == WidthClass.Expanded && !windowClass.compactHeight
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = if (capPage) Alignment.TopCenter else Alignment.TopStart) {
                    pageState.SaveableStateProvider(if (more) "more" else tab.name) {
                        val pageModifier = if (capPage) Modifier.widthIn(max = 840.dp).fillMaxSize() else Modifier.fillMaxSize()
                        if (more) CoreUpdates(core) { version -> MoreList(core, version, BOTTOM, pageModifier) { go(it, false) } }
                        else Page(core, resumed, tab, pageModifier) { if (shown(core, it)) go(it, false) }
                    }
                }
                if (showDock) AuroraCommandBar(
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth(),
                    onClick = { Search.open.value = true },
                ) {
                    Icon(Ico.search, null, tint = pal.text, modifier = Modifier.size(17.dp))
                    Text(tr("Search settings and features"), color = pal.text, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                }
            }
        },
        controls = {
            if (sideNav) {
                CoreUpdates(core) { Sidebar(core, it, tab, book) { go(it, false) } }
            } else {
                val active by remember(core, version) { derivedStateOf(structuralEqualityPolicy()) { version.value; Tab.entries.filter { isOn(core, it) }.toSet() } }
                val bar = barPages(BOTTOM, more = true)
                Box(Modifier.align(Alignment.BottomCenter)) {
                    PhoneBottomChrome(buildList {
                        for (t in bar) add(BottomDest(
                            if (t == Tab.Connection) tr("Connect") else tr(t.title),
                            t.icon, !more && tab == t, t in active,
                        ) { go(t, false) })
                        add(BottomDest(tr("More"), Ico.more, more || tab !in bar, false) { go(tab, true) })
                    }, search = if (NavOrder.searchButton(core.store)) {
                        {
                            AuroraCommandBar(Modifier.size(48.dp), onClick = { Search.open.value = true }) {
                                Icon(Ico.search, tr("Search"), tint = pal.text, modifier = Modifier.size(17.dp))
                            }
                        }
                    } else null)
                }
            }
        },
    )
}

private fun navLabel(core: Core, t: Tab) =
    if (t == Tab.Drop && core.drop.unread() > 0) "${tr(t.title)} ${core.drop.unread()}" else tr(t.title)

// The top of the sidebar: the mark and the name. The connection sits in the top bar.
@Composable
private fun Identity(logo: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Logo(logo)
        Text("TwinDesk", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = pal.text, modifier = Modifier.padding(start = 9.dp))
    }
}

@Composable
private fun Sidebar(core: Core, v: Int, tab: Tab, fillWidth: Boolean, go: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val wash = Color(0x138A5CFF)
    Column(
        Modifier.then(if (fillWidth) Modifier.fillMaxWidth() else Modifier.width(AuroraSide)).fillMaxHeight()
            .background(pal.panel)
            .drawBehind {
                drawRect(Brush.verticalGradient(0f to Color.Transparent, 0.4f to Color.Transparent, 1f to wash))
            }
            .padding(horizontal = 10.dp, vertical = 12.dp),
    ) {
        Box(Modifier.padding(start = 4.dp, bottom = 12.dp)) { Identity(40) }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Devices(core, v) { go(Tab.Overview) }
            var group: String? = null
            val custom = NavOrder.load(core.store) != null // arranged: no groups' gaps
            for (t in ordered(core).filter { shown(core, it) }) {
                val g = if (custom && t.group != "bottom") "" else t.group
                if (g == "bottom" && group != "bottom") Box(Modifier.padding(horizontal = 8.dp, vertical = 8.dp).fillMaxWidth().height(1.dp).background(pal.edge))
                else if (g.isNotEmpty() && g != group) AuroraSectionLabel(tr(g))
                group = g
                NavItem(t.icon, t.colors, navLabel(core, t), tab == t, isOn(core, t)) { go(t) }
            }
        }
        AuroraThisPhone(core.store.deviceName, Modifier.padding(top = 8.dp))
    }
}

// The same devices as Overview. A tap resolves the id again, then runs that device's own action.
@Composable
private fun Devices(core: Core, v: Int, open: () -> Unit) {
    AuroraDeviceColumn(core, v, open)
}

@Composable
private fun MoreList(core: Core, v: Int, BOTTOM: List<Tab>, modifier: Modifier, go: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp)) {
        PageHead(tr("More"), "")
        SearchField() // Search.kt
        MacCard {
            ordered(core).filter { it !in BOTTOM && shown(core, it) }.forEachIndexed { i, t ->
                Column {
                    if (i > 0) Box(Modifier.padding(start = 44.dp).fillMaxWidth().height(1.dp).background(pal.line))
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { go(t) }.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(t.icon, null, tint = pal.text, modifier = Modifier.size(18.dp))
                        Text(navLabel(core, t), color = pal.text, fontSize = 16.sp, modifier = Modifier.padding(start = 12.dp).weight(1f))
                        if (wifiOnly(core, t)) Text(tr("Wi-Fi Direct"), color = pal.muted, fontSize = 12.sp)
                        if (isOn(core, t)) Dot(pal.good, 7)
                        Text("›", color = pal.faint, fontSize = 20.sp, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun Page(core: Core, resumed: Int, tab: Tab, modifier: Modifier, openTab: (Tab) -> Unit) {
    val v by core.version.collectAsState()
    if (tab == Tab.Drop && !peerMode(core)) {
        Column(modifier.fillMaxHeight().padding(horizontal = 24.dp, vertical = 20.dp)) {
            Column(Modifier.widthIn(max = 820.dp).weight(1f)) { DropPage(core, v) }
        }
        return
    }
    Column(modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 20.dp)) {
        Column(Modifier.widthIn(max = 820.dp)) {
            if (peerMode(core) && tab != Tab.Connection && tab != Tab.General && tab != Tab.About && tab != Tab.Activity) PeerPage(core, v, tab.name)
            else when (tab) {
                Tab.Overview -> OverviewPage(core, v, connection = false, openTab = openTab)
                Tab.Connection -> OverviewPage(core, v, connection = true, openTab = openTab)
                Tab.Calls -> CallsPage(core, v)
                Tab.Messages -> MessagesPage(core, v)
                Tab.Photos -> PhotosPage(core, v)
                Tab.FileAccess -> FileAccessPage(core, v)
                Tab.Screen -> ScreenPage(core, v)
                Tab.Cursor -> CursorPage(core, v)
                Tab.Keyboard -> KeyboardPage(core, v)
                Tab.Remote -> RemotePage(core, v)
                Tab.Deck -> DeckPage(core, v)
                Tab.Clipboard -> ClipboardPage(core, v)
                Tab.Notifications -> NotificationsPage(core, v + resumed)
                Tab.Files -> FilesPage(core, v)
                Tab.Rezume -> RezumePage(core, v)
                Tab.Drop -> Unit // the conversation scrolls independently above
                Tab.Activity -> ActivityPage(core, v)
                Tab.Sound -> SoundPage(core, v)
                Tab.Media -> MediaPage(core, v)
                Tab.Camera -> CameraPage(core, v)
                Tab.General -> GeneralPage(core, v + resumed)
                Tab.About -> AboutPage(core, v)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

// The buttons in a row: Material 3's own sizes and colours, so the theme's scheme decides them.

@Composable
private fun Primary(label: String, onClick: () -> Unit) = Button(onClick = onClick) { Text(label, maxLines = 1) }

@Composable
private fun Secondary(label: String, color: Color = pal.text, onClick: () -> Unit) =
    FilledTonalButton(onClick = onClick) {
        Text(label, maxLines = 1, color = if (color == pal.text) Color.Unspecified else color)
    }

@Composable
private fun NotConnected(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    Note(tr("Not connected. Connect to {name} from the Connection page.", "name" to them(core)), "warn")
}

// ---- Overview ----

@Composable
// One page, two halves: Connection (pairing, the link, Nearby, Switch to, Bluetooth, Scan QR code)
// and Overview (the link, the computer's controls, every feature's switches; only while connected).
private fun OverviewPage(core: Core, v: Int, connection: Boolean, openTab: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val link = core.link
    val host = core.host
    val me = core.store.deviceName
    val ip = remember(v) { core.adb.address() } // this phone's Wi-Fi address, for pairing by address on the computer
    if (connection) PageHead(tr("Connection"), listOf(me, ip).filter { it.isNotEmpty() }.joinToString(" · "))
    else PageHead(tr("Overview"), "")

    // The computer rang this phone: Stop here too (and on its notification).
    if (core.dev.ringing) Row(
        Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(12.dp)).background(pal.bad.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(tr("{name} is ringing this phone", "name" to (host?.name ?: tr("Your computer"))), color = pal.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
        FilledTonalButton(
            onClick = { core.dev.stopRing() },
            colors = ButtonDefaults.filledTonalButtonColors(
                containerColor = MaterialTheme.colorScheme.errorContainer,
                contentColor = MaterialTheme.colorScheme.onErrorContainer,
            ),
        ) { Text(tr("Stop")) }
    }
    if (connection) core.invite?.let { inv ->
        Note(tr("{name} wants to pair with this {device}.", "name" to inv.name, "device" to "phone"))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 16.dp)) {
            Primary(tr("Pair")) { core.pair(inv) }
            Secondary(tr("Not now")) { core.dismissInvite() }
        }
    }
    if (connection) link.pair?.let { p ->
        SettingsGroup(tr("Pairing with {name}", "name" to p.name)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when (p.phase) {
                    "code", "waiting" -> if (p.wired || p.qr) {
                        Text(if (p.qr) tr("Click Allow on {name}.", "name" to p.name) else tr("On the USB cable. Click Allow on {name}.", "name" to p.name), color = pal.text)
                        Secondary(tr("Cancel")) { link.cancelPairing() }
                    } else {
                        Text(tr("Check that {name} shows the same code.", "name" to p.name), color = pal.text)
                        Text("${p.code.take(3)} ${p.code.drop(3)}", fontSize = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = pal.text)
                        if (p.phase == "code") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Primary(tr("Codes match")) { link.confirmCode() }
                            Secondary(tr("Cancel")) { link.cancelPairing() }
                        } else Text(tr("Waiting for Allow on {name}…", "name" to p.name), color = pal.muted)
                    }
                    "failed" -> {
                        Text(p.error, color = pal.bad)
                        Secondary("OK") { link.cancelPairing() }
                    }
                    else -> {
                        Text(if (p.ble) tr("Connecting over Bluetooth…") else tr("Connecting…"), color = pal.muted)
                        Secondary(tr("Cancel")) { link.cancelPairing() }
                    }
                }
            }
        }
    }

    val hasSession = host != null || core.peer.connected
    if (hasSession) {
        SettingsGroup { SessionSummary(core, v, showScreen = !connection) }
    } else if (core.returning != null || link.state == "connecting" || link.message.isNotEmpty()) {
        SettingsGroup {
            val pending = core.returning
            SettingsRow(
                pending?.name ?: link.host?.name ?: tr("Connection"),
                when {
                    pending != null -> tr("Reconnecting…")
                    link.state == "connecting" -> tr("Connecting…")
                    else -> link.message
                },
                first = true,
            ) { if (pending != null) Secondary(tr("Disconnect")) { core.disconnect() } }
        }
    }

    // On the cable and not in the live LAN scan: unplugging loses this computer until the same Wi-Fi.
    // A scan that is not running (USB cable only stops it) must not warn; an empty list is both cases.
    // Discovery.lanBlocked must not warn either: Android is refusing the packets, and LanBlockedNote
    // below is the message for that state.
    if (connection && host != null && showUsbWifiHint(link.wired, core.discovery.running, host.id, core.discovery.list().map { it.id }, core.discovery.lanBlocked)) {
        SettingsGroup {
            SettingsRow(
                tr("Not found on Wi-Fi yet"),
                tr("Unplugging the cable loses {name} until you join the same Wi-Fi as {name}.", "name" to host.name),
                first = true,
            )
        }
    }

    // Android blocks TwinDesk from the network: say so and how to allow it, wherever Overview shows.
    if (core.discovery.lanBlocked) LanBlockedNote()

    if (!connection && host != null) {
        WorkspaceColumns({
            TilesCard(core)
            MeshCard(core, v)
        }, {
            UnlockCard(core, host.name)
            VideoHandoffCard(core)
            ComputerCard(core, host.name)
        })
        AuroraDeviceGrid(core, v, onConnection = false, openOverview = { openTab(Tab.Overview) }, openConnection = { openTab(Tab.Connection) })
    }

    // The other paired computers, while connected: Switch (Take over when nearby) lets this one go and connects that one.
    if (connection && host != null) {
        val others = core.hosts().filter { it.id != host.id }
        if (others.isNotEmpty()) SettingsGroup(tr("Switch to")) {
            others.forEachIndexed { i, h ->
                val near = core.isNear(h.id)
                SettingsRow(h.name, if (near && !core.discovery.found.containsKey(h.id)) tr("Paired · Nearby over Bluetooth") else if (near) tr("Paired · Nearby") else tr("Paired · Not nearby"), i == 0) {
                    Secondary(if (near) tr("Take over") else tr("Switch")) { core.switchTo(h) }
                }
            }
        }
        SettingsGroup { BleSwitch(core, tr("Allow Nearby devices permission in General"), first = true) }
    }

    if (connection && host == null) {
        var address by rememberSaveable { mutableStateOf("") }
        WorkspaceColumns({ NearbyComputers(core, v) }, { PairComputer(core, address) { address = it } })
    }

    if (connection) {
        AuroraDeviceGrid(core, v, onConnection = true, openOverview = { openTab(Tab.Overview) }, openConnection = { openTab(Tab.Connection) })
        WorkspaceColumns({
            EmbeddedNetworkCard(core, v, connection = true)
            SettingsGroup {
                SettingsSwitchRow(
                    tr("USB cable only"),
                    if (core.cableOnly) tr("Only the USB cable is used. Wi-Fi, Bluetooth, Wi-Fi Direct, Tailscale and TwinDesk Network stay suspended.")
                    else tr("Wi-Fi, Bluetooth and TwinDesk Network can connect as well."),
                    core.cableOnly,
                    first = true,
                ) { core.cableOnly = it }
            }
        }, {
            ConnectionDoctorCard(core, v, openTab)
            AndroidSection(core, v)
        })
    }
}

@Composable
private fun WorkspaceColumns(leading: @Composable () -> Unit, trailing: @Composable () -> Unit) {
    Layout(modifier = Modifier.fillMaxWidth(), content = {
        Column { leading() }
        Column { trailing() }
    }) { children, constraints ->
        val width = constraints.maxWidth
        val sideBySide = width >= 570.dp.roundToPx() && fontScale <= 1.3f
        val gap = if (sideBySide) 16.dp.roundToPx() else 0
        val aWidth = if (sideBySide) (width - gap) / 2 else width
        val bWidth = if (sideBySide) width - gap - aWidth else width
        val a = children[0].measure(Constraints.fixedWidth(aWidth))
        val b = children[1].measure(Constraints.fixedWidth(bWidth))
        val height = if (sideBySide) maxOf(a.height, b.height) else a.height + b.height
        layout(width, height) {
            a.placeRelative(0, 0)
            b.placeRelative(if (sideBySide) aWidth + gap else 0, if (sideBySide) 0 else a.height)
        }
    }
}

@Composable
private fun NearbyComputers(core: Core, version: Int) {
    @Suppress("UNUSED_EXPRESSION") version
    val link = core.link
    var looking by remember { mutableStateOf(false) }
    LaunchedEffect(looking) { if (looking) { kotlinx.coroutines.delay(1500); looking = false } }
    SettingsGroup(tr("Nearby"), action = {
        TextButton(onClick = { looking = true; Thread { runCatching { core.discovery.probe() } }.start() }, enabled = !looking) {
            Text(if (looking) tr("Looking…") else tr("Refresh"), color = pal.accent, fontSize = 14.sp)
        }
    }) {
        val hosts = core.hosts()
        val nearby = core.nearby().filter { f -> hosts.none { it.id == f.id } }
        if (core.peer.connected) SettingsRow(tr("Connected to {name}", "name" to core.peer.peerName), tr("Connecting to a computer ends the session with {name}", "name" to core.peer.peerName), true)
        var first = !core.peer.connected
        for (h in hosts) {
            val near = core.isNear(h.id)
            SettingsRow(h.name, if (link.state == "connecting" && link.host?.id == h.id) tr("Connecting…") else if (near && !core.discovery.found.containsKey(h.id)) tr("Paired · Nearby over Bluetooth") else if (near) tr("Paired · Nearby") else tr("Paired · Not nearby"), first) {
                Secondary(tr("Forget"), pal.muted) { core.forget(h.id) }
                // Nearby: Take over (a phone's hello takes the computer from whoever has it).
                if (near) Primary(tr("Take over")) { core.connect(h) }
                else FilledTonalButton(onClick = { core.connect(h) }) { Text(tr("Connect")) }
            }
            first = false
        }
        for (f in nearby) {
            SettingsRow(f.name, "${if (f.os == "mac") "Mac" else if (f.os == "linux") "Linux" else "PC"} · ${if (f.address.startsWith("ble:") || f.address.startsWith("blp:")) tr("Bluetooth") else f.address}", first) { Secondary(tr("Pair")) { core.pair(f) } }
            first = false
        }
        if (hosts.isEmpty() && nearby.isEmpty()) {
            SettingsRow(tr("Looking for computers…"), if (core.bleOn && core.ble.allowed()) tr("Open TwinDesk on your computer. Use the same Wi-Fi network, or turn on Bluetooth.") else tr("Open TwinDesk on your computer, on the same Wi-Fi network"), first)
        }
        BleSwitch(core, tr("Allow Nearby devices permission in General"))
    }
}

@Composable
private fun PairComputer(core: Core, address: String, onAddress: (String) -> Unit) {
    val context = LocalContext.current
    SettingsGroup(tr("Pair a computer"), action = {
        TextButton(onClick = { scanQr(context) }, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(tr("Scan QR code"), color = pal.accent)
        }
    }) {
        SettingsRow(tr("Scan a QR code"), tr("On your computer, open Connection › Pair a phone with a QR code"), first = true)
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(address, onAddress, label = { Text(tr("Pair by address")) }, placeholder = { Text("192.168.1.20", color = pal.muted) }, singleLine = true, modifier = Modifier.weight(1f),
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = pal.text), shape = RoundedCornerShape(8.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
                TextButton(onClick = { core.pairAddress(address.trim()) }, enabled = address.isNotBlank(), modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(tr("Pair"))
                }
            }
        }
    }
}

@Composable
private fun EmbeddedNetworkCard(core: Core, version: Int, connection: Boolean = false) {
    @Suppress("UNUSED_EXPRESSION") version
    val network = core.embeddedNetwork
    val status = network.status
    val context = LocalContext.current
    val label = when (status.state) {
        "starting" -> tr("Starting…")
        "needsLogin" -> tr("Sign in to Tailscale")
        "needsApproval" -> tr("Waiting for Tailscale device approval")
        "running" -> tr("Signed in")
        "stopping" -> tr("Stopping…")
        "error" -> tr("TwinDesk Network couldn’t start or stopped responding")
        else -> if (status.logoutPending) tr("Signed out on this {device}. Tailscale couldn’t confirm removal.", "device" to "phone")
            else tr("Stopped")
    }
    SettingsGroup(tr("TwinDesk Network")) {
        SettingsRow(label, first = true) {
            if (!core.cableOnly) when (status.state) {
                "stopped", "error" -> Primary(tr("Start")) { network.start(false) }
                "needsLogin" -> Primary(tr("Sign in")) { network.start(true) }
            }
            if (status.state != "stopping") MoreMenu(tr("Network account")) { dismiss ->
                if (connection && status.state == "running") DropdownMenuItem(
                    text = {
                        Column {
                            Text(tr("Pair a Mac"))
                            Text(tr("Scan the TwinDesk Network pairing code shown on the Mac."), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                        }
                    },
                    onClick = { dismiss(); scanQr(context) },
                )
                if (status.state != "stopped") DropdownMenuItem(
                    text = { Text(tr("Stop")) },
                    onClick = { dismiss(); core.stopEmbedded(signOut = false) },
                )
                DropdownMenuItem(
                    text = { Text(tr("Sign out")) },
                    onClick = { dismiss(); core.stopEmbedded(signOut = true) },
                )
            }
        }
        if (connection && status.state == "running") {
            val pairs = core.hosts().filter { it.os == "mac" && !core.link.isNetemPeer(it) }
            for (host in pairs) {
                val online = host.embeddedNode in status.peers
                val current = core.link.embedded && core.link.host?.sameEmbeddedPair(host) == true
                val hint = when {
                    current && core.link.connected -> tr("Connected")
                    current && core.link.state == "connecting" -> tr("Connecting…")
                    online -> tr("Online")
                    host.embeddedNode == null -> tr("Paired")
                    else -> tr("Offline")
                }
                val kind = when {
                    current && core.link.connected -> "good"
                    online -> "good"
                    host.embeddedNode == null -> "muted"
                    else -> "muted"
                }
                SettingsRow(host.name) {
                    StatusChip(hint, kind)
                    if (!current && core.canConnectEmbedded(host)) FilledTonalButton(onClick = { core.connectEmbedded(host) }) { Text(tr("Connect")) }
                }
            }
        }
    }
}

// Discovery.lanBlocked: Android refuses TwinDesk's packets to the network. On Android 17 that is local
// network protection. The runtime Nearby devices grant does not lift it while targetSdk is 36, so this
// opens the app's own permission page. The existing grant action stays when the network is reachable.
@Composable
private fun LanBlockedNote() {
    val ctx = LocalContext.current
    Note(tr("Android is blocking TwinDesk from your Wi-Fi network, so computers only find this {device} over Bluetooth. In Permissions, set Nearby devices to Allow.", "device" to "phone"), "warn")
    Row(Modifier.padding(bottom = 14.dp)) {
        Primary(tr("Open permissions")) {
            runCatching {
                ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }
}

@Composable
private fun ConnectionDoctorCard(core: Core, version: Int, openTab: (Tab) -> Unit) {
    var expanded by rememberSaveable { mutableStateOf(false) } // the open section survives a fold
    SettingsGroup {
        SettingsRow(tr("Connection Doctor"), first = true) {
            Secondary(if (expanded) tr("Hide") else tr("Show")) { expanded = !expanded }
        }
        if (expanded) ConnectionDoctorDetails(core, version, openTab)
    }
}

@Composable
private fun ConnectionDoctorDetails(core: Core, version: Int, openTab: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") version
    val link = core.link
    val selected = if (link.pair == null) link.host?.let { current -> core.hosts().find { it.id == current.id && it.fp == current.fp } } else null
    val close = selected?.let(link::doctorClose)
    val status = when {
        link.pair != null -> tr("Pairing…")
        link.connected -> tr("Connected")
        link.state == "connecting" -> tr("Connecting…")
        link.state == "failed" -> tr("Connection failed")
        core.returning != null -> tr("Reconnecting…")
        else -> tr("Not connected")
    }
    val reason = when (close?.reason) {
        ConnectionCloseReason.LOCAL -> tr("Disconnected here")
        ConnectionCloseReason.INTERRUPTED -> tr("Connection interrupted")
        ConnectionCloseReason.ASLEEP -> tr("Computer asleep")
        ConnectionCloseReason.REPLACED -> tr("Another device took over")
        ConnectionCloseReason.RELEASED -> tr("Computer ended the connection")
        ConnectionCloseReason.BAD_PAIRING -> tr("Pairing no longer accepted")
        ConnectionCloseReason.IDENTITY -> tr("Identity could not be verified")
        ConnectionCloseReason.VERSION -> tr("Different app version")
        ConnectionCloseReason.PAUSED -> tr("Reconnect paused")
        null -> tr("No connection event recorded")
    }
    SettingsRow(tr("Pairing"), selected?.let { tr("Paired · {name}", "name" to it.name) } ?: tr("No computer selected"))
    SettingsRow(tr("Connection"), status)
    if (link.connected) {
        SettingsRow(tr("Transport"), doctorTransport(core))
        val route = link.currentTrustedRoute()
        val check = link.roundTripCheck
        val view by check.view.collectAsState()
        val canCheck = route != null && link.accepts(route) && isComputer(core.host?.os)
        val roundTrip = when (view.phase) {
            RoundTripCheck.Phase.WAITING -> tr("Checking…")
            RoundTripCheck.Phase.MEASURED -> view.ms?.let { "$it ms" } ?: tr("No reply measured yet")
            RoundTripCheck.Phase.FAILED -> if (view.failure == RoundTripCheck.Failure.SEND) tr("Couldn’t send")
                else tr("No reply within {seconds} seconds", "seconds" to (ROUND_TRIP_CHECK_MS / 1000))
            RoundTripCheck.Phase.IDLE -> link.rttMs?.let { "$it ms" } ?: tr("No reply measured yet")
        }
        // The same ping/pong the heartbeat uses, on this exact socket: one Check at a time. Leaving
        // the card drops a waiting one; a paused app drops it too (MainActivity.onPause).
        DisposableEffect(Unit) { onDispose { link.dismissRoundTripCheck() } }
        SettingsRow(tr("Round-trip time"), roundTrip) {
            if (view.phase == RoundTripCheck.Phase.WAITING) CircularProgressIndicator(Modifier.size(18.dp), color = pal.accent, strokeWidth = 2.dp)
            else if (canCheck) Secondary(tr("Check now")) { link.checkRoundTrip(route) }
        }
    }
    if (selected != null) {
        val stamp = close?.let { android.text.format.DateFormat.getTimeFormat(LocalContext.current).format(java.util.Date(it.at)) }
        SettingsRow(tr("Last connection event"), listOfNotNull(reason, stamp).joinToString(" · "))
    }
    SettingsRow(if (core.screen.viewing && core.screen.videoPlaying) tr("Stream") else tr("Last stream"),
        core.screen.doctorSummary ?: tr("No stream measured on this connection"))
    ConnectionFeatureRows(core) { page ->
        val tab = when (page) {
            "screen" -> Tab.Screen
            "files" -> Tab.Files
            "messages" -> Tab.Messages
            else -> return@ConnectionFeatureRows
        }
        openTab(tab)
    }
}

// These columns and the shortcut strip compose offscreen items too. Count only
// controls touching the clipped viewport in a focused, resumed window.
@Composable
internal fun Modifier.overviewControl(dev: DevCtl): Modifier {
    val window = LocalWindowInfo.current
    val view = LocalView.current
    var visible by remember { mutableStateOf(false) }
    if (visible && window.isWindowFocused) {
        val session = dev.overviewSession
        LifecycleResumeEffect(session, view) {
            val stop = dev.observeOverview {
                session === dev.overviewSession && visible && window.isWindowFocused &&
                    view.isShown && view.windowVisibility == android.view.View.VISIBLE
            }
            onPauseOrDispose { stop() }
        }
    }
    return onGloballyPositioned { visible = !it.boundsInWindow().isEmpty }
}

// The connected computer's controls, when it has them (an older TwinDesk says nothing: no card).
@Composable
internal fun ComputerCard(core: Core, name: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val c = core.dev.computer ?: return
    // Which TwinDesk the computer runs (its dev.state's app; none: older than 2.5): red when older than this one.
    val theirs = c.optJSONObject("app")?.optString("v").orEmpty()
    val older = theirs.isEmpty() || Updates.compare(theirs, BuildConfig.VERSION_NAME) < 0
    if (older) Note(if (theirs.isEmpty()) tr("{name} has an older version of TwinDesk. Update it to use all features.", "name" to name)
        else tr("{name} has TwinDesk {theirs} and this phone has {version}. Update TwinDesk on {name} to use all features.", "name" to name, "theirs" to theirs, "version" to BuildConfig.VERSION_NAME), "warn")
    val can = c.optJSONObject("can") ?: return
    if (can.length() == 0) return
    MacCard(name, Modifier.overviewControl(core.dev)) {
        MacRow("TwinDesk", tr("On {name}", "name" to name), true) { Text(theirs.ifEmpty { tr("Older") }, color = if (older) pal.bad else pal.muted, fontSize = 14.sp) }
        // A laptop's battery (its dev.state, shared/devlocal.js); a desktop sends none.
        val batt = c.optInt("battery", -1)
        if (batt in 0..100) MacRow(batteryText(batt, c.optBoolean("charging")), tr("On {name}", "name" to name))
        val ringing = c.optBoolean("ringing")
        ComputerActions(
            ring = can.optBoolean("ring"), lock = can.optBoolean("lock"), sleep = can.optBoolean("sleep"), ringing = ringing,
            onRing = { core.dev.ask(if (ringing) "ringStop" else "ring") },
            onLock = { core.dev.ask("lock") },
            onSleep = { core.dev.ask("sleep") },
        )
        var first = true
        if (can.optBoolean("bluetooth") && c.has("bluetooth")) { SwitchRow(tr("Bluetooth"), tr("On {name}", "name" to name), c.optBoolean("bluetooth"), first = first) { core.dev.ask("bluetooth", "on" to it) }; first = false }
        if (can.optBoolean("dnd") && c.has("dnd")) { SwitchRow(tr("Do not disturb"), tr("On {name}", "name" to name), c.optBoolean("dnd"), first = first) { core.dev.ask("dnd", "on" to it) }; first = false }
        if (can.optBoolean("volume") && c.has("volume")) {
            if (!first) Box(Modifier.padding(start = 16.dp).fillMaxWidth().height(1.dp).background(pal.line))
            VolumeControl(c.optDouble("volume").toFloat()) { core.dev.ask("volume", "level" to it.toDouble()) }
        }
    }
}

private val ROW_PAD = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 0.dp)

// The computer's own actions (Ring, Lock, Sleep) as Material 3 tonal buttons of equal width; each
// is a 48 dp target by Material's own minimum.
@Composable
internal fun ComputerActions(
    ring: Boolean, lock: Boolean, sleep: Boolean, ringing: Boolean,
    onRing: () -> Unit, onLock: () -> Unit, onSleep: () -> Unit,
) {
    if (!ring && !lock && !sleep) return
    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ring) FilledTonalButton(onClick = onRing, modifier = Modifier.weight(1f), contentPadding = ROW_PAD) {
            Text(if (ringing) tr("Stop") else tr("Ring"), maxLines = 1)
        }
        if (lock) FilledTonalButton(onClick = onLock, modifier = Modifier.weight(1f), contentPadding = ROW_PAD) { Text(tr("Lock"), maxLines = 1) }
        if (sleep) FilledTonalButton(onClick = onSleep, modifier = Modifier.weight(1f), contentPadding = ROW_PAD) { Text(tr("Sleep"), maxLines = 1) }
    }
}

// The Overview's volume: the volume icon, the Material 3 slider (its handle in Material's 48 dp
// touch target) and the value. It used to be a thin detached bar on a custom slider.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun VolumeControl(level: Float, onDone: (Float) -> Unit) {
    var v by remember(level) { mutableStateOf(level) }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Ico.audio, contentDescription = tr("Volume"), tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(24.dp))
        val interaction = remember { MutableInteractionSource() }
        Slider(
            value = v,
            onValueChange = { v = it },
            valueRange = 0f..1f,
            onValueChangeFinished = { onDone(v) },
            interactionSource = interaction,
            // Material's handle is drawn 44 dp tall; at 48 it is also the Android touch target.
            thumb = { SliderDefaults.Thumb(interactionSource = interaction, thumbSize = DpSize(4.dp, 48.dp)) },
            modifier = Modifier.weight(1f),
        )
        Text(
            "${(v * 100).toInt()}%", color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.End,
            modifier = Modifier.widthIn(min = 44.dp),
        )
    }
}

// Biometric unlock on Overview: Unlock while the computer is locked, and the prompt for what it asks.
@Composable
private fun UnlockCard(core: Core, name: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value
    val u = core.unlock
    val act = LocalContext.current as? Activity
    val p = u.pending
    LaunchedEffect(p) { if (p != null && act != null) u.prompt(act) }
    val s = u.state
    // Off on this phone: the computer still says whether it lets phones unlock it; then Turn on is offered here.
    if (!u.on) {
        if (s == null || !s.on || !u.supported()) return
        MacCard(tr("Biometric unlock")) {
            MacRow(name, tr("Unlock {computer} with your fingerprint", "computer" to name), true) {
                FilledTonalButton(onClick = { u.on = true }) { Text(tr("Turn on"), maxLines = 1) }
            }
        }
        return
    }
    if (s == null) return
    val line = u.note
    if (!s.set && !s.on && line.isEmpty()) return
    MacCard(tr("Biometric unlock")) {
        // Allowed there but not added yet: where to add it.
        if (!s.set) MacRow(name, tr("Add this phone on the computer: Phone unlock › Add a device"), true)
        // Added: Unlock is always here while the computer allows it (it does nothing while unlocked).
        else MacRow(name, when {
            !s.on -> tr(s.off.ifEmpty { "Not available right now" })
            s.locked -> tr("Locked")
            else -> tr("Unlocked")
        }, true) {
            if (s.on) FilledTonalButton(onClick = { u.want() }) { Text(tr("Unlock"), maxLines = 1) }
        }
        if (line.isNotEmpty()) Text(line, color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    }
}

// TwinDesk's own Scan QR code: Google's code scanner where the build and the phone have it (no
// camera permission here, QrScan.kt), else the camera app (it opens twindesk:// links too: QrActivity).
fun scanQr(ctx: android.content.Context) {
    val ok = runCatching<Boolean> {
        QrScan.start(ctx,
            { code -> if (!QrActivity.open(ctx, code)) android.widget.Toast.makeText(ctx, tr("That isn’t a TwinDesk pairing code"), android.widget.Toast.LENGTH_SHORT).show() },
            { openCamera(ctx) })
    }.getOrDefault(false)
    if (!ok) openCamera(ctx)
}

private fun openCamera(ctx: android.content.Context) {
    android.widget.Toast.makeText(ctx, tr("Scan it with the Camera app to open TwinDesk"), android.widget.Toast.LENGTH_LONG).show()
    runCatching { ctx.startActivity(Intent(android.provider.MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

// Bluetooth with computers (Overview and General, as on the computers): for one that isn't on this
// network. Off by itself while the session is on the same Wi-Fi, on again when that drops (Core.bleTick).
@Composable
private fun BleSwitch(core: Core, askHint: String, first: Boolean = false, revision: Int = 0) {
    @Suppress("UNUSED_EXPRESSION") revision // General also refreshes after system Settings
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    val name = them(core)
    val link = core.link
    val allowed = (Ble.permissions() + BleServe.permissions() + Direct.permission()).all { ctx.checkSelfPermission(it) == android.content.pm.PackageManager.PERMISSION_GRANTED }
    SettingsSwitchRow(tr("Bluetooth with computers"), when {
        !core.bleOn -> tr("Off: only computers on this network or on USB")
        !core.ble.radioOn -> tr("Bluetooth is off on this {device}", "device" to "phone")
        !allowed -> askHint
        core.bleWifiOff && link.connected && core.net.via == "Wi-Fi" -> tr("Paused while on the same Wi-Fi as {name}; resumes if Wi-Fi drops", "name" to name)
        else -> tr("Connects to {name} when it isn’t on this network. Files and screens use a temporary Wi-Fi Direct link", "name" to name)
    }, core.bleOn, first = first) { core.store.setFlag("ble", it); core.changed() }
}

// ---- Wi-Fi Direct ----

// Over Bluetooth, a page that needs Wi-Fi says so and offers the way there (the Overview's
// Connect with Wi-Fi Direct): the page itself stays as it is.
@Composable
private fun WifiGate(core: Core, what: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    if (core.host == null || !core.link.ble) return
    val n = core.net
    val moving = n.state in listOf("asking", "hosting", "joining")
    Note(
        when {
            moving -> tr("{what} is only available over Wi-Fi Direct. Connecting…", "what" to what)
            n.state == "failed" -> tr("{what} is only available over Wi-Fi Direct. {error}", "what" to what, "error" to (n.error.ifEmpty { tr("Wi-Fi Direct couldn’t start") }))
            else -> tr("{what} requires Wi-Fi Direct or the same Wi-Fi network. You’re connected over Bluetooth.", "what" to what)
        },
        "warn",
    )
    if (!moving) Row(Modifier.padding(bottom = 14.dp)) {
        Primary(if (n.state == "failed") tr("Try again") else tr("Connect with Wi-Fi Direct")) { core.net.need("user"); core.changed() }
    }
}

// ---- Calls, Messages, Photos, File access (on the computer, from this phone: Hub.kt) ----

// The top of each: the switch (the computer keeps it), and what's missing here, with Allow.
@Composable
private fun HubHead(core: Core, v: Int, what: String, title: String, desc: String): Boolean {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val hub = core.hub
    val name = them(core)
    val perm = hub.perm(what)
    val on = hub.on(what)
    PageHead(title, desc, if (core.host != null && hub.peer && perm != "none") on else null) {
        hub.set(what, it)
        if (it && perm != "ok") hub.askHere(what)
    }
    if (core.host == null) { NotConnected(core, v); return false }
    if (!hub.peer) { Note(tr("Update TwinDesk on {name} to use {title}.", "name" to name, "title" to title), "warn"); return false }
    when {
        perm == "none" && what == "files" -> Note(tr("File access requires Android 11 or later. You can still mount this phone on {name} using ADB.", "name" to name), "warn")
        perm == "none" -> Note(tr("{title} requires the full version of TwinDesk, as Android restricts downloaded apps from reading messages. Once wireless debugging is set up, install it from the Phone page on {name}. Your settings and pairings are kept.", "title" to title, "name" to name), "warn")
        !on -> Note(tr("Off. Turn it on on this phone or on {name}.", "name" to name))
        perm == "ask" -> {
            // One card, its action inside it: the notice and Allow were two blocks before.
            Card(
                modifier = Modifier.fillMaxWidth().padding(bottom = 14.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        when (what) {
                            "files" -> tr("Allow All files access so {name} can browse this phone’s storage. ADB isn’t required.", "name" to name)
                            "media" -> tr("Allow access to photos and videos so {name} can show them.", "name" to name)
                            else -> tr("{title} needs {count} permissions. You’ll be asked once.", "title" to title, "count" to Hub.wanted(what).size)
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        Primary(tr("Allow")) { hub.askHere(what) }
                    }
                }
            }
        }
        perm == "partial" -> {
            Note(if (what == "media") tr("Only the photos you selected are shown on {name}.", "name" to name) else tr("Some {title} features need more permissions.", "title" to title))
            Row(Modifier.padding(bottom = 14.dp)) { Secondary(tr("Allow more")) { hub.askHere(what) } }
        }
        else -> Note(tr("On. {title} from this phone is available on {name}.", "title" to title, "name" to name))
    }
    return on && perm != "none"
}

@Composable
private fun CallsPage(core: Core, v: Int) {
    val name = them(core)
    if (!HubHead(core, v, "calls", tr("Calls"), tr("Answer, make and end calls on {name}.", "name" to them(core)))) return
    SettingsGroup(tr("On {name}", "name" to name)) {
        SettingsRow(tr("Answer and decline"), tr("Shows incoming calls on {name}", "name" to name), first = true)
        SettingsRow(tr("Make calls"), tr("Use the keypad, contacts and recent calls on {name}", "name" to name))
    }
    // The computer as this phone's headset: paired over classic Bluetooth by the person, in Bluetooth
    // settings (TwinDesk doesn't pair them itself). Forget at the bottom.
    val hub = core.hub
    if (hub.btAudio) SettingsGroup(tr("Sound on {name}", "name" to name)) {
        val bt = hub.btState()
        val allowed = bt.optBoolean("allowed", true)
        val bonded = bt.optBoolean("bonded")
        SettingsRow(
            tr("Bluetooth"),
            when {
                !allowed -> tr("Allow Nearby devices permission to check the Bluetooth pairing with {name}", "name" to name)
                !bt.optBoolean("radio", true) -> tr("Bluetooth is off on this phone")
                bt.optBoolean("bonding") -> tr("Pairing… Confirm the code on both devices")
                bt.optBoolean("forget") -> tr("Forget {name} in this phone’s Bluetooth settings, then pair them again", "name" to name)
                bonded -> tr("Paired with {name}. Call audio can play there.", "name" to name)
                bt.optBoolean("le") -> tr("Paired over Bluetooth LE only, which doesn’t support calls. Forget the device, then pair it again in Bluetooth settings.")
                !hub.btKnown -> tr("Waiting for {name}…", "name" to name)
                else -> tr("Not paired with {name} over Bluetooth. Pair them in Bluetooth settings, and TwinDesk connects automatically.", "name" to name)
            },
            first = true,
        ) {
            if (!allowed) Primary(tr("Allow")) { hub.askHere("bt") }
            else if (hub.btKnown && !bonded && !bt.optBoolean("bonding")) Secondary(tr("Open Bluetooth settings")) { hub.btSettings() }
        }
        CallsForgetRow(name) { hub.forgetBt() }
    }
}

// Calls › Forget asks first: the row opens the confirmation, and only its destructive action
// forgets the pairing. Cancel, or a tap outside the dialog, keeps it.
@Composable
internal fun CallsForgetRow(name: String, onForget: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    val hint = tr("Removes the Bluetooth pairing between this phone and {name}, then opens Bluetooth settings", "name" to name)
    SettingsRow(tr("Forget"), hint) {
        TextButton(onClick = { asking = true }) { Text(tr("Forget"), color = MaterialTheme.colorScheme.error) }
    }
    if (asking) FoldAlertDialog(
        onDismissRequest = { asking = false },
        containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        title = { Text(tr("Forget")) },
        text = { Text(hint) },
        confirmButton = {
            TextButton(onClick = { asking = false; onForget() }) { Text(tr("Forget"), color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = { asking = false }) { Text(tr("Cancel")) } },
    )
}

@Composable
private fun MessagesPage(core: Core, v: Int) {
    val name = them(core)
    if (!HubHead(core, v, "messages", tr("Messages"), tr("Read and send text messages on {name}.", "name" to them(core)))) return
    SettingsGroup(tr("On {name}", "name" to name)) {
        SettingsRow(tr("Conversations"), tr("Texts and MMS pictures in Messages on {name}", "name" to name), first = true)
        SettingsRow(tr("New texts"), tr("Shown as a badge in Messages on {name}", "name" to name))
    }
}

@Composable
private fun PhotosPage(core: Core, v: Int) {
    val name = them(core)
    WifiGate(core, tr("Photos on {name}", "name" to name))
    if (HubHead(core, v, "media", tr("Photos"), tr("View and copy this phone’s photos and videos on {name}.", "name" to them(core)))) {
        SettingsGroup(tr("On {name}", "name" to name)) {
            SettingsRow(tr("Photos, videos and screenshots"), tr("Newest first, in Photos on {name}", "name" to name), first = true)
            SettingsRow(tr("Save"), tr("Saved to the Downloads folder on {name}", "name" to name))
            // Switched on on the computer (MediaAlerts.kt): said here while it is.
            if (core.hub.mediaAlertsOn) SettingsRow(tr("New photos and videos"), tr("{name} shows a notification when the camera takes one. Only how many is sent, never the picture.", "name" to name))
        }
    }
    PhotoBackupCard(core, v)
}

// New camera photos into a folder on the paired Mac. Opting in requests photo and embedded
// location access.
@Composable
private fun PhotoBackupCard(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val pb = core.photos
    val name = them(core)
    val ctx = LocalContext.current
    val activity = LocalActivity.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        val partial = PbPermissions.photoAccess(Build.VERSION.SDK_INT) { RuntimeGrant.granted(ctx, it) } == "partial"
        grants.forEach { (permission, granted) ->
            if (!partial || permission == Manifest.permission.ACCESS_MEDIA_LOCATION) {
                RuntimeGrant.record(core.store, permission, granted)
            }
        }
        pb.onPermissionResult(grants.isNotEmpty())
    }
    // The section header repeated this row's own title; the row says it once.
    SettingsGroup {
        @Suppress("UNUSED_EXPRESSION") v
        SettingsSwitchRow(
            tr("Back up new camera photos"),
            pb.hint(name),
            pb.on(),
            first = true,
            enabled = pb.canToggle() || pb.on(),
        ) { want ->
            if (!want) pb.setOn(false)
            else {
                val permissions = pb.enableFromUi()
                if (permissions.isNotEmpty()) {
                    val missingRequired = permissions.filter {
                        it != Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED && !RuntimeGrant.granted(ctx, it)
                    }
                    if (activity != null && RuntimeGrant.requestable(activity, core.store, missingRequired).size < missingRequired.size) {
                        pb.onPermissionResult(false)
                        RuntimeGrant.openSettings(ctx)
                    } else {
                        ask.launch(permissions.toTypedArray())
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { NewMark.see(core, "photo-backup") }
}

@Composable
private fun FileAccessPage(core: Core, v: Int) {
    val name = them(core)
    WifiGate(core, tr("Phone Files on {name}", "name" to name))
    if (HubHead(core, v, "files", tr("File access"), tr("Browse this phone’s storage on {name} and copy files in either direction.", "name" to them(core)))) SettingsGroup(tr("On {name}", "name" to name)) {
        // Info only: no click, so no ripple and no chevron; a tappable row below has its button.
        SettingsRow(tr("Phone Files"), tr("Browse, upload, download, rename and delete files"), first = true)
        SettingsRow(tr("Without ADB"), tr("Uses All files access instead of ADB. To use ADB, mount the phone on {name}.", "name" to name))
        SettingsRow(tr("Connection"), tr("Works over USB, Wi-Fi and Wi-Fi Direct"))
    }
    if (core.host != null) SharedFolders(core, v)
    FolderSyncCard(core, v)
}

// One folder copied one way into a folder on the paired Mac (FolderSync.kt).
@Composable
private fun FolderSyncCard(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val fs = core.folderSync
    val name = them(core)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> if (uri != null) fs.choose(uri) }
    SettingsGroup(tr("Folder sync")) {
        SettingsSwitchRow(
            tr("Copy a folder to {name}", "name" to name),
            fs.hint(name),
            fs.on(),
            first = true,
            enabled = fs.tree() != null && fs.access(),
        ) { want -> fs.setOn(want) }
        SettingsRow(tr("Folder"), fs.tree()?.lastPathSegment ?: tr("None")) { Secondary(tr("Choose…")) { pick.launch(null) } }
        SettingsRow(
            tr("Progress"),
            tr("{copied} copied, {skipped} skipped", "copied" to fs.copied, "skipped" to fs.skipped),
        ) { Secondary(tr("Sync now")) { fs.syncNow() } }
    }
}

// Shared folders, both ways (FolderShare.kt): this phone's in the computer's file manager, the
// computer's in the Files app here.
@Composable
private fun SharedFolders(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val ctx = LocalContext.current
    val sh = core.share
    val name = them(core)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> if (uri != null) sh.choose(uri) }
    val ble = core.link.ble
    SettingsGroup(tr("Shared folders")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(
            tr("Share a folder with {name}", "name" to name),
            when {
                !sh.allowed -> tr("Requires All files access")
                ble && sh.on -> tr("{folder}. {name} opens it over Wi-Fi Direct.", "folder" to sh.shown(), "name" to name)
                sh.error.isNotEmpty() -> tr("Couldn’t share: {error}", "error" to sh.error)
                sh.on && sh.serving -> tr("{folder}. Open it on {name} in Phone Files › Shared folders.", "folder" to sh.shown(), "name" to name)
                else -> sh.shown()
            },
            sh.on, first = true,
        ) {
            sh.setOn(it)
            if (it && !sh.allowed) core.hub.askHere("files")
        }
        SettingsRow(tr("Folder"), sh.shown()) { Secondary(tr("Choose…")) { pick.launch(null) } }
        val pc = sh.pc
        val pcServe = sh.pcServe
        SettingsRow(
            tr("{name}’s shared folder", "name" to name),
            when {
                ble && sh.opening -> tr("Connecting with Wi-Fi Direct…")
                ble && sh.pcServe -> tr("Opening connects over Wi-Fi Direct")
                pc != null -> tr("Available as “{name}” in the Files app and file pickers", "name" to pc.name)
                sh.pcServe -> tr("Opening…")
                else -> tr("Turn on to browse a folder on {name} from the Files app", "name" to name)
            },
        ) {
            @Suppress("UNUSED_EXPRESSION") v // the controls lambda is remembered separately
            if (pc != null) Primary(tr("Open")) { openPcShare(ctx) }
            else if (ble && sh.pcServe && !sh.opening) Primary(tr("Open")) { sh.openOverWifi() }
            Switch(
                checked = pcServe,
                onCheckedChange = { sh.setPcServe(it) },
                modifier = Modifier.semantics { contentDescription = tr("{name}’s shared folder", "name" to name) },
            )
        }
    }
}

// The Files app at the computer's shared folder (its root; else the system's file picker there).
fun openPcShare(ctx: android.content.Context) {
    val root = android.provider.DocumentsContract.buildRootUri(PcShareProvider.authority(ctx), PcShareProvider.ROOT)
    val doc = android.provider.DocumentsContract.buildDocumentUri(PcShareProvider.authority(ctx), "/")
    val tries = listOf(
        Intent(Intent.ACTION_VIEW).setDataAndType(root, "vnd.android.document/root"),
        Intent(Intent.ACTION_VIEW).setDataAndType(doc, android.provider.DocumentsContract.Document.MIME_TYPE_DIR),
        Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, doc),
    )
    for (i in tries) if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)) }.isSuccess) return
}

// ---- Screen ----

// This device's camera on the computer (its Camera tab: phoneview.js openCamera, over wireless
// debugging): its picture in TwinDesk there, and with Virtual camera on there, a camera every app
// there can pick ("TwinDesk Camera").
@Composable
private fun CameraPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val adb = core.adb
    val cam = adb.camera
    val name = them(core)
    val canShow = adb.paired || adb.known
    var facing by rememberSaveable { mutableStateOf("back") }
    val shown = if (cam.on) cam.facing ?: facing else facing
    PageHead(
        tr("Camera"),
        tr("Use this {device}’s camera on {name}, in TwinDesk or in any app.", "device" to "phone", "name" to name),
        master = if (host != null && (canShow || cam.on)) cam.on else null,
        onMaster = { adb.cameraOnComputer(it, facing) },
    )
    if (host == null) return NotConnected(core, v)
    SettingsGroup(tr("This camera on {name}", "name" to name)) {
        SettingsRow(
            tr("Camera"),
            if (cam.on) tr("Switching may take a moment") else tr("Camera used when starting"),
            first = true,
        )
        Segments(
            listOf("back" to tr("camera|Back"), "front" to tr("camera|Front")),
            shown,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp),
        ) { f -> facing = f; if (cam.on) adb.cameraOnComputer(true, f) }
        SettingsRow(
            tr("On {name}", "name" to name),
            when {
                !canShow -> tr("Requires wireless debugging. Set it up from Overview.")
                cam.error.isNotEmpty() -> tr("Stopped: {error}", "error" to cam.error)
                cam.on && cam.virtual -> tr("Available as “TwinDesk Camera”. Choose it in Zoom, Teams or your browser.")
                cam.on -> tr("Shown on the Camera page in TwinDesk. Turn on Virtual camera there to use it in other apps.")
                else -> tr("Off")
            },
        )
    }
    Note(
        if (cam.virtual) tr("Virtual camera is on. Apps on {name} can use this camera as “TwinDesk Camera”.", "name" to name)
        else tr("To use this camera in apps like Zoom, Teams or a browser, turn on Virtual camera on the Camera page in TwinDesk on {name}.", "name" to name),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScreenPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val s = core.screen
    val ctx = LocalContext.current
    val name = them(core)
    PageHead(tr("Screen"), tr("Use this {device} as a display for {name}, either mirroring its screen or extending it.", "device" to "phone", "name" to name))
    if (host == null) return NotConnected(core, v)
    // The other way round: this device's screen in a window on the computer, over wireless debugging.
    // Paired now or before: the computer brings it back by itself (on Bluetooth, onto Wi-Fi first).
    val adb = core.adb
    val canShow = adb.paired || adb.known
    val viewed = adb.viewed
    val sharing = s.sharing
    val mode = s.mode
    val modes = s.modes
    val displays = s.displays
    val displayId = s.displayId
    val res = core.sync.value("res")
    val pace = core.sync.value("pace")
    MacCard(tr("This screen on {name}", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(
            tr("Show this screen on {name}", "name" to name),
            when {
                !canShow -> tr("Requires wireless debugging. Set it up from Overview.")
                adb.viewed -> tr("This device’s windows are open on {name}", "name" to name)
                else -> tr("Opens in a window you can control with the mouse and keyboard")
            },
            first = true,
        ) {
            if (viewed) Secondary(tr("Close")) { adb.showOnComputer(false) }
            Button(onClick = { adb.showOnComputer(true) }, enabled = canShow, colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = Color.White), shape = RoundedCornerShape(8.dp)) { Text(tr("Show")) }
        }
    }
    Note(
        when {
            !s.sharing -> tr("{name} isn’t sharing its screen.", "name" to name)
            s.mode == "extend" -> tr("{name} is extending its desktop to this screen.", "name" to name)
            else -> tr("{name} is mirroring its screen.", "name" to name)
        },
    )
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(tr("Show {name}’s screen", "name" to name), tr("Opens full screen. Tap the handle at the top for display options and the keyboard."), first = true) {
            Primary(tr("Open")) { ctx.startActivity(Intent(ctx, ViewerActivity::class.java)) }
        }
        if (s.remote) {
            if (modes.isNotEmpty()) MacRow(tr("Mode"), if ("extend" in modes) tr("Extend uses this {device} as a second display for {name}", "device" to "phone", "name" to name) else "") {
                val shown = ExtendShape.shownMode(mode, displayId, modes)
                PaneSegments {
                    modes.forEachIndexed { i, m ->
                        val label = if (m == "mirror") tr("Mirror") else tr("Extend")
                        val selected = m == shown
                        // Marked even while not sharing (the mode it will start in); tapping it then still starts.
                        SegmentedButton(selected = selected, onClick = { if (!sharing || !selected) s.control(share = true, mode = m) }, shape = SegmentedButtonDefaults.itemShape(i, modes.size)) { Text(label) }
                    }
                }
            }
            if (displays.size > 1) MacRow(tr("Display"), tr("Mirror one screen of {name}", "name" to name)) {
                MacDisplayPick(displays, if (sharing && mode != "extend") displayId else "") { s.pickDisplay(it) }
            }
        } else MacRow(tr("Mode"), tr("Managed from {name}", "name" to name))
        if (s.sharing && s.remote) MacRow(tr("Sharing"), "") { Secondary(tr("Stop")) { s.control(share = false) } }
    }
    MacCard(tr("Touch")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val pad = core.store.flag("screen.touchpad", true)
        SwitchRow(tr("Touchpad"), if (pad) tr("Slide to move the pointer, tap to click, touch and hold to right-click, and scroll with two fingers.") else tr("The pointer follows your finger: tap to click, drag to drag, touch and hold to right-click, and scroll with two fingers."), pad, first = true) { s.setOpt("screen.touchpad", it) }
        if (pad) {
            MacRow(tr("Slide"), tr("Moves the pointer"))
            MacRow(tr("Tap"), if (core.remote.tapClick) tr("Clicks") else tr("No action (Tap to click is off in Remote)"))
            MacRow(tr("Touch and hold"), tr("Right-click"))
            MacRow(tr("Two fingers"), if (core.host?.os == "mac") tr("Pinch to zoom, slide to scroll") else tr("Scrolls"))
            if (core.host?.os == "mac") MacRow(tr("Three fingers"), tr("Moves the view"))
            else {
                MacRow(tr("Zoom"), tr("Pinch to zoom. Swipe with three fingers to move the enlarged image."))
                MacRow(tr("Drag"), tr("While zoomed in, hold briefly, then slide to drag."))
            }
        } else {
            MacRow(tr("Tap"), tr("Clicks"))
            MacRow(tr("Touch and hold"), tr("Right-click"))
            MacRow(tr("Drag"), tr("Select or move windows"))
            MacRow(tr("Two fingers"), if (core.host?.os == "mac") tr("Pinch to zoom, slide to scroll") else tr("Scrolls"))
            if (core.host?.os == "mac") MacRow(tr("Three fingers"), tr("Moves the view"))
        }
        if (!s.inputOn) MacRow(tr("Input is off"), tr("{name} doesn’t accept input from this {device}. Turn on Receive input in Share screen on {name}.", "name" to name, "device" to "phone"))
    }
    MacCard(tr("Stylus")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Pen"), tr("Use the stylus as a drawing tablet on {name}, with pressure, tilt, eraser and side button. Touch is ignored while the pen is near. When off, the stylus acts as a mouse.", "name" to name), core.store.flag("screen.pen", true), first = true) { s.setOpt("screen.pen", it) }
        SwitchRow(tr("Fast writing"), tr("Lines reach the computer a little sooner but can lose points along the way. Leave off for smooth drawing and handwriting"), core.store.flag("screen.penFast", false), enabled = core.store.flag("screen.pen", true)) { s.setOpt("screen.penFast", it) }
    }
    MacCard(tr("Playback")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        // The same setting as Share screen › Resolution on the computer (pair.sync "res"): either side changes both.
        MacRow(tr("Resolution"), tr("The same as Share screen › Resolution on {name}", "name" to name), first = true) {
            PaneSegments {
                val sizes = listOf(1080 to "1080p", 1440 to "1440p", 2160 to "4K", 0 to tr("Full"))
                sizes.forEachIndexed { i, (h, label) ->
                    SegmentedButton(selected = res == h.toString(), onClick = { core.sync.setValue("res", h) }, shape = SegmentedButtonDefaults.itemShape(i, sizes.size)) { Text(label, maxLines = 1) }
                }
            }
        }
        // The pair's Playback pace (pair.sync "pace"), the same control as Playback on the iPhone's General page.
        MacRow(
            tr("Playback of shared screens"),
            when (pace) {
                "smooth" -> tr("Even motion, about one frame later")
                "steady" -> tr("The steadiest motion, paced as a web browser plays it, a few frames later")
                else -> tr("Each frame the moment it arrives")
            },
        ) {
            PaneSegments {
                val paces = listOf("fast" to tr("Fastest"), "smooth" to tr("Smooth"), "steady" to tr("Steady"))
                paces.forEachIndexed { i, (key, label) ->
                    SegmentedButton(selected = pace == key, onClick = { core.sync.setValue("pace", key) }, shape = SegmentedButtonDefaults.itemShape(i, paces.size)) { Text(label, maxLines = 1) }
                }
            }
        }
        SwitchRow(tr("Play the computer's sound"), tr("Along with the screen"), core.store.flag("screen.sound", false)) { s.setOpt("screen.sound", it) }
        SwitchRow(tr("Smooth"), tr("Smoother playback with about one frame of added delay"), core.store.flag("screen.smooth", false)) { s.setOpt("screen.smooth", it) }
    }
    // The Mac viewer's one-row toolbar: which quick-tool groups may take the row. Both on when nothing
    // is saved. Off only narrows the row: the viewer's own gates still decide what exists, and the group
    // waits in the menu it already spills into (ViewerQuickTools.row).
    if (core.host?.os == "mac") MacCard(tr("Viewer controls")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Fill, Fit and Actual size"), tr("One tap away when the bar has room. Off: under View options or More"), core.store.flag(ViewerQuickTools.BAR_PRESETS, true), first = true, rowToggle = true) {
            core.store.setFlag(ViewerQuickTools.BAR_PRESETS, it); core.changed()
        }
        SwitchRow(tr("Previous and next desktop"), tr("One tap away when the bar has room and the Mac lets this phone switch desktops. Off: under More or Displays & desktops"), core.store.flag(ViewerQuickTools.BAR_DESKTOPS, true), rowToggle = true) {
            core.store.setFlag(ViewerQuickTools.BAR_DESKTOPS, it); core.changed()
        }
    }
}

@Composable
private fun PaneSegments(content: @Composable androidx.compose.material3.SingleChoiceSegmentedButtonRowScope.() -> Unit) {
    BoxWithConstraints {
        // Pane width on purpose, not the window class: in a book fold the pane is narrower than
        // the window, and the row must fit where it is drawn.
        SingleChoiceSegmentedButtonRow(
            modifier = if (maxWidth < WIDTH_MEDIUM_DP.dp) Modifier.fillMaxWidth() else Modifier,
            content = content,
        )
    }
}

// ---- Cursor ----

@Composable
private fun CursorPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val name = them(core)
    val me = core.store.deviceName
    // Over Bluetooth (pair.sync "ble", the computer's kvm.js): off, nothing crosses while the session runs through Bluetooth.
    val paused = core.link.ble && core.sync.value("ble") == "false"
    val shared = core.kvm.linked && core.sync.get("cursor", "in") && !paused
    val via = core.input.via
    PageHead(tr("Cursor"), tr("Move the pointer past the edge of the screen on {name} to control this {device}.", "name" to name, "device" to "phone"), if (host != null) shared else null) {
        // Through Bluetooth, with cursor sharing on, the switch is Over Bluetooth: off there leaves it on for Wi-Fi.
        if (core.link.ble && core.kvm.linked && core.sync.get("cursor", "in")) core.sync.setValue("ble", it)
        else {
            if (it && !core.sync.get("cursor", "in")) core.sync.set("cursor", "in", true)
            if (it && core.link.ble) core.sync.setValue("ble", true)
            core.kvm.setLinked(it)
        }
    }
    if (host == null) return NotConnected(core, v)
    // Accessibility (chosen, or a session on Bluetooth): no wireless debugging needed, only the service.
    // ADB reached without wireless debugging (its TCP mode, on a direct Wi-Fi link) counts as there.
    val adbOn = core.adb.wifiDebugging || core.adb.paired
    val viaPhone = core.input.via == "phone" || (core.input.via == "auto" || core.link.ble) && !adbOn
    val adbMissing = !viaPhone && !adbOn
    Note(
        when {
            viaPhone && !core.input.supported -> tr("This version of TwinDesk can’t use Accessibility, as Play Protect restricts downloaded apps. ") +
                tr("Use wireless debugging instead, or install the full version of TwinDesk from the Phone page on {name}.", "name" to name)
            viaPhone && !core.input.on -> tr("Allow TwinDesk in Accessibility settings so {name} can tap and type on this {device}.", "name" to name, "device" to "phone")
            adbMissing -> tr("{name} controls this {device} through wireless debugging, which is off. You can also choose Limited below.", "name" to name, "device" to "phone")
            !core.pointer.allowed -> tr("Allow “Show the pointer” in General to see the pointer from {name}.", "name" to name)
            !core.kvm.linked -> tr("Cursor sharing is off. Double-tap {hotkey} on {name} to turn it on.", "hotkey" to core.kvm.hotkey, "name" to name)
            paused -> tr("Cursor sharing is paused over Bluetooth. It resumes on Wi-Fi, or double-tap {hotkey} on {name} to turn it on.", "hotkey" to core.kvm.hotkey, "name" to name)
            // The page head already says how the pointer comes here: the note adds only the way back.
            else -> tr("Double-tap {hotkey} on {name} to bring the pointer back.", "hotkey" to core.kvm.hotkey, "name" to name)
        },
        if (adbMissing || viaPhone && !core.input.on || !core.pointer.allowed) "warn" else "info",
    )
    if (viaPhone && !core.input.supported) Row(Modifier.padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!adbOn) Primary(tr("Turn on wireless debugging")) { core.adb.turnOn() }
        if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true }
    }
    else if (viaPhone && !core.input.on) Row(Modifier.padding(bottom = 14.dp)) { Primary(tr("Allow")) { core.input.openSettings() } }
    else if (adbMissing || !viaPhone && core.adb.setupNeeded) Row(Modifier.padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (adbMissing) Primary(tr("Turn on wireless debugging")) { core.adb.turnOn() }
        if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true }
    }
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(name, false, me, true)
        // No hint: the page head already states the pointer instruction once.
        SwitchRow(tr("Use {name}’s mouse and keyboard on {me}", "name" to name, "me" to me), "", core.sync.get("cursor", "in"), first = true) { core.sync.set("cursor", "in", it) }
        MacRow(tr("Control method"), when {
            core.input.via == "auto" && core.input.effective == "adb" -> tr("Auto: Full (ADB), wireless debugging is on")
            core.input.via == "auto" -> tr("Auto: Limited until wireless debugging is on")
            core.input.via == "phone" -> tr("Limited: taps and types through Accessibility, over Wi-Fi, Wi-Fi Direct and Bluetooth, without developer options")
            else -> tr("Full (ADB): full control through wireless debugging. Limited is used over Bluetooth.")
        }) {
            SingleChoiceSegmentedButtonRow {
                val ways = listOf("auto" to tr("Auto"), "adb" to tr("Full (ADB)"), "phone" to tr("Limited"))
                ways.forEachIndexed { i, (w, label) ->
                    SegmentedButton(selected = via == w, onClick = { core.input.setVia(w); core.changed() }, shape = SegmentedButtonDefaults.itemShape(i, ways.size)) { Text(label, maxLines = 1) }
                }
            }
        }
    }
    MacCard(tr("Where {name} is", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        LayoutPicker(me, name, core.kvm.macSide) { core.kvm.setMacSide(it) }
    }
    MacCard(tr("Pointer")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val speed = core.sync.value("speed").toFloatOrNull() ?: 1f
        MacRow(tr("Pointer speed"), "", first = true) {
            MacSlider(speed, 0.25f..4f, 14, { "%.2f×".format(it) }) { v ->
                val steps = listOf(0.25f, 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f, 3.5f, 4f)
                val snapped = steps.minBy { kotlin.math.abs(it - v) }
                core.sync.setValue("speed", if (snapped % 1f == 0f) snapped.toInt() else snapped)
            }
        }
        SwitchRow(tr("Reverse scrolling"), tr("Invert the scroll direction on this {device}", "device" to "phone"), core.sync.value("reverseScroll") == "true") { core.sync.setValue("reverseScroll", it) }
        MacRow(tr("Right-click"), tr("Back"))
        MacRow(tr("Middle click"), tr("Home"))
        // Without the Accessibility service the arrow is an app's overlay: Android draws it under the
        // notification shade, Quick Settings and lock screen (#261). The service's window is above them.
        if (core.input.supported && InputService.running == null) {
            MacRow(tr("Pointer over notification shade and lock screen"), tr("Android hides or draws the pointer under the notification shade, Quick Settings, and lock screen unless TwinDesk’s Accessibility service is on")) {
                Primary(tr("Allow")) { core.input.openSettings() }
            }
        } else if (!core.input.supported) {
            MacRow(tr("Pointer over notification shade and lock screen"), tr("Android draws app overlays under the notification shade, Quick Settings, and lock screen; install the full version from this computer’s Phone page and enable Accessibility to show the pointer above them"))
        }
    }
    MacCard(tr("Not on the same network")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Over Bluetooth"), tr("Keeps working over Bluetooth when {name} isn’t on this network, at a slower rate. When off, it pauses until you’re back on Wi-Fi.", "name" to name),
            core.sync.value("ble") != "false", first = true) { core.sync.setValue("ble", it) }
    }
}

// ---- Keyboard ----

@Composable
private fun KeyboardPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val name = them(core)
    val me = core.store.deviceName
    val on = core.sync.value("keyboard") == "true"
    PageHead(tr("Keyboard"), tr("Type on whichever device the pointer is on."), if (host != null) on else null) { core.sync.setValue("keyboard", it) }
    if (host == null) return NotConnected(core, v)
    Note(if (on) tr("The keyboard on {name} types on this {device} while its pointer is here.", "name" to name, "device" to "phone") else tr("Keyboard sharing is off. Only the pointer is shared."))
    MacCard(tr("Hotkey")) {
        MacRow(core.kvm.hotkey, tr("Double-tap on {name} to turn cursor sharing on or off. You can change it in TwinDesk on {name}.", "name" to name), first = true)
    }
    MacCard {
        DirHead(name, false, me, true)
        MacRow(tr("Shortcuts"), tr("⌘ works as Ctrl, so ⌘C copies and ⌘V pastes"), first = true)
        MacRow(tr("Typing"), tr("Keys are sent directly, so any keyboard layout works"))
    }
    MacCard(tr("On-screen keyboard")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        if (core.input.supported) {
            SwitchRow(tr("Hide the on-screen keyboard"), tr("While {name} is connected, tapping a text field doesn’t open the on-screen keyboard. Needs TwinDesk’s Accessibility service.", "name" to name),
                core.input.hideSoftKeyboard, first = true, enabled = InputService.running != null || core.input.hideSoftKeyboard) { core.input.setHideSoftKeyboard(it) }
            if (InputService.running == null) MacRow(tr("Accessibility"), tr("Allow TwinDesk in Accessibility settings to hide the on-screen keyboard")) { Primary(tr("Allow")) { core.input.openSettings() } }
        } else MacRow(tr("Hide the on-screen keyboard"), tr("In Android’s Settings › Keyboard, turn off Show on-screen keyboard while a physical keyboard is connected, or use Type as a hardware keyboard in TwinDesk on {name}.", "name" to name), first = true)
    }
    MacCard(tr("In the screen view")) {
        MacRow(tr("{name}’s screen here", "name" to name), tr("A keyboard connected to this {device} types on {name}. Tap Keyboard to open the on-screen keyboard.", "device" to "phone", "name" to name), first = true)
    }
}

// ---- Remote ----

// ReZume (Rezume.kt): the computer's tab or document here, this phone's tab or app there.
@Composable
private fun RezumePage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val r = core.rezume
    val ctx = LocalContext.current
    val name = them(core)
    PageHead("ReZume", tr("Continue the web page, document or app you were using, on this phone or on {name}.", "name" to name), r.on) { r.set("on", it) }
    if (!r.on) return Note(tr("Off. When on, the page or app you’re using is offered to {name}, and what you’re using on {name} is offered here.", "name" to name))
    if (core.host == null) return NotConnected(core, v)
    val o = r.incoming
    if (o != null) SettingsGroup(tr("Continue from {name}", "name" to name)) {
        SettingsRow(o.title, if (o.kind == "web") (android.net.Uri.parse(o.url).host ?: o.url) else o.name, first = true) {
            Primary(tr("Open")) { r.take(o, ctx) }
            Spacer(Modifier.width(8.dp))
            Secondary(tr("Dismiss")) { r.dismiss() }
        }
    }
    val p = r.peer
    Note(when {
        p == null -> tr("ReZume isn’t available on {name}. Update TwinDesk there.", "name" to name)
        !p.optBoolean("on") -> tr("ReZume is off on {name}. Turn it on there as well.", "name" to name)
        InputService.running == null && core.adb.wifiDebugging -> tr("Ready. {name} can continue this phone’s apps through wireless debugging. To include web pages, turn on Accessibility for TwinDesk.", "name" to name)
        InputService.running == null -> tr("You can continue pages and documents from {name}. To send this phone’s pages, turn on Accessibility for TwinDesk, or wireless debugging for apps.", "name" to name)
        r.offered.isNotEmpty() -> tr("Offered to {name}: {offered}", "name" to name, "offered" to r.offered)
        else -> "Ready."
    }, if (p == null || !p.optBoolean("on")) "warn" else "info")
    if (r.message.isNotEmpty()) Note(r.message)
    if (InputService.running == null) SettingsGroup {
        SettingsRow(tr("Accessibility"), tr("Used only to detect the active app and the browser’s current address"), first = true) {
            Secondary(tr("Open settings")) { ctx.startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
    SettingsGroup(tr("Content")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(tr("Web pages"), tr("The active tab in Chrome, Firefox, Edge, Samsung Internet, Brave, Opera, Vivaldi or DuckDuckGo"), r.opt("web"), first = true) { r.set("web", it) }
        SettingsSwitchRow(tr("Documents"), tr("Open the active document from {name} on this phone", "name" to name), r.opt("docs")) { r.set("docs", it) }
        SettingsSwitchRow(tr("Apps"), tr("Open the active app on {name} in its own window. Requires wireless debugging.", "name" to name), r.opt("apps")) { r.set("apps", it) }
    }
    SettingsGroup(tr("Sharing")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(tr("Send from this {device}", "device" to "phone"), tr("{name} can continue what you’re using", "name" to name), r.opt("send"), first = true) { r.set("send", it) }
        SettingsSwitchRow(tr("Take {name}’s", "name" to name), tr("Receive from {name}", "name" to name), r.opt("receive")) { r.set("receive", it) }
        SettingsSwitchRow(tr("Open received items automatically"), tr("Items sent from {name} open without asking. Requires Display over other apps, otherwise a notification is shown.", "name" to name), r.opt("push")) { r.set("push", it) }
    }
    SettingsGroup(tr("Items from {name}", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(tr("Show a notification"), tr("A silent notification that’s replaced by the next one"), r.opt("notify"), first = true) { r.set("notify", it) }
    }
    Note(tr("Share a link to “Open on computer” to open it on {name}.", "name" to name))
}

@Composable
private fun RemotePage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val r = core.remote
    val ctx = LocalContext.current
    val name = them(core)
    val me = core.store.deviceName
    PageHead(tr("Remote"), tr("Use this {device} as {name}’s touchpad and keyboard, an air mouse, a presentation remote, a gamepad, or to type by voice.", "name" to name, "device" to "phone"))
    if (core.host == null) {
        NotConnected(core, v)
        return BtPadCard(core) // works without TwinDesk on the computer
    }
    if (r.unsupported) Note(tr("{name} doesn’t support Remote. Update TwinDesk there.", "name" to name), "warn")
    else if (r.allowed == false) Note(r.why.ifEmpty { tr("{name} doesn’t accept input from this {device}. Turn on Remote in TwinDesk on {name}.", "name" to name, "device" to "phone") }, "warn")
    val open = { mode: String -> ctx.startActivity(Intent(ctx, RemoteActivity::class.java).putExtra("mode", mode)) }
    MacCard {
        MacRow(tr("Touchpad and keyboard"), tr("Control the pointer, click, scroll and type on {name}", "name" to name), first = true) {
            Primary(tr("Open")) { open("pad") }
        }
        MacRow(tr("Gamepad"), tr("Hold the phone sideways like a controller. The left stick acts as WASD and the right stick as the mouse. Customise buttons with Keys.")) {
            Primary(tr("Open")) { open("gamepad") }
        }
        MacRow(tr("Voice typing"), tr("Speak with your keyboard’s voice typing (Gboard’s microphone). Each word is typed on {name} as it appears, and fixes are typed there too.", "name" to name)) {
            Primary(tr("Open")) { open("voice") }
        }
        MacRow(tr("Air mouse"), tr("Hold the screen and point the {device}: the pointer follows as you turn it. Tap to click, hold Left click to drag, and slide the strip to scroll.", "device" to "phone")) {
            Primary(tr("Open")) { open("air") }
        }
        MacRow(tr("Presentation"), tr("A slide clicker for PowerPoint, Keynote, Google Slides and PDFs: Next and Previous (or the volume keys), Start, Black screen, and Hold to point, which moves the pointer as you turn the {device}.", "device" to "phone")) {
            Primary(tr("Open")) { open("present") }
        }
    }
    MacCard(tr("Touchpad")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val speed = r.speed
        MacRow(tr("Pointer speed"), tr("Also applies to the gamepad’s right stick and the screen touchpad"), first = true) {
            MacSlider(speed, 0.3f..3f, 0, { "%.1f×".format(java.util.Locale.ROOT, it) }) { r.setSpeed(it) }
        }
        SwitchRow(tr("Tap to click"), tr("A quick tap performs a left click"), r.tapClick) { r.setTapClick(it) }
        SwitchRow(tr("Reverse touchpad scrolling"), tr("Scroll the other way: fingers down scroll down, as a mouse wheel"), r.flipScroll) { r.setFlipScroll(it) }
        SwitchRow(tr("Smooth pointer"), tr("Smoother pointer movement with about one frame of added delay"), r.smooth) { r.setSmooth(it) }
    }
    BtPadCard(core)
    Note(
        when {
            core.link.wired -> tr("Connected by USB, the fastest connection for games.")
            core.link.ble -> tr("Over Bluetooth, the pointer updates about 30 times a second. Wi-Fi or USB is faster.")
            else -> tr("Over Wi-Fi, the response time is shown at the top of the app. For games, USB is fastest.")
        },
    )
}

// As a Bluetooth gamepad (BtPad.kt): any computer, the Mac too, no driver and no TwinDesk there.
@Composable
private fun BtPadCard(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    val made = core.btPadMade
    val on = core.store.flag("remote.btpad", false)
    val pad = if (made || on) core.btPad else null
    LaunchedEffect(on) { if (on) core.btPad.start() }
    val findable = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { core.changed() }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { got ->
        if (got.values.all { it }) { core.btPad.setOn(true); findable.launch(core.btPad.discoverableIntent()) }
        else ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
    }
    val state = pad?.state ?: "off"
    MacCard(tr("As a Bluetooth gamepad")) {
        SwitchRow(tr("As a Bluetooth gamepad"), tr("Use this phone as a Bluetooth game controller for any computer, without drivers or TwinDesk. ") +
            tr("Works with games that support any controller, such as Steam and emulators. For Xbox-only games on Windows, use Real gamepad on the PC."), on, first = true) { v ->
            if (!v) core.btPad.setOn(false)
            else if (!core.btPad.allowed()) ask.launch(BtPad.permissions())
            else { core.btPad.setOn(true); findable.launch(core.btPad.discoverableIntent()) }
        }
        if (on) {
            MacRow(tr("Status"), when (state) {
                "starting" -> tr("Starting…")
                "unavailable" -> pad?.message ?: ""
                "connected" -> tr("Connected to {hostName}. Open the gamepad to play.", "hostName" to pad?.hostName)
                "ready" -> tr("Ready. Waiting for a computer to connect.")
                else -> pad?.message?.ifEmpty { tr("Off") } ?: tr("Off")
            }) { if (state == "connected") Primary(tr("Open")) { ctx.startActivity(Intent(ctx, RemoteActivity::class.java).putExtra("mode", "gamepad")) } }
            if (state == "ready") {
                MacRow(tr("Pair it once"), tr("On the computer, open Bluetooth settings and add a device, ") +
                    tr("then choose “{deviceName}”. It reconnects automatically while this is on.", "deviceName" to core.store.deviceName)) {
                    Secondary(tr("Make discoverable")) { findable.launch(core.btPad.discoverableIntent()) }
                }
            }
        }
    }
}

// ---- Clipboard ----

@Composable
private fun ClipboardPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val me = core.store.deviceName
    val ctx = LocalContext.current
    PageHead(tr("Clipboard"), tr("Copy on one device and paste on the other."))
    if (core.host == null) NotConnected(core, v)
    SettingsGroup {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(name, false, me, true)
        SettingsSwitchRow(tr("Receive from {name}", "name" to name), tr("At once"), core.sync.get("clipboard", "in"), first = true) { core.sync.set("clipboard", "in", it) }
    }
    SettingsGroup {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(me, true, name, false)
        SettingsSwitchRow(tr("Send to {name}", "name" to name), tr("While TwinDesk is open, or at any time with wireless debugging"), core.sync.get("clipboard", "out"), first = true) { core.sync.set("clipboard", "out", it) }
        if (core.host != null) SettingsRow(tr("Send the clipboard now"), tr("Also available as a Quick Settings tile")) { Secondary(tr("Send")) { core.clip.sendCurrent(true) } }
    }
    // Pictures both ways, this device's screenshots among them (Clip.kt, Screenshots.kt). Finding
    // new screenshots needs photo access.
    val clip = core.clip
    val shots = core.shots
    val askPhotos = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted && !shots.canRead) ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
        core.changed()
    }
    SettingsGroup(tr("Pictures")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(tr("Pictures"), tr("Copy pictures and screenshots up to 10 MB in both directions. Also turn on Pictures on {name}. Not available over Bluetooth.", "name" to name), clip.picturesOn, first = true) { clip.setPictures(it); shots.watch() }
        if (clip.picturesOn && core.host != null && !clip.peerImages) SettingsRow(tr("Off on {name}", "name" to name), tr("Turn on Pictures in Clipboard on {name} (TwinDesk 2.3 or later)", "name" to name))
        if (clip.picturesOn) {
            SettingsSwitchRow(tr("Send screenshots to {name}", "name" to name), tr("New screenshots are copied to the clipboard on {name}", "name" to name), shots.on) { shots.setOn(it) }
            if (shots.on && !shots.canRead) SettingsRow(tr("Allow photo access"), tr("TwinDesk only checks for new screenshots")) { Primary(tr("Allow")) { askPhotos.launch(shots.permission) } }
            if (shots.lastSent.isNotEmpty()) SettingsRow(tr("Last screenshot sent"), shots.lastSent)
        }
    }
    SettingsGroup(tr("While away")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SettingsSwitchRow(tr("Queue copies while away"),
            if (clip.queued > 0) tr("{count} waiting for {name}: they go in its Recent, not on its clipboard", "count" to clip.queued.toString(), "name" to name)
            else tr("Copies made while {name} is away go in its Recent when it’s back, not on its clipboard", "name" to name),
            clip.queueOn, first = true) { clip.setQueue(it) }
        SettingsSwitchRow(tr("Put the latest on the clipboard"), tr("When queued copies arrive here, the newest one is pasted next"), clip.queueLatest) { clip.setQueueLatest(it) }
    }
    HistoryCard(core, "clip") // History.kt
    if (clip.history.isNotEmpty()) SettingsGroup(tr("Recent")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        clip.history.toList().take(12).forEachIndexed { i, item ->
            // A picture of ours isn't kept here: only the computer's copy again.
            val again = item.dir == "in" || item.picture == null
            SettingsRow(item.text.replace('\n', ' ').take(120), (if (item.dir == "in") tr("From {name}", "name" to name) else tr("To {name}", "name" to name)) + if (again) tr(" · tap to copy") else "", first = i == 0, onClick = if (again) ({ clip.copyAgain(item) }) else null)
        }
    }
}

// ---- Notifications ----

@Composable
private fun NotificationsPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val me = core.store.deviceName
    val ctx = LocalContext.current
    PageHead(tr("Notifications"), tr("See notifications from both devices."))
    if (core.host == null) NotConnected(core, v)
    // Read here, outside the card lambdas. Those lambdas are remembered, and their only capture was
    // this same Core, so a switch, a count or an access row stayed put until the page was left.
    val supported = core.notifs.supported
    val access = core.notifs.hasAccess
    val outOn = core.sync.get("notifs", "out")
    val sent = core.notifs.sent
    val hideText = core.store.flag("notifs.hideText", false)
    val paired = core.adb.paired
    val inOn = core.sync.get("notifs", "in")
    val companion = core.companion
    val companionState = companion.state
    val companionBusy = companion.busy
    val companionHost = core.host?.takeIf { it.os == "mac" }
    val companionApproved = companionHost?.let { companion.hasApproval(it.id) } == true
    val protectedReady = companionHost?.let { companion.readyFor(it.id) } == true
    val companionBluetooth = core.ble.allowed() && core.ble.radioOn
    val canApprove = companionHost != null && access && !core.link.ble && companionBluetooth
    val canToggleSensitive = !companionBusy && companionState != CompanionApproval.State.RECOVERY &&
        (protectedReady || (canApprove && !companionApproved))
    // Android does not say which notifications are sensitive. While a companion association may
    // have privileged the listener, unapproved recipients get the app name only.
    val contentHeld = companion.supported && companion.maySeeSensitive() && !protectedReady
    val approve = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode == android.app.Activity.RESULT_CANCELED) companion.cancel()
    }
    DisposableEffect(companion) { onDispose { companion.cancel() } }
    val companionHint = when {
        companionState == CompanionApproval.State.RECOVERY -> tr("Review TwinDesk’s companion-device associations in Android settings, then try again. Notification forwarding is paused.")
        protectedReady -> tr("Message text is sent only to {name} on this connection. A phone does not get it from this approval, and another Mac does not either. Android does not tell TwinDesk which notifications are sensitive. Turning this off holds text, buttons, and pictures back immediately. App filters and hidden text still apply.", "name" to name)
        companionApproved -> tr("Approval is saved for {name}. Text, buttons, and pictures stay held back until Android reconnects the notification listener. This does not apply to a phone.", "name" to name)
        companionBusy -> when (companionState) {
            CompanionApproval.State.WAITING -> tr("Waiting for {name}…", "name" to name)
            CompanionApproval.State.CHOOSING -> tr("Choose your Mac in Android’s companion-device approval.")
            else -> tr("Checking the selected Mac…")
        }
        companionState == CompanionApproval.State.FAILED -> tr("Approval did not complete. Check Bluetooth on both devices and try again.")
        companionHost == null && contentHeld -> tr("Connect to your paired Mac to allow sensitive notifications. While a companion device is linked, message text, buttons, pictures, and chat messages are held back, because Android does not say which notifications are sensitive. A notification can still show the app name. A phone does not receive the held text.")
        companionHost == null -> tr("Connect to your paired Mac to allow sensitive notifications.")
        !access -> tr("Allow Notification access first.")
        core.link.ble -> tr("Connect over Wi-Fi or USB to approve sensitive notifications.")
        !companionBluetooth -> tr("Turn on Bluetooth and allow Nearby devices to approve your Mac.")
        contentHeld -> tr("A companion-device link can let TwinDesk see notification text that Android would otherwise hold back. There is no public Android API that says which notifications those are, so message text, buttons, pictures, and chat messages are held back until you approve {name}. A notification can still show the app name. A phone does not inherit that approval.", "name" to name)
        else -> tr("Approving {name} lets TwinDesk send that Mac the original notification text, including security codes. Until then, Android is not supposed to give an untrusted listener that text. TwinDesk cannot check what was removed. This approval does not apply to a phone. App filters and hidden text still apply.", "name" to name)
    }
    val silence = core.silence.view()
    val shown = core.notifs.shown
    val taskRoute = core.link.currentTrustedRoute()
    val taskOn = core.taskAlerts.enabled
    val taskCanNotify = core.taskAlerts.canNotify
    val taskHint = if (taskCanNotify)
        tr("Receive completion alerts for tasks you start on {name}.", "name" to name)
    else tr("Allow notifications in Android settings to receive task alerts.")
    val (_, askTaskNotify) = runtimeGrantAction(core, ctx,
        if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList(),
        notifications = true)
    if (!supported) Note(
        tr("This version of TwinDesk can’t read notifications, as Play Protect restricts downloaded apps. ") +
            tr("Once wireless debugging is set up, install the full version from the Phone page on {name}. Your settings and pairings are kept.", "name" to name),
        "warn",
    )
    else if (!access) Note(tr("Allow Notification access to show this {device}’s notifications on {name}.", "name" to name, "device" to "phone"), "warn")
    SettingsGroup {
        DirHead(me, true, name, false)
        SettingsSwitchRow(tr("Show this {device}’s notifications on {name}", "name" to name, "device" to "phone"), tr("{count} sent", "count" to sent), outOn, first = true) { core.sync.set("notifs", "out", it) }
        SettingsSwitchRow(tr("Hide the message text"), tr("Only the app name and title are shown on {name}", "name" to name), hideText) { core.store.setFlag("notifs.hideText", it); core.notifs.messagePrefsChanged(); core.changed() }
        if (supported && !access) SettingsRow(tr("Notification access"), tr("Required to read notifications")) { Primary(tr("Allow")) { ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) } }
        if (companion.supported) {
            SettingsSwitchRow(tr("Sensitive notifications"), companionHint, protectedReady, enabled = canToggleSensitive) { on ->
                if (on) companion.begin { sender -> approve.launch(IntentSenderRequest.Builder(sender).build()) }
                else companionHost?.let { companion.forget(it.id) }
            }
            if (companionBusy || companionState == CompanionApproval.State.RECOVERY || (companionApproved && !protectedReady)) {
                SettingsRow(tr("Companion approval"), first = true) {
                    if (companionBusy) Secondary(tr("Cancel")) { companion.cancel() }
                    else if (companionApproved) Secondary(tr("Remove approval")) { companion.forget(companionHost.id) }
                    else Secondary(tr("Try again")) { companion.retryRecovery() }
                }
            }
        }
        if (!supported && !paired) SettingsRow(tr("Wireless debugging"), tr("Set it up, then install the full version from {name}", "name" to name)) { Primary(tr("Guide")) { Guide.open.value = true } }
    }
    SettingsGroup {
        DirHead(name, false, me, true)
        SettingsSwitchRow(tr("Show {name}’s notifications here", "name" to name), tr("{count} shown", "count" to shown), inOn, first = true) { core.sync.set("notifs", "in", it) }
        if (isComputer(core.host?.os)) {
            SettingsSwitchRow(tr("Task alerts"), taskHint, taskOn) { on ->
                core.taskAlerts.setEnabled(taskRoute, on)
                if (on && !core.taskAlerts.canNotify) {
                    if (Build.VERSION.SDK_INT >= 33 &&
                        ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                    ) {
                        askTaskNotify()
                    } else {
                        val intent = if (Notify.nm(ctx).areNotificationsEnabled()) {
                            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                .putExtra(Settings.EXTRA_CHANNEL_ID, Notify.CH_TASK)
                        } else {
                            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                        }
                        runCatching { ctx.startActivity(intent) }
                    }
                }
            }
            if (core.host?.os == "mac") {
                // One captured target for the name, the row values and the action: a welcome in
                // between must not leave the row describing one Mac and switching another.
                val laptopHost = core.host?.takeIf { it.os == "mac" }
                val laptopRoute = core.link.currentTrustedRoute()
                    ?.takeIf { laptopHost != null && it.id == laptopHost.id && it.fp == laptopHost.fp }
                val laptopName = laptopHost?.name ?: name
                val laptopOn = core.laptopPower.enabledFor(laptopHost)
                val laptopCanNotify = core.laptopPower.canNotify
                val laptopSupported = core.laptopPower.supportedFor(laptopRoute)
                val laptopModuleOn = core.moduleOn("notifications") && "notifications" !in Modules.off(core.store)
                val laptopHint = when {
                    !laptopCanNotify -> tr("Allow notifications in Android settings to receive battery alerts.")
                    !laptopSupported -> tr("Shows once {name} reports a laptop battery on this connection.", "name" to laptopName)
                    else -> tr("Get one alert when {name} reaches 20% on battery power. Charges to 25% reset the alert. Idle connections can delay it.", "name" to laptopName)
                }
                // A saved grant can always be turned off; a new one only where it could work now.
                SettingsSwitchRow(tr("Low laptop battery"), laptopHint, laptopOn,
                    enabled = laptopOn || (laptopSupported && laptopModuleOn)) { on ->
                    val accepted = core.laptopPower.setEnabled(laptopRoute, laptopHost, on)
                    if (accepted && on && !core.laptopPower.canNotify) {
                        if (Build.VERSION.SDK_INT >= 33 &&
                            ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                        ) {
                            askTaskNotify()
                        } else {
                            val intent = if (Notify.nm(ctx).areNotificationsEnabled()) {
                                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                                    .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                    .putExtra(Settings.EXTRA_CHANNEL_ID, Notify.CH_LAPTOP_POWER)
                            } else {
                                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                    .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                            }
                            runCatching { ctx.startActivity(intent) }
                        }
                    }
                }
            }
        }
    }
    // Each app on its own (#102): every app on the phone, as a block list or an allow list (AppCards.kt).
    if (core.notifs.supported) NotifAppsCard(core, name)
    if (silence.peer) SilenceCard(core, silence, name)
    HistoryCard(core, "notifs") // History.kt
    // The computer's notifications shown here, newest first (all of them: History's own view).
    val recent = core.history.notifs().take(8)
    if (recent.isNotEmpty()) SettingsGroup(tr("Recent")) {
        recent.forEachIndexed { i, e ->
            SettingsRow(listOf(e.app, e.title).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { e.text.take(80) }, e.text.replace('\n', ' ').take(140), first = i == 0)
        }
    }
}

// Silence together (Silence.kt), with a Mac: this phone's Do not disturb and the Mac's Focus, each
// way its own switch here and on the Mac. Only "silenced or not" is shared. Do Not Disturb access
// is asked for only by the button, and each hint says what is so, not what was wished. This phone
// is silenced with a rule of TwinDesk's own, so the person's Do not disturb and modes are never changed.
@Composable
private fun SilenceCard(core: Core, s: Silence.View, name: String) {
    val ctx = LocalContext.current
    val failed = s.remote == true && s.last?.r == "failed"
    val sendHint = when {
        !s.send -> tr("Only whether it is silenced is shared, never which mode")
        !s.known -> tr("{name} needs a newer TwinDesk", "name" to name)
        !s.peerFollow -> tr("Switch it on on {name} too", "name" to name)
        !s.peerSet -> tr("Finish setting it up on {name}", "name" to name)
        s.ack == "applied" -> tr("{name} is silenced too", "name" to name)
        s.ack == "kept" -> tr("{name} was silenced already", "name" to name)
        s.ack == "overridden" -> tr("Turned off on {name}: left off", "name" to name)
        s.ack == "failed" || s.ack == "refused" -> tr("{name} couldn’t be silenced", "name" to name)
        else -> tr("While Do not disturb or a mode is on here")
    }
    val followHint = when {
        !s.follow -> tr("Do not disturb you turned on yourself is never turned off")
        !s.canSet -> tr("Needs Do Not Disturb access")
        s.ruleOff -> tr("TwinDesk’s Do not disturb rule is off in Settings")
        !s.known -> tr("{name} needs a newer TwinDesk", "name" to name)
        !s.peerSend -> tr("Switch it on on {name} too", "name" to name)
        !s.peerRead -> tr("Finish setting it up on {name}", "name" to name)
        s.stale -> tr("Do not disturb turned on for {name} couldn’t be turned off", "name" to name)
        s.leased -> tr("This phone is silenced with {name}", "name" to name)
        s.overridden -> tr("You turned it off: left off until {name} is off and on again", "name" to name)
        failed && s.last?.why == "flapping" -> tr("Stopped: it kept being turned off")
        failed -> tr("Do not disturb couldn’t be turned on")
        s.remote == true && s.state == true -> tr("Do not disturb was on already: left alone")
        else -> tr("Only while {name} is connected", "name" to name)
    }
    SettingsGroup(tr("Silence together")) {
        SettingsSwitchRow(tr("Silence {name} when this phone is on Do not disturb", "name" to name), sendHint, s.send, first = true) { core.silence.set("send", it) }
        SettingsSwitchRow(tr("Silence this phone when {name} is in a Focus", "name" to name), followHint, s.follow) { core.silence.set("follow", it) }
        if (s.follow && !s.canSet) SettingsRow(tr("Do Not Disturb access"), tr("TwinDesk adds its own Do not disturb rule and never changes yours")) {
            Primary(tr("Allow")) { runCatching { ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)) } }
        }
    }
}

// ---- Files ----

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FilesPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val ctx = LocalContext.current
    val name = them(core)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> if (uris.isNotEmpty()) core.files.send(core.files.describe(uris), "send") }
    val pickCopy = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> if (uris.isNotEmpty()) core.fclip.copy(core.files.describe(uris)) }
    PageHead(tr("Files"), tr("Send, copy and drag files between your devices."))
    LocalSendOffers(core, v) // a LocalSend-compatible device asking: before everything else
    if (host == null) {
        NotConnected(core, v)
        WaitingToSend(core, v) // files sent while away, with or without a computer connected now
        return LocalSendCards(core, v) // these need no computer
    }

    core.fclip.incoming?.let { o ->
        SettingsGroup(tr("Copied on {name}", "name" to name)) {
            SettingsRow(if (o.names.size == 1) o.names[0] else tr("{count} items", "count" to o.names.size), FileClip.size(o.bytes), first = true) {
                Primary(tr("Copy")) { core.fclip.fetch(o.id, save = false) }
                Secondary(tr("Save")) { core.fclip.fetch(o.id, save = true) }
            }
        }
    }

    SettingsGroup(tr("Send to {name}", "name" to name)) {
        SettingsRow(tr("Send files"), tr("Saved to the Downloads folder on {name}. You can also share from any app.", "name" to name), first = true) { Primary(tr("Choose…")) { pick.launch("*/*") } }
        SettingsRow(tr("Copy files"), tr("Choose files, then paste them anywhere on {name} with ⌃⌥V", "name" to name)) { Secondary(tr("Choose…")) { pickCopy.launch("*/*") } }
        // Drag files here from another app (split screen or a floating window).
        var over by remember { mutableStateOf(false) }
        val target = remember {
            object : DragAndDropTarget {
                override fun onEntered(event: DragAndDropEvent) { over = true }
                override fun onExited(event: DragAndDropEvent) { over = false }
                override fun onEnded(event: DragAndDropEvent) { over = false }
                override fun onDrop(event: DragAndDropEvent): Boolean {
                    over = false
                    val e = event.toAndroidDragEvent()
                    (ctx as? android.app.Activity)?.requestDragAndDropPermissions(e)
                    val clip = e.clipData ?: return false
                    val uris = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                    if (uris.isNotEmpty()) core.bg.execute { core.files.send(core.files.describe(uris), "send") }
                    else clip.getItemAt(0)?.text?.toString()?.let { core.clip.sendText(it) }
                    return true
                }
            }
        }
        OutlinedCard(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp).fillMaxWidth()
                .dragAndDropTarget(shouldStartDragAndDrop = { ev -> ev.mimeTypes().isNotEmpty() }, target = target),
            colors = CardDefaults.outlinedCardColors(containerColor = if (over) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, if (over) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Ico.files, null, tint = if (over) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
                Text(
                    if (over) tr("Drop to send to {name}", "name" to name) else tr("Or drag files here"),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (over) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
            }
        }
    }
    SettingsGroup(tr("From {name}", "name" to name)) {
        SettingsRow(tr("Drag across the screen edge"), tr("Files you drag to this {device} are saved in Downloads › TwinDesk", "device" to "phone"), first = true)
        SettingsRow(tr("Copy on {name} with ⌃⌥C", "name" to name), tr("Paste the files here, or save them to this {device}", "device" to "phone"))
        SettingsRow(tr("Drop on the phone window"), tr("Files dropped on this phone’s window on {name} are saved to this {device}", "name" to name, "device" to "phone"))
    }

    val moving = core.files.sending.map { Triple(tr("Sending {file}", "file" to it.name), Files.pct(it.sent, it.bytes), it.id) } +
        core.files.receiving.map { Triple(tr("Receiving {files}", "files" to trCount(it.count, "file")), Files.pct(it.got, it.bytes), it.id) }
    if (moving.isNotEmpty() || core.fclip.status.isNotEmpty()) SettingsGroup(tr("In progress")) {
        for ((label, pct, id) in moving) {
            SettingsRow("$label · $pct%") {
                if (core.files.sending.any { it.id == id && it.canPause }) Secondary(tr("Pause")) { core.files.pause(id) }
                Secondary(tr("Cancel")) { core.files.cancel(id) }
            }
            LinearProgressIndicator(progress = { pct / 100f }, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
        }
        if (core.fclip.status.isNotEmpty()) SettingsRow(core.fclip.status)
    }
    WaitingToSend(core, v)
    if (core.files.recent.isNotEmpty()) SettingsGroup(tr("Recent")) {
        core.files.recent.take(10).forEachIndexed { i, r -> SettingsRow(r, "", first = i == 0) }
        SettingsRow(tr("Clear this list"), tr("Only the list here. The files stay where they are.")) { Secondary(tr("Clear")) { core.files.clearRecent() } }
        SettingsRow(tr("Downloads"), "") { Secondary(tr("Show")) { ctx.startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
    }
    LocalSendCards(core, v)
}

// Files waiting to go (Files.Waiting): sent while away, paused, cut off; Resume, Remove, and how long
// they're kept.
@Composable
private fun WaitingToSend(core: Core, v: Int) {
    SettingsGroup(tr("Waiting to send")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision: Remove and Resume show at once
        core.files.waiting.forEachIndexed { i, w ->
            val earlier = core.files.waitingEarlier(w)
            SettingsRow(w.name, when {
                earlier -> tr("From an earlier pairing")
                w.paused -> tr("Paused")
                else -> tr("Waiting for {device}", "device" to w.hostName)
            }, first = i == 0) {
                if (w.paused && !earlier) Primary(tr("Resume")) { core.files.resume(w.id) }
                Secondary(tr("Remove")) { core.files.forget(w.id) }
            }
        }
        val hours = core.files.keepHours
        val label = when (hours) { 0 -> tr("Off"); 1 -> tr("1 hour"); 168 -> tr("1 week"); else -> tr("1 day") }
        SettingsRow(tr("Keep files to send"), tr("Sent while the computer isn’t connected, or cut off: they go when it’s back") + " · " + label, first = core.files.waiting.isEmpty()) {
            Secondary(tr("Change")) { core.files.setKeepHours(when (hours) { 0 -> 1; 1 -> 24; 24 -> 168; else -> 0 }) }
        }
    }
}

// ---- Sound ----

@Composable
private fun SoundPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val me = core.store.deviceName
    PageHead(tr("Sound"), tr("Play audio from one device on the other."))
    if (core.host == null) NotConnected(core, v)
    else WifiGate(core, tr("Sound"))
    SettingsGroup {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(name, false, me, true)
        SettingsSwitchRow(tr("Play {name}’s sound on this {device}", "name" to name, "device" to "phone"), if (core.macSound.playing) tr("Playing") else "", core.sync.get("audio", "in"), first = true) { core.sync.set("audio", "in", it) }
    }
    SettingsGroup {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(me, true, name, false)
        SettingsSwitchRow(tr("Play {device}’s sound on {name}", "name" to name, "device" to "phone"), soundHint(core), core.sync.get("audio", "out"), first = true) { core.sync.set("audio", "out", it) }
        SettingsSwitchRow(tr("Only on {name}", "name" to name), tr("Without wireless debugging, this phone turns its media volume down while its sound plays there, and back up after."), Quiet.on(core)) { Quiet.setOn(core, it) }
        SoundStart(core)
    }
    Note(tr("Audio from screen sharing plays in the screen view. See Screen › Playback."))
}

// This device's sound there: through wireless debugging, else captured here (Sound.kt).
private fun soundHint(core: Core) = when {
    core.sound.on -> tr("Playing on the other device. Stop it from the notification.")
    core.sound.error.isNotEmpty() -> core.sound.error
    else -> tr("Uses wireless debugging when available. Otherwise, TwinDesk asks to capture audio each time.")
}

// The computer is waiting for the capture: Start here, as in the notification.
@Composable
private fun SoundStart(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    if (core.mirror.wanted && !core.mirror.on) SettingsRow(tr("Show this screen"), core.mirror.error.ifEmpty { tr("Android asks once to share the screen") }) { Primary(tr("Start")) { core.sound.start(ctx) } }
    else if (core.mirror.on) SettingsRow(tr("Screen shared"), tr("Close its window on the computer, or Stop, to end it.")) { Secondary(tr("Stop")) { core.sound.stop() } }
    if (core.sound.wanted && !core.sound.on) SettingsRow(tr("Start the sound"), tr("Android asks for permission to capture audio")) { Primary(tr("Start")) { core.sound.start(ctx) } }
    else if (core.sound.on) SettingsRow(tr("Captured sound"), if (Quiet.on(core)) tr("This phone stays quiet while it plays on the computer.") else tr("Audio also plays on this phone. Use wireless debugging to play it only on the computer.")) { Secondary(tr("Stop")) { core.sound.stop() } }
}

// ---- General ----

// General › Modules (Modules.kt): a switch per page but Overview, Connection, General and About.
// Exit-and-start-again applies them (the process holds the set it started with).
@Composable
private fun ModulesCard(core: Core) {
    val ctx = LocalContext.current
    var off by remember { mutableStateOf(Modules.off(core.store)) }
    var open by rememberSaveable { mutableStateOf(false) } // the list's open state survives a fold
    val all = Tab.entries.filter { it.name.lowercase() !in Modules.FIXED }
    MacCard(tr("Modules")) {
        MacRow(
            tr("Modules"),
            if (open) tr("A module that’s off isn’t loaded at all: no page, no menu items, nothing running. General, About, Connection and Overview are always on.")
            else tr("{on} of {all} on", "on" to all.count { it.name.lowercase() !in off }, "all" to all.size),
            first = true, onClick = { open = !open },
        ) { Text(if (open) tr("Done") else tr("Choose"), color = pal.accent, fontSize = 14.sp) }
        if (off != core.modulesAtStart) MacRow(tr("Restart to apply"), tr("Modules load or unload when TwinDesk starts")) { Primary(tr("Restart")) { Modules.restart(ctx) } }
        if (open) for (t in Tab.entries) {
            val id = t.name.lowercase()
            if (id == "files" || id == "photos") {
                SwitchRow(tr(t.title), "", id !in off) {
                    Modules.set(core.store, id, it)
                    off = Modules.off(core.store)
                    if (id == "files") core.localSend.start()
                    if (id == "photos") core.photos.modulesChanged()
                }
                continue
            }
            if (id in Modules.FIXED) continue
            SwitchRow(tr(t.title), "", id !in off) {
                Modules.set(core.store, id, it)
                if (id == "notifications") core.taskAlerts.modulesChanged()
                if (id == "notifications") core.laptopPower.modulesChanged()
                off = Modules.off(core.store)
            }
        }
    }
}

// General › Linked with Android (CompanionLink.kt): Android's companion device link with a computer.
@Composable
private fun LinkedCard(core: Core, v: Int) {
    val ctx = LocalContext.current
    if (!CompanionLink.supported(ctx)) return
    var rev by remember { mutableStateOf(0) }
    val linked = remember(v, rev) { CompanionLink.linked(ctx) }
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult(),
    ) { CompanionLink.watch(ctx); rev++; core.changed() }
    MacCard(tr("Linked with Android")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(
            if (linked.isEmpty()) tr("Link a computer") else tr("Link another computer"),
            tr("Android then keeps TwinDesk running and connected in the background, without asking about battery optimization. Open TwinDesk on the computer, with Bluetooth on, or pair them over Bluetooth"),
            first = true,
        ) {
            Secondary(tr("Link…")) {
                CompanionLink.link(ctx, { ask.launch(androidx.activity.result.IntentSenderRequest.Builder(it).build()) }) { err ->
                    android.widget.Toast.makeText(ctx, if (err.isBlank()) tr("No computer found nearby") else tr("Couldn’t link: {error}", "error" to err), android.widget.Toast.LENGTH_LONG).show()
                }
            }
        }
        linked.forEach { l ->
            MacRow(l.name, tr("Linked")) { TextButton(onClick = { CompanionLink.remove(ctx, l); rev++ }) { Text(tr("Remove"), color = pal.accent) } }
        }
        if (linked.isNotEmpty() && CompanionLink.canWatch()) SwitchRow(
            tr("Start TwinDesk when it’s near"),
            tr("Android watches for it over Bluetooth: when it shows up, TwinDesk starts and goes back to the session it was in"),
            CompanionLink.near(ctx),
        ) { CompanionLink.setNear(ctx, it); rev++ }
    }
}

// Settings' sections, as the system's Settings lists them: an icon, the name and what's in it; a
// tap opens that section (Back, or its title's arrow, comes back to the list).
private class SettingsSection(val id: String, val label: String, val hint: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val colors: List<Color>)

@Composable
private fun SettingsList(sections: List<SettingsSection>, pick: (String) -> Unit) {
    MacCard {
        sections.forEachIndexed { i, x ->
            Column {
                if (i > 0) Box(Modifier.padding(start = 60.dp).fillMaxWidth().height(0.5.dp).background(pal.line))
                Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { pick(x.id) }.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Tile(x.icon, x.colors, 30)
                    Column(Modifier.weight(1f)) {
                        Text(x.label, color = pal.text, fontSize = 15.5.sp, fontWeight = FontWeight.Medium)
                        Text(x.hint, color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                    Icon(Ico.right, null, tint = pal.muted, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

// An open section's title, with the way back to the list.
@Composable
private fun SectionHead(title: String, back: () -> Unit) {
    androidx.activity.compose.BackHandler(onBack = back)
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp, top = 6.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(androidx.compose.foundation.shape.CircleShape).clickable(onClick = back), contentAlignment = Alignment.Center) {
            Icon(Ico.left, tr("Back"), tint = pal.accent, modifier = Modifier.size(20.dp))
        }
        Text(title, color = pal.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun GeneralPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val ctx = LocalContext.current
    val name = them(core)
    var dev by rememberSaveable { mutableStateOf(core.store.deviceName) } // a typed name survives a fold
    // Settings in sections: the list first; only the open one's cards are built (and asked for what they show).
    var tab by rememberSaveable { mutableStateOf("") }
    val sections = listOf(
        SettingsSection("general", tr("General"), tr("Startup, this {device}, page order, modules and notification", "device" to "phone"), Ico.general, listOf(Color(0xFFAEAEB2), Color(0xFF636366))),
        SettingsSection("connections", tr("Connections"), tr("Reconnecting, network, Bluetooth, paired computers and Tailscale"), Ico.link, listOf(Color(0xFF5AC8FA), Color(0xFF0A84FF))),
        SettingsSection("permissions", tr("Permissions"), tr("What TwinDesk may use on this {device}", "device" to "phone"), Ico.shield, listOf(Color(0xFF5EE07A), Color(0xFF30B94D))),
        SettingsSection("unlock", tr("Unlock"), tr("Biometric unlock"), Ico.lock, listOf(Color(0xFFFFB340), Color(0xFFFF9500))),
        SettingsSection("security", tr("Security"), tr("Banking apps"), Ico.shield, listOf(Color(0xFFFF6961), Color(0xFFFF3B30))),
        SettingsSection("appearance", tr("Appearance"), tr("Theme, accent colour and language"), Ico.display, listOf(Color(0xFFBF5AF2), Color(0xFF5E5CE6))),
    ).filter { it.id != "unlock" || core.unlock.settingsAvailable }
    if (tab.isEmpty() || sections.none { it.id == tab }) {
        PageHead(tr("General"), "")
        SettingsList(sections) { tab = it }
        return
    }
    SectionHead(sections.first { it.id == tab }.label) { tab = "" }
    if (tab == "general") {
        MacCard(tr("Startup")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Run in the background"), if (core.background) tr("Stays connected while TwinDesk is closed, and starts with the phone") else tr("Connected only while TwinDesk is open"), core.background, first = true) { core.background = it }
        }
    }
    // Connections (#143): quiet links (Link.kt) and reconnecting with TwinDesk closed.
    if (tab == "connections") {
        MacCard(tr("Connections")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Prioritize performance over battery life"), if (core.performance) tr("Checks the connection every second, even when nothing is in use") else tr("Checks an idle connection every few minutes, and immediately when a feature starts"), core.performance, first = true) { core.performance = it }
            SwitchRow(tr("Reconnect in the background"), if (core.reconnectBg) tr("Restores a dropped connection while TwinDesk is closed") else tr("Restores a dropped connection when TwinDesk opens"), core.reconnectBg) { core.reconnectBg = it }
        }
        LinkedCard(core, v) // CompanionLink.kt
        EmbeddedNetworkCard(core, v)
        DeskModeCard(core)
        TailscaleCard(core, v) // #161 (Tailnet.kt)
    }
    // Arrange (Arrange.kt): the pages' order, and which are in the bottom bar.
    if (tab == "general") {
        MacCard(tr("Page order")) {
            MacRow(tr("Arrange the pages"), tr("Which are in the bottom bar, and in what order. Or hold the bar"), first = true) { Secondary(tr("Arrange…")) { NavOrder.open.value = true } }
        }
        ModulesCard(core)
    }
    val pm = ctx.getSystemService(PowerManager::class.java)
    @Composable
    fun Setup(label: String, hint: String, done: Boolean, action: String, first: Boolean = false, onClick: () -> Unit) =
        MacRow(label, hint, first) { if (done) Pill(tr("Allowed"), "good") else Primary(action, onClick) }
    // Bluetooth and Wi-Fi Direct, for a computer not on this network.
    val nearbyPerms = (Ble.permissions() + BleServe.permissions() + Direct.permission()).distinct()
    val nearbyAllowed = nearbyPerms.all { RuntimeGrant.granted(ctx, it) }
    val (nearbyAction, askNearby) = runtimeGrantAction(core, ctx, nearbyPerms)
    val (notifyAction, askNotify) = runtimeGrantAction(core, ctx,
        if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList(),
        notifications = true)
    val (micAction, askMic) = runtimeGrantAction(core, ctx, listOf(Manifest.permission.RECORD_AUDIO))
    // Every permission and feature in one place: each is asked for only when switched on elsewhere,
    // or here.
    if (tab == "permissions") MacCard(tr("Permissions")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        Setup(tr("Notifications"), tr("Incoming files, pairing requests and connection status"),
            RuntimeGrant.notificationsEnabled(ctx), notifyAction, onClick = askNotify)
        Setup(tr("Microphone"), tr("Record voice notes and share this {device}’s sound", "device" to "phone"),
            RuntimeGrant.granted(ctx, Manifest.permission.RECORD_AUDIO), micAction, onClick = askMic)
        // Calls, Messages, Photos and Files on $name (Hub): what each needs, asked here too.
        for ((what, hint) in listOf(
            "calls" to tr("Answer and make calls on {name}", "name" to name),
            "messages" to tr("Read and send texts on {name}", "name" to name),
            "media" to tr("Your photos and videos on {name}", "name" to name),
            "files" to tr("Browse this {device}’s storage and shared folders on {name}", "device" to "phone", "name" to name),
        )) {
            val perm = core.hub.perm(what)
            if (perm == "none") MacRow(Hub.label(what), if (what == "files") tr("Requires Android 11 or later") else tr("Requires the full version of TwinDesk (install it from {name})", "name" to name))
            else Setup(Hub.label(what), if (perm == "partial") tr("Partially allowed · {hint}", "hint" to hint) else hint, perm == "ok", tr("Allow")) { core.hub.askHere(what) }
        }
        if (core.notifs.supported) Setup(tr("Notification access"), tr("Show this {device}’s notifications on {name}", "name" to name, "device" to "phone"), core.notifs.hasAccess, tr("Allow")) {
            ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        } else MacRow(tr("Notification access"), tr("Requires the full version of TwinDesk (install it from {name})", "name" to name))
        Setup(tr("Battery optimization"), tr("Exempts TwinDesk so {name} can connect at any time", "name" to name), pm.isIgnoringBatteryOptimizations(ctx.packageName), tr("Allow")) {
            @Suppress("BatteryLife")
            ctx.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}")))
        }
        MacRow(
            tr("Wireless debugging"),
            when {
                core.adb.paired -> tr("Paired with {name} for screen, sound, mouse and keyboard", "name" to name)
                core.link.ble -> tr("Requires Wi-Fi (currently connected over Bluetooth)")
                core.adb.wifiDebugging && !core.adb.setupNeeded -> tr("Paired with {name} · Reconnecting…", "name" to name)
                core.adb.wifiDebugging -> tr("On · Not yet paired with {name}", "name" to name)
                else -> tr("Used for screen, sound, mouse and keyboard with {name}", "name" to name)
            },
        ) {
            @Suppress("UNUSED_EXPRESSION") v // the controls lambda is remembered separately
            if (core.adb.paired) Pill(tr("Paired"), "good")
            else if (core.link.ble) Pill(tr("Wi-Fi only"), "muted")
            else {
                if (!core.adb.wifiDebugging) Secondary(tr("Turn on")) { core.adb.turnOn() }
                Primary(tr("Guide")) { Guide.open.value = true }
            }
        }
        // Without a computer (Elevate.kt): the same grants through Shizuku, if the person has it.
        val el = remember(v) { Elevate.state(ctx) }
        if (Elevate.supported) MacRow(
            tr("Without a computer"),
            when {
                Elevate.last.isNotEmpty() -> Elevate.last
                core.adb.canEnable -> tr("Already granted")
                el == Elevate.State.Missing -> tr("Grant what the computer would, on this phone, with Shizuku (free and open source)")
                el == Elevate.State.Stopped -> tr("Start Shizuku in its app, then come back and Grant")
                else -> tr("Grants what the computer would, through Shizuku")
            },
        ) {
            @Suppress("UNUSED_EXPRESSION") v
            when {
                core.adb.canEnable && Elevate.last.isEmpty() -> Pill(tr("Allowed"), "good")
                el == Elevate.State.Missing -> Secondary(tr("Get Shizuku")) { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://shizuku.rikka.app/download/"))) } }
                el == Elevate.State.Stopped -> Secondary(tr("Open Shizuku")) { ctx.packageManager.getLaunchIntentForPackage(Elevate.SHIZUKU)?.let { runCatching { ctx.startActivity(it) } } }
                else -> Primary(if (Elevate.busy) tr("Granting…") else tr("Grant")) { Elevate.grant(ctx, core) }
            }
        }
        // Off until switched on (Adb.autoOffEnabled): only what TwinDesk switched on goes off again.
        SwitchRow(
            tr("Turn off wireless debugging when disconnected"),
            when {
                !core.adb.canEnable -> tr("2 minutes after {name} disconnects, when TwinDesk turned it on", "name" to name)
                core.adb.autoOffEnabled -> tr("Off 2 minutes after {name} disconnects, on again when it reconnects. Not applied when you turned it on yourself", "name" to name)
                else -> tr("Stays on after {name} disconnects", "name" to name)
            },
            core.adb.autoOffEnabled, enabled = core.adb.canEnable,
        ) { core.adb.setAutoOff(it) }
        val lanBlocked = core.discovery.lanBlocked
        Setup(
            tr("Nearby devices"),
            if (lanBlocked) tr("Android is blocking TwinDesk from your Wi-Fi network. Set Nearby devices to Allow") else tr("Bluetooth and Wi-Fi Direct, when {name} isn’t on this network", "name" to name),
            nearbyAllowed && !lanBlocked,
            if (lanBlocked) tr("Open permissions") else nearbyAction,
        ) {
            if (lanBlocked) ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
            else askNearby()
        }
        if (core.input.supported) Setup(tr("Mouse and keyboard"), tr("Accessibility service: control from {name} without wireless debugging", "name" to name), core.input.on, tr("Allow")) { core.input.openSettings() }
        else MacRow(tr("Mouse and keyboard"), tr("Uses wireless debugging. The Accessibility service requires the full version of TwinDesk"))
        Setup(tr("Display over other apps"), tr("Shows the pointer from {name}", "name" to name), core.pointer.allowed, tr("Allow")) {
            ctx.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${ctx.packageName}")))
        }
        if (Build.VERSION.SDK_INT >= 30) Setup(tr("All files access"), tr("Wallpaper on {name}, Files and shared folders", "name" to name), android.os.Environment.isExternalStorageManager(), tr("Allow")) {
            ctx.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${ctx.packageName}")))
        }
    }
    if (tab == "appearance") {
        AppearanceCard()
        LanguageCard(core)
    }
    if (tab == "general") MacCard(tr("This device")) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("Device name"), color = pal.text, fontSize = 15.sp)
            Text(tr("How other devices see this one"), color = pal.muted, fontSize = 12.5.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(dev, { dev = it }, singleLine = true, modifier = Modifier.weight(1f),
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = pal.text), shape = RoundedCornerShape(8.dp))
                Secondary(tr("Save")) { core.store.setDeviceName(dev); core.changed() }
            }
        }
    }
    if (tab == "general") MacCard(tr("Charging limit alert")) {
        @Suppress("UNUSED_EXPRESSION") v
        val saved = core.store.chargeLimit
        var draft by rememberSaveable(saved) { mutableStateOf(if (saved == 0) "" else saved.toString()) }
        // Blank saves 0 (off). Digits only, so "+80" or a stray sign is not a limit.
        val percent = if (draft.isEmpty()) 0 else draft.takeIf { it.all(Char::isDigit) }?.toIntOrNull()?.takeIf { it in 1..100 }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("Get a notification when charging reaches the limit."), color = pal.muted, fontSize = 12.5.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(draft, { draft = it }, singleLine = true, modifier = Modifier.weight(1f),
                    label = { Text(tr("Battery percentage")) }, placeholder = { Text(tr("Off")) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), isError = percent == null)
                TextButton(enabled = percent != null && percent != saved, onClick = {
                    if (percent != null) {
                        core.store.chargeLimit = percent
                        core.changed()
                    }
                }) { Text(tr("Save")) }
            }
            Text(tr("Enter 1–100, or leave blank to turn off."), color = pal.muted, fontSize = 12.5.sp)
        }
        if (saved != 0 && !RuntimeGrant.notificationsEnabled(ctx)) Setup(tr("Notifications"), "", false, notifyAction, onClick = askNotify)
    }
    if (tab == "general") {
        NotifButtonsCard(core) // TwinDesk's notification: which buttons (QuickActions.kt)
    }
    if (tab == "security") {
        BankCard(core, v) // banking apps: debugging off and TwinDesk closes (BankGuard.kt)
    }
    if (tab == "unlock") {
        // Keep the switch for paired older hosts and for disabling a saved opt-in.
        MacCard(tr("Biometric unlock")) {
            val u = core.unlock
            SwitchRow(tr("Biometric unlock"), when {
                !u.supported() -> tr("Set up a fingerprint on this phone first")
                u.on && u.state != null -> tr("Add this phone on the computer: Phone unlock › Add a device")
                u.on -> ""
                else -> tr("Off: computers can’t ask this phone to unlock them")
            }, u.on, first = true) { u.on = it }
        }
    }
    if (tab == "connections") {
        MacCard(tr("Network and Bluetooth")) {
            @Suppress("UNUSED_EXPRESSION") v
            BleSwitch(core, tr("Requires the Nearby devices permission"), first = true, revision = v)
            SwitchRow(tr("Turn off Bluetooth on Wi-Fi connections"), if (core.bleWifiOff) tr("While connected to {name} over the same Wi-Fi network", "name" to name)
                else tr("Bluetooth stays on as a fallback if Wi-Fi drops"), core.bleWifiOff) { core.store.setFlag("bleWifiOff", it); core.changed() }
            val n = core.net
            if (n.state != "idle") MacRow(tr("Wi-Fi Direct"), when (n.state) {
                "asking", "hosting" -> tr("Starting a direct Wi-Fi link…")
                "joining" -> tr("Joining {name}’s Wi-Fi Direct link…", "name" to name)
                "joined" -> tr("Connected to {name} over Wi-Fi Direct", "name" to name)
                "failed" -> n.error
                else -> ""
            })
        }
    }
    MacCard(tr("Diagnostics")) {
        @Suppress("UNUSED_EXPRESSION") v
        SwitchRow(
            tr("Share TwinDesk diagnostic logs"),
            tr("Keep a short TwinDesk activity log and let your connected computer read it. Computers you allow in its Debug settings can read it too."),
            core.debugLog.enabled, first = true,
        ) { core.debugLog.setEnabled(it) }
        core.debugLog.failedSetting?.let { requested ->
            val saveError = tr("Couldn’t save the diagnostic log setting")
            MacRow(saveError, "") {
                Secondary(tr("Try again")) { core.debugLog.setEnabled(requested) }
            }
        }
    }
    if (core.hosts().isNotEmpty()) MacCard(tr("Paired computers")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        core.hosts().forEachIndexed { i, h ->
            MacRow(h.name, if (core.host?.id == h.id) (if (core.link.wired) tr("Connected over USB") else if (core.link.ble) tr("Connected over Bluetooth") else tr("Connected")) else tr("Last address: {address}", "address" to h.address), first = i == 0) {
                if (core.host?.id == h.id) Pill(tr("Online"), "good")
                TextButton(onClick = { core.forget(h.id) }) { Text(tr("Forget"), color = pal.muted) }
            }
        }
    }
}


// The phone's hero card: one surface with a faint tint of the accent (no inner shade, no
// gradient), so nothing in it asks for attention; its buttons are white pills on it.
@Composable
private fun HeroCard(content: @Composable ColumnScope.() -> Unit) {
    val p = pal
    val dark = p.text.luminance() > 0.5f
    val bg = androidx.compose.ui.graphics.lerp(p.card, p.accent, if (dark) 0.07f else 0.05f)
    val soft = p.copy(chip = if (dark) Color.White.copy(alpha = 0.08f) else Color.White)
    Column(Modifier.padding(bottom = 18.dp).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(bg)) {
        androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides soft) { content() }
    }
}

@Composable
internal fun SessionSummary(core: Core, version: Int, showScreen: Boolean) {
    @Suppress("UNUSED_EXPRESSION") version
    val host = core.host
    val phone = core.peer.takeIf { host == null && it.connected }
    val name = host?.name ?: phone?.peerName ?: return
    val phoneId = phone?.peerId
    val isCurrent = {
        if (host != null) core.host?.id == host.id
        else core.host == null && core.peer.connected && core.peer.peerId == phoneId
    }

    // The session's status is written once, in the shell's top bar (linkStatus): the hero card
    // used to say it again, and the sidebar's device card a third time.
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (host != null) Ico.display else Ico.phone, null, tint = pal.text, modifier = Modifier.size(30.dp))
            Text(name, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = pal.text, modifier = Modifier.weight(1f))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (showScreen && (host != null || phone?.can("screen") == true)) {
                Button(
                    onClick = {
                        if (isCurrent()) {
                            if (phone != null) PeerScreen.view(phone, core.ctx)
                            else core.ctx.startActivity(Intent(core.ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(tr("Show screen")) }
            }
            if (host != null) {
                val onWifi = core.net.wanted("user") || core.net.linked
                if (onWifi || core.link.ble) {
                    OutlinedButton(
                        onClick = {
                            if (isCurrent()) {
                                if (onWifi) core.net.drop() else core.net.need("user")
                                core.changed()
                            }
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(if (onWifi) tr("Back to Bluetooth") else tr("Connect with Wi-Fi Direct")) }
                }
            }
            OutlinedButton(
                onClick = { if (isCurrent()) { if (phone != null) phone.disconnect() else core.disconnect() } },
                modifier = Modifier.heightIn(min = 48.dp),
            ) { Text(tr("Disconnect")) }
        }
    }
    // Wireless debugging not set up (or off): one line under Connected, with the way to fix it.
    // Reached anyway (adb's TCP mode, on a direct Wi-Fi link): nothing to fix.
    // Over Bluetooth: greyed out, it only works over Wi-Fi.
    val adbBle = core.link.ble
    if (host != null && !core.adb.paired && (adbBle || core.adb.setupNeeded || !core.adb.wifiDebugging)) Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp).clip(RoundedCornerShape(8.dp)).background(if (adbBle) pal.line.copy(alpha = 0.35f) else pal.warn.copy(alpha = 0.12f)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            if (adbBle) tr("Wireless debugging requires Wi-Fi. You’re connected to {name} over Bluetooth.", "name" to host.name)
            else if (!core.adb.needed) tr("Wireless debugging isn’t in use. {name} shows and controls this screen through TwinDesk; set it up for phone apps in windows and the camera.", "name" to host.name)
            else if (core.adb.setupNeeded) tr("Wireless debugging isn’t set up. {name} uses it to show and control this screen.", "name" to host.name)
            else tr("Wireless debugging is off. {name} uses it to show and control this screen.", "name" to host.name),
            color = if (adbBle) pal.muted else pal.text, fontSize = 12.5.sp, lineHeight = 17.sp, modifier = Modifier.weight(1f).padding(end = 8.dp),
        )
        if (!adbBle) { if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true } else Secondary(tr("Turn on")) { core.adb.turnOn() } }
    }
}

// ---- About ----

@Composable
private fun AboutPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Logo(110)
        Text("TwinDesk", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = pal.text, modifier = Modifier.padding(top = 10.dp))
        val build = BuildConfig.FORK_BUILD.toString().padStart(3, '0')
        Text(tr("Version {version}", "version" to "${BuildConfig.VERSION_NAME} ($build)"), color = pal.muted)
        Text(tr("Use your computer and phone together as one workspace."), color = pal.muted, modifier = Modifier.padding(top = 6.dp, bottom = 20.dp))
    }
    val ctx = LocalContext.current
    val open = { url: String -> ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    val u = core.updates
    if (!BuildConfig.UPDATER) SettingsGroup(tr("Updates")) {
        SettingsRow("TwinDesk", tr("Version {current}. F-Droid installs new versions.", "current" to u.current), first = true)
    } else SettingsGroup(tr("Updates")) {
        @Suppress("UNUSED_EXPRESSION") v
        SettingsRow(
            "TwinDesk",
            when {
                u.checking -> tr("Checking…")
                u.error.isNotEmpty() -> tr("Couldn’t check: {error}", "error" to u.error)
                u.available -> tr("{latest} is available. You have {current}. ", "latest" to u.latest, "current" to u.current) + (u.download?.let { tr("Download {name}", "name" to it.name) } ?: tr("Opens the release page"))
                u.noReleases -> tr("Version {current}. No releases are available yet.", "current" to u.current)
                u.checkedAt > 0 -> tr("Up to date · checked {time}", "time" to java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(u.checkedAt)))
                else -> tr("Version {current}", "current" to u.current)
            },
            first = true,
        ) {
            @Suppress("UNUSED_EXPRESSION") v
            if (u.available && u.download != null) {
                // In place, over this TwinDesk: no reinstall.
                val label = when (u.stage) {
                    "downloading" -> tr("Downloading… {percent}%", "percent" to (u.progress * 100).toInt())
                    "installing" -> tr("Installing…")
                    else -> tr("Install now")
                }
                Primary(label) { if (u.stage != "downloading" && u.stage != "installing") u.installNow() }
                Secondary(tr("Download")) { u.open() } // the APK from GitHub, in the browser
            } else if (u.available) Primary(tr("Download")) { u.open() }
            if (!u.checking) Secondary(tr("Check now")) { u.checkNow() }
        }
        if (u.installError.isNotEmpty()) SettingsRow(tr("Couldn’t update"), u.installError)
        SettingsSwitchRow(tr("Check automatically"), tr("Looks for new releases on GitHub every few hours"), u.auto) { u.auto = it }
        SettingsSwitchRow(tr("Install automatically"), tr("Downloads a new version and installs it when no computer is connected. Settings and permissions stay"), u.install) { u.install = it }
    }
    if (BuildConfig.UPDATER) ForkUpdateCard(core, v)
    SettingsGroup(tr("Made by")) {
        SettingsRow("Inuka Asith", "inukaasith.vercel.app", first = true) { Secondary(tr("Portfolio")) { open("https://inukaasith.vercel.app") } }
        SettingsRow(tr("Source code"), "github.com/alexfoxtm/TwinDesk") { Secondary("GitHub") { open("https://github.com/alexfoxtm/TwinDesk") } }
        SettingsRow(tr("Releases"), tr("Downloads for this fork")) { Secondary(tr("Open")) { open("https://github.com/alexfoxtm/TwinDesk/releases") } }
        SettingsRow(tr("Upstream releases"), tr("InukaAsith/TwinDesk builds are a different app. They are not installed as updates.")) { Secondary(tr("Open")) { open("https://github.com/InukaAsith/TwinDesk/releases") } }
    }
    SettingsGroup(tr("License")) {
        SettingsRow(tr("GNU General Public License v3"), tr("Free and open source. Copyright © 2026 inukaasith"), first = true) {
            Secondary(tr("Read")) { open("https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE") }
        }
        SettingsRow(tr("Screen, input and sound over wireless debugging"), "scrcpy-server (Apache-2.0)")
        SettingsRow(tr("Network"), "OkHttp (Apache-2.0)")
        SettingsRow(tr("Files with LocalSend-compatible apps"), "LocalSend Protocol v2.2. No LocalSend code is included. TwinDesk is not affiliated with LocalSend.")
    }
    Text(tr("Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰"), color = pal.muted, fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp))
}

@Composable
private fun ForkUpdateCard(core: Core, version: Int) {
    @Suppress("UNUSED_EXPRESSION") version
    val update = core.updates.fork
    val mac = core.link.host?.takeIf { it.os == "mac" && core.link.connected && !core.link.ble }
    val offered = update.offer?.let { "${it.version} (${it.build.toString().padStart(3, '0')})" }
    val hint = when (update.stage) {
        "checking" -> tr("Checking…")
        "current" -> tr("Up to date")
        "downloading" -> tr("Downloading… {percent}%", "percent" to (update.progress * 100).toInt())
        "installing" -> tr("Installing…")
        "error" -> update.error.ifEmpty { tr("Couldn’t update") }
        "offered" -> offered ?: ""
        "ready" -> listOfNotNull(offered, update.error.takeIf { it.isNotEmpty() }).joinToString(" · ")
        else -> mac?.let { tr("On {name}", "name" to it.name) } ?: tr("Connect to your Mac to check for a fork update.")
    }
    SettingsGroup {
        SettingsRow(tr("Update from your Mac"), hint, first = true) {
            when (update.stage) {
                "offered" -> Primary(tr("Download")) { update.download() }
                "downloading" -> Secondary(tr("Cancel")) { update.cancel() }
                "ready" -> Primary(tr("Install now")) { update.installNow() }
                "checking", "installing" -> Unit
                else -> if (mac != null) Secondary(tr("Check now")) { update.checkNow() }
            }
        }
    }
}


@Composable
internal fun <T> SetupGate(
    focusGains: State<Int>,
    inputs: (Boolean, Int, Int) -> Any,
    readItems: () -> T,
    shouldShow: (T) -> Boolean,
    content: @Composable (T) -> Unit,
): Boolean {
    val ctx = LocalContext.current
    var visible by remember { mutableStateOf(true) }
    var tick by remember { mutableStateOf(0) }
    val permissionInputs = inputs(visible, tick, focusGains.value)
    val items = remember(ctx, permissionInputs) { readItems() }
    val showSetup = shouldShow(items)
    SideEffect { visible = showSetup }
    if (showSetup) {
        SetupRefreshEffect { tick++ }
        content(items)
    }
    return showSetup
}

@Composable
internal fun SetupRefreshEffect(refresh: () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val currentRefresh by androidx.compose.runtime.rememberUpdatedState(refresh)
    LaunchedEffect(lifecycle) { refreshSetupWhileResumed(lifecycle) { currentRefresh() } }
}

internal suspend fun refreshSetupWhileResumed(lifecycle: Lifecycle, refresh: () -> Unit) {
    lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
        while (true) {
            kotlinx.coroutines.delay(1500)
            refresh()
        }
    }
}
