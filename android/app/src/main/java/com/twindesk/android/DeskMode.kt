// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Bundle
import android.view.Window
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.core.content.ContextCompat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.util.Date

internal class DeskScreenAwake(private val window: Window) {
    private val original = window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0

    fun update(enabled: Boolean, plugged: Boolean, resumed: Boolean) {
        if (original || enabled && plugged && resumed) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
}

// What Desk mode offers, kept out of the composables so each rule is testable: a quick action
// shows while its computer is connected and the feature is on, and a tap acts only for that same
// computer, still connected, with the feature still on, so a stale control sends nothing.
internal object DeskActions {
    fun mediaReady(connected: Boolean, mediaOn: Boolean): Boolean = connected && mediaOn

    fun deckReady(connected: Boolean, offered: Boolean, deckOn: Boolean): Boolean = connected && offered && deckOn

    fun mediaAllowed(shownHostId: String?, currentHostId: String?, connected: Boolean, mediaOn: Boolean): Boolean =
        allowed(shownHostId, currentHostId, connected, mediaOn)

    fun deckAllowed(shownHostId: String?, currentHostId: String?, connected: Boolean, offered: Boolean, deckOn: Boolean): Boolean =
        offered && allowed(shownHostId, currentHostId, connected, deckOn)

    // The computer shown when the control was drawn is the one in front, still connected, and the
    // feature is still on.
    fun allowed(shownHostId: String?, currentHostId: String?, connected: Boolean, featureOn: Boolean): Boolean =
        shownHostId != null && shownHostId == currentHostId && connected && featureOn

    // The track's title, or the honest idle title when the computer sends no track.
    fun mediaTitle(now: PcMedia.Now?): String = now?.title?.takeIf { it.isNotEmpty() } ?: tr("Nothing playing")

    // The line under the title: the artist and app, else the computer's own name; with no track
    // it says nothing is playing on that computer.
    fun mediaSubtitle(now: PcMedia.Now?, hostName: String): String {
        if (now == null) return tr("No music is playing on {name}", "name" to hostName)
        return listOfNotNull(now.artist.ifEmpty { null }, now.app.ifEmpty { null }).joinToString(" · ").ifEmpty { hostName }
    }

    fun toggleLabel(now: PcMedia.Now?): String = if (now?.playing == true) tr("Pause") else tr("Play")

    // A transport tap sends its own command only for the computer the control was drawn for,
    // still connected with Media on, and only through the route captured when it was drawn:
    // sendFor refuses a route the link has since replaced. Returns whether the sender took it.
    fun mediaCommand(shownHostId: String?, currentHostId: String?, connected: Boolean, mediaOn: Boolean, route: Link.TrustedRoute?, command: String, send: (Link.TrustedRoute, String) -> Boolean): Boolean {
        if (!mediaAllowed(shownHostId, currentHostId, connected, mediaOn)) return false
        if (route == null) return false
        return send(route, command)
    }

    // The icon on the accent fill: white unless that is under 3:1 (the green, orange and teal
    // accents are about 2:1), then the dark ink, so a meaningful icon stays readable.
    fun onAccent(fill: Color): Color = if (contrast(Color.White, fill) >= 3f) Color.White else Color(0xFF101014)

    // The same white-or-ink choice for small text, which needs 4.5:1 rather than the icon's 3:1.
    fun onAccentText(fill: Color): Color = if (contrast(Color.White, fill) >= 4.5f) Color.White else Color(0xFF101014)

    private fun contrast(a: Color, b: Color): Float {
        val x = a.luminance()
        val y = b.luminance()
        return (maxOf(x, y) + 0.05f) / (minOf(x, y) + 0.05f)
    }
}

// The Deck opened from Desk mode gets its own activity entry, so an existing Deck elsewhere in
// the task cannot take Desk's place: a singleTask Deck is reused and clears everything above it.
// It is the same Deck screen and behaviour, launched ordinarily on top, so Back and its × return
// to the clock. Every other caller keeps the singleTask DeckActivity through its open().
class DeskDeckActivity : DeckActivity()

internal fun deckIntent(context: Context): Intent = Intent(context, DeskDeckActivity::class.java)

// What the Desk screen draws, read from the live session in one Compose scope. The revision is
// read here on purpose: host, connection, the track and the offer are plain getters, so a scope
// that reads only them is skipped and keeps an old host, an old title or enabled-looking controls.
internal data class DeskSnapshot(
    val host: Host?,
    val route: Link.TrustedRoute?,
    val connected: Boolean,
    val mediaReady: Boolean,
    val track: PcMedia.Now?,
    val deckReady: Boolean,
)

@Composable
internal fun deskSnapshot(core: Core): DeskSnapshot {
    val version by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") version
    val host = core.host
    val connected = host != null && core.link.connected
    val mediaReady = DeskActions.mediaReady(connected, core.moduleOn("media"))
    return DeskSnapshot(
        host = host,
        // The exact paired session shown: socket, host id and fingerprint. A later connection
        // to another computer makes this route stop matching, so its commands are refused.
        route = core.link.currentTrustedRoute(),
        connected = connected,
        mediaReady = mediaReady,
        track = core.pcMedia.now.takeIf { mediaReady },
        deckReady = DeskActions.deckReady(connected, core.deck.offered, core.moduleOn("deck")),
    )
}

@Composable
fun DeskModeCard(core: Core) {
    val context = LocalContext.current
    MacCard(tr("Desk mode")) {
        MacRow(tr("Clock, music and quick actions while this {device} is on your desk.", "device" to "phone"), first = true) {
            TextButton(onClick = { context.startActivity(Intent(context, DeskModeActivity::class.java)) }) { Text(tr("Open")) }
        }
        SwitchRow(
            tr("Keep screen on while charging"),
            tr("Uses the screen’s normal timeout when unplugged."),
            core.store.flag("desk.awake", false),
        ) {
            core.store.setFlag("desk.awake", it)
            core.changed()
        }
    }
}

class DeskModeActivity : ComponentActivity() {
    private lateinit var core: Core
    private lateinit var awake: DeskScreenAwake
    private var resumed = false
    private var plugged by mutableStateOf(false)
    private var battery by mutableStateOf<Int?>(null)

    private val power = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            battery = if (level >= 0 && scale > 0) (100L * level / scale).toInt().coerceIn(0, 100) else null
            refreshAwake()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        core = Core.get(this)
        awake = DeskScreenAwake(window)
        ContextCompat.registerReceiver(this, power, IntentFilter(Intent.ACTION_BATTERY_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED)
        TwinService.start(this)
        val fold = FoldWindow(this)
        setContent {
            val mediaEnabled = core.moduleOn("media")
            LaunchedEffect(mediaEnabled) { core.pcMedia.desk(resumed && mediaEnabled) }
            Theme { fold.Content {
                FoldLayout(Modifier.background(pal.content).safeDrawingPadding(), content = {
                    DeskModeScreen(core, battery, plugged, ::finish, ::openFiles)
                })
            } }
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        MainActivity.shown = true
        core.foreground(reconnect = false)
        core.pcMedia.desk(core.moduleOn("media"))
        refreshAwake()
    }

    override fun onPause() {
        resumed = false
        MainActivity.shown = false
        refreshAwake()
        core.pcMedia.desk(false)
        core.background()
        super.onPause()
    }

    override fun onDestroy() {
        unregisterReceiver(power)
        super.onDestroy()
    }

    private fun refreshAwake() {
        awake.update(core.store.flag("desk.awake", false), plugged, resumed)
    }

    private fun openFiles() {
        if (!core.moduleOn("files")) return
        startActivity(Intent(this, MainActivity::class.java).putExtra("tab", "Files")
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}

@Composable
private fun DeskModeScreen(core: Core, battery: Int?, plugged: Boolean, close: () -> Unit, files: () -> Unit) {
    var clock by androidx.compose.runtime.remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            clock = System.currentTimeMillis()
            delay(1_000)
        }
    }
    val context = LocalContext.current
    val shown = deskSnapshot(core)
    val host = shown.host
    val track = shown.track
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 650.dp
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Space.s24),
            verticalArrangement = Arrangement.spacedBy(Space.s24),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(tr("Desk mode"), color = pal.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                TextButton(onClick = close) { Text(tr("Close")) }
            }
            val clockFace: @Composable () -> Unit = {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                    Text(android.text.format.DateFormat.getTimeFormat(context).format(Date(clock)), color = pal.text,
                        fontSize = if (wide) 76.sp else 52.sp, fontWeight = FontWeight.Light, textAlign = TextAlign.Center)
                    Text(DateFormat.getDateInstance(DateFormat.FULL).format(Date(clock)), color = pal.muted, textAlign = TextAlign.Center)
                    battery?.let {
                        Text(tr("Battery {percent}%", "percent" to it) + if (plugged) " · " + tr("Plugged in") else "", color = pal.muted)
                    }
                    if (!plugged && core.store.flag("desk.awake", false)) Text(tr("Plug in to keep the screen on"), color = pal.muted, textAlign = TextAlign.Center)
                }
            }
            val controls: @Composable () -> Unit = {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                    Text(host?.name ?: tr("Open TwinDesk to connect to a computer"), color = pal.muted)
                    if (shown.mediaReady && host != null) {
                        // As on the Media page: the transport stays usable with no track, and only
                        // the title is missing (Nothing playing), never the controls.
                        Text(DeskActions.mediaTitle(track), color = pal.text, fontWeight = FontWeight.SemiBold, fontSize = TypeSize.s22)
                        Text(DeskActions.mediaSubtitle(track, host.name), color = pal.muted)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                            val canMedia = DeskActions.mediaAllowed(host.id, core.host?.id, core.link.connected, core.moduleOn("media"))
                            // The route captured with this snapshot, not whatever is connected when
                            // the tap runs: a replaced session refuses the command instead of
                            // sending it to the new computer.
                            val route = shown.route
                            val command = { a: String ->
                                DeskActions.mediaCommand(host.id, core.host?.id, core.link.connected, core.moduleOn("media"), route, a) { r, cmd ->
                                    core.pcMedia.control(cmd, r)
                                    true
                                }
                            }
                            DeskMediaButton(Ico.prev, tr("Previous"), canMedia, Modifier.weight(1f)) { command("previous") }
                            DeskMediaButton(if (track?.playing == true) Ico.pause else Ico.play, DeskActions.toggleLabel(track), canMedia, Modifier.weight(1f), accent = true) { command("toggle") }
                            DeskMediaButton(Ico.next, tr("Next track"), canMedia, Modifier.weight(1f)) { command("next") }
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                        Button(
                            onClick = {
                                if (core.host?.id == host?.id && core.link.connected && core.moduleOn("remote") && core.remote.allowed != false)
                                    context.startActivity(Intent(context, RemoteActivity::class.java).putExtra("mode", "pad"))
                            },
                            enabled = shown.connected && core.moduleOn("remote") && core.remote.allowed != false,
                            modifier = Modifier.weight(1f),
                        ) { Text(tr("Touchpad")) }
                        Button(onClick = files, enabled = core.moduleOn("files"), modifier = Modifier.weight(1f)) { Text(tr("Files")) }
                    }
                    if (shown.deckReady) {
                        Button(
                            onClick = {
                                if (DeskActions.deckAllowed(host?.id, core.host?.id, core.link.connected, core.deck.offered, core.moduleOn("deck")))
                                    context.startActivity(deckIntent(context))
                            },
                            // The default white label is only about 2:1 on the green, orange and
                            // teal accents; small text needs 4.5:1.
                            colors = androidx.compose.material3.ButtonDefaults.buttonColors(contentColor = DeskActions.onAccentText(pal.accent)),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(Ico.deck, null, modifier = Modifier.size(18.dp))
                            Text(tr("Open Deck"), modifier = Modifier.padding(start = Space.s8))
                        }
                    }
                }
            }
            if (wide) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s32)) {
                Column(Modifier.weight(1f)) { clockFace() }
                Column(Modifier.weight(1f)) { controls() }
            } else {
                clockFace()
                controls()
            }
        }
    }
}

// A media transport control with a fixed size, so a larger font never pushes it off the row:
// the icon carries the translated label as its description.
@Composable
private fun DeskMediaButton(icon: ImageVector, label: String, enabled: Boolean, modifier: Modifier = Modifier, accent: Boolean = false, onClick: () -> Unit) {
    Box(
        modifier.height(56.dp).clip(MaterialTheme.shapes.large)
            .background(if (accent) pal.accent.copy(alpha = if (enabled) 1f else 0.35f) else pal.chip)
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, tint = if (accent) DeskActions.onAccent(pal.accent).copy(alpha = if (enabled) 1f else 0.4f) else pal.text.copy(alpha = if (enabled) 1f else 0.4f), modifier = Modifier.size(24.dp))
    }
}
