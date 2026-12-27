// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Aurora shell for the phone, a fold, and a tablet. The colours, device cards, sidebar and
// command follow shared/aurora-shell.css and shared/aurora-shell.js. A card acts only while that
// same id is still the device it was drawn for.
package com.twindesk.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale

internal val AuroraSide = 210.dp

internal val AuroraStrip = listOf(
    Color(0xFFFF3D9A), Color(0xFF8A5CFF), Color(0xFF2FD6FF), Color(0xFF3DFFA8), Color(0xFFFFB340),
)

internal data class AuroraNamed(val id: String, val name: String)

internal enum class DeviceAct { Overview, ConnectComputer, ConnectPhone }

internal enum class DeviceSub { ConnectedVia, PhoneConnected, Connecting, Requesting, Nearby }

// One rendered device. [act] is what a tap does, and only for this [id].
internal data class ShellDevice(
    val id: String,
    val name: String,
    val phone: Boolean,
    val connected: Boolean,
    val waiting: Boolean,
    val sub: DeviceSub,
    val via: String = "",
    val rttMs: Long? = null,
    val act: DeviceAct,
)

internal fun shellDevices(
    connectedHost: AuroraNamed?,
    via: String,
    rttMs: Long?,
    linkState: String,
    linkHostId: String?,
    computers: List<Pair<AuroraNamed, Boolean>>,
    peerSession: AuroraNamed?,
    peerOn: Boolean,
    phones: List<Pair<AuroraNamed, Boolean>>,
    waitingFor: String,
): List<ShellDevice> {
    val list = mutableListOf<ShellDevice>()
    if (connectedHost != null) list += ShellDevice(
        connectedHost.id, connectedHost.name, false, true, false, DeviceSub.ConnectedVia, via, rttMs, DeviceAct.Overview,
    )
    if (peerSession != null) list += ShellDevice(
        peerSession.id, peerSession.name, true, true, false, DeviceSub.PhoneConnected, act = DeviceAct.Overview,
    )
    for ((computer, near) in computers) {
        if (!near || computer.id == connectedHost?.id) continue
        val connecting = linkState == "connecting" && linkHostId == computer.id
        list += ShellDevice(
            computer.id, computer.name, false, false, connecting,
            if (connecting) DeviceSub.Connecting else DeviceSub.Nearby,
            act = DeviceAct.ConnectComputer,
        )
    }
    if (peerOn) for ((phone, paired) in phones) {
        if (!paired || phone.id == peerSession?.id) continue
        val waiting = waitingFor == phone.id
        list += ShellDevice(
            phone.id, phone.name, true, false, waiting,
            if (waiting) DeviceSub.Requesting else DeviceSub.Nearby,
            act = DeviceAct.ConnectPhone,
        )
    }
    return list
}

internal fun shellDevicesFrom(core: Core): List<ShellDevice> {
    val host = core.host
    val link = core.link
    val peer = core.peer
    return shellDevices(
        connectedHost = host?.let { AuroraNamed(it.id, it.name) },
        via = core.net.via,
        rttMs = link.rttMs,
        linkState = link.state,
        linkHostId = link.host?.id,
        computers = core.hosts().map { AuroraNamed(it.id, it.name) to core.isNear(it.id) },
        peerSession = if (peer.connected && host == null) AuroraNamed(peer.peerId, peer.peerName) else null,
        peerOn = peer.on,
        phones = if (peer.on) peer.nearby().map { AuroraNamed(it.id, it.name) to peer.isPaired(it.id) } else emptyList(),
        waitingFor = peer.waitingFor,
    )
}

// A tap uses the list built at the tap, so a card whose device left cannot select a namesake.
internal fun matchingDevice(devices: List<ShellDevice>, id: String, act: DeviceAct) =
    devices.firstOrNull { it.id == id && it.act == act }

internal fun activateShellDevice(core: Core, device: ShellDevice, openOverview: () -> Unit) {
    val live = matchingDevice(shellDevicesFrom(core), device.id, device.act) ?: return
    when (live.act) {
        DeviceAct.Overview -> openOverview()
        DeviceAct.ConnectComputer -> {
            val host = core.hosts().firstOrNull { it.id == live.id && core.isNear(it.id) } ?: return
            if (core.peer.connected) core.peer.disconnect()
            if (core.host != null) core.switchTo(host) else core.connect(host)
        }
        DeviceAct.ConnectPhone -> {
            val found = core.peer.nearby().firstOrNull { it.id == live.id && core.peer.isPaired(it.id) } ?: return
            core.peer.connect(found)
        }
    }
}

internal fun auroraDeviceColumns(widthDp: Float) = maxOf(1, (widthDp / 206f).toInt())

internal fun auroraShowsPairCard(onConnection: Boolean) = !onConnection

// The line under a device's name. A connected computer gets none: the top bar's status chip
// already says how it is connected, and this card is the way to its Overview, with its dot.
@Composable
internal fun shellDeviceSubtitle(device: ShellDevice) = when (device.sub) {
    DeviceSub.ConnectedVia -> ""
    DeviceSub.PhoneConnected -> tr("Phone · Connected")
    DeviceSub.Connecting -> tr("Connecting…")
    DeviceSub.Requesting -> tr("Requesting connection…")
    DeviceSub.Nearby -> tr("Nearby · Tap to connect")
}

internal fun Modifier.auroraCanvas(dark: Boolean): Modifier = drawBehind {
    val glows = if (dark) listOf(
        Triple(Color(0x308A5CFF), Offset(size.width * 0.40f, size.height), size.minDimension * 0.55f),
        Triple(Color(0x1B2FD6FF), Offset(size.width, size.height), size.minDimension * 0.42f),
        Triple(Color(0x16FF3D9A), Offset(0f, size.height), size.minDimension * 0.36f),
    ) else listOf(
        Triple(Color(0x128A5CFF), Offset(size.width * 0.65f, size.height), size.minDimension * 0.48f),
        Triple(Color(0x162FD6FF), Offset(size.width * 0.96f, size.height * 0.95f), size.minDimension * 0.40f),
    )
    for ((color, center, radius) in glows) {
        if (radius <= 0f) continue
        drawCircle(
            brush = Brush.radialGradient(listOf(color, Color.Transparent), center, radius),
            radius = radius,
            center = center,
        )
    }
}

internal fun linkStatus(core: Core): String {
    val host = core.host
    val phone = core.peer.takeIf { host == null && it.connected }
    return when {
        host != null -> host.name + " · " + tr(core.net.via) + (core.link.rttMs?.let { " · $it ms" } ?: "")
        phone != null -> phone.peerName + " · " + tr("Phone")
        core.link.pair != null -> tr("Pairing…")
        core.link.state == "connecting" -> tr("Connecting…")
        else -> tr("Not connected")
    }
}

// The session status above the page. The page's own heading is its one title, so this bar never
// repeats it.
@Composable
internal fun AuroraTopBar(peer: String, live: Boolean, waiting: Boolean, modifier: Modifier = Modifier, showSearch: Boolean = false) {
    val edge = pal.edge
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp)
            .background(pal.panel)
            .drawBehind {
                drawLine(edge, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.dp.toPx())
            }
            .padding(horizontal = Space.s16, vertical = Space.s8)
            .testTag("shell-top-bar"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = if (showSearch) Arrangement.SpaceBetween else Arrangement.End,
    ) {
        // Share the header on sidebar layouts. A long peer name must leave Search a touch target.
        if (showSearch) AuroraSearchBar(Modifier.weight(1f).padding(end = Space.s12))
        Row(
            Modifier.then(if (showSearch) Modifier.weight(1f, fill = false) else Modifier)
                .heightIn(min = 32.dp)
                .clip(CircleShape)
                .border(1.dp, pal.edge, CircleShape)
                .padding(horizontal = Space.s12, vertical = Space.s4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Dot(when { live -> pal.good; waiting -> pal.warn; else -> pal.faint }, 6)
            Text(
                peer, color = pal.text, style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                maxLines = 2, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = Space.s8),
            )
        }
    }
}

@Composable
internal fun AuroraSearchBar(modifier: Modifier) {
    AuroraCommandBar(modifier, onClick = { Search.open.value = true }) {
        Icon(Ico.search, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Text(tr("Search settings and features"), color = pal.text, fontSize = TypeSize.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}

@Composable
internal fun AuroraCommandBar(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = MaterialTheme.shapes.medium
    Row(
        modifier
            .shadow(6.dp, shape, ambientColor = Color.Black.copy(alpha = 0.08f), spotColor = Color.Black.copy(alpha = 0.16f))
            .then(if (focused) Modifier.border(2.dp, pal.accent, shape) else Modifier)
            .clip(shape)
            .background(Brush.horizontalGradient(AuroraStrip))
            .padding(1.dp)
            .clip(RoundedCornerShape(11.dp)) /* optical: the bar's 12 less its 1 dp line */
            .background(pal.panel)
            .onFocusChanged { focused = it.isFocused }
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .heightIn(min = 48.dp)
            .padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s12),
        content = content,
    )
}

// One physical pixel of reflected light. Tint the surface itself so scrolling never needs
// a second rendering of the page behind the glass.
@Composable
internal fun Modifier.auroraGlass(focused: Boolean = false, live: Boolean = false): Modifier {
    val shape = MaterialTheme.shapes.extraLarge
    val dark = pal.text.luminance() > 0.5f
    val rim = Brush.linearGradient(listOf(
        Color.White.copy(alpha = if (dark) 0.32f else 0.95f),
        pal.edge,
        Color.White.copy(alpha = if (dark) 0.10f else 0.55f),
    ))
    val tint = if (live) lerp(pal.panel, pal.accent, 0.20f) else pal.panel
    return clip(shape)
        .background(Brush.linearGradient(listOf(pal.card.copy(alpha = 0.82f), tint.copy(alpha = 0.55f))))
        .then(
            if (focused) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, shape)
            else Modifier.border(Dp.Hairline, rim, shape),
        )
}

// inset: a card's own 16 on the page, 12 in the sidebar, where its icon lines up with the pages' icons.
@Composable
internal fun AuroraDeviceCard(device: ShellDevice, modifier: Modifier = Modifier, inset: Dp = Space.s16, onClick: (ShellDevice) -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().heightIn(min = 64.dp)
            .auroraGlass(focused, device.connected)
            .onFocusChanged { focused = it.isFocused }
            .clickable(role = Role.Button, onClick = { onClick(device) })
            .semantics { selected = device.connected }
            .padding(horizontal = inset, vertical = Space.s12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        Icon(if (device.phone) Ico.phone else Ico.display, null, tint = pal.text, modifier = Modifier.size(24.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.s2)) {
            Text(device.name, color = pal.text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!device.connected) Text(
                if (device.phone) tr("Phone") else tr("Computer"),
                color = pal.text, style = MaterialTheme.typography.labelMedium,
            )
            val sub = shellDeviceSubtitle(device)
            if (sub.isNotEmpty()) Text(sub, color = lerp(pal.muted, pal.text, 0.25f), style = MaterialTheme.typography.bodyMedium)
        }
        Dot(when {
            device.connected -> pal.good
            device.waiting -> pal.warn
            else -> pal.faint
        })
    }
}

@Composable
internal fun AuroraPairCard(modifier: Modifier = Modifier, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().heightIn(min = 64.dp)
            .auroraGlass(focused)
            .onFocusChanged { focused = it.isFocused }
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = Space.s16, vertical = Space.s12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s12),
    ) {
        Icon(
            Ico.plus, null, tint = Color.Black,
            modifier = Modifier.size(48.dp).shadow(Space.s4, CircleShape)
                .background(Color.White).border(Dp.Hairline, pal.edge, CircleShape).padding(Space.s12),
        )
        Text(tr("Pair a device"), color = pal.text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun AuroraDeviceGrid(core: Core, version: Int, onConnection: Boolean, openOverview: () -> Unit, openConnection: () -> Unit) {
    @Suppress("UNUSED_EXPRESSION") version
    val devices = shellDevicesFrom(core).filterNot { it.connected }
    val showAdd = auroraShowsPairCard(onConnection)
    if (devices.isEmpty() && !showAdd) return
    Column(Modifier.padding(bottom = Space.s16)) {
        Text(tr("Devices"), color = pal.text, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = Space.s16).semantics { heading() })
        Spacer(Modifier.height(Space.s8))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val cols = auroraDeviceColumns(maxWidth.value)
            val extra = if (showAdd) 1 else 0
            val count = devices.size + extra
            val rows = (count + cols - 1) / cols
            Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                for (row in 0 until rows) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                        for (col in 0 until cols) {
                            val index = row * cols + col
                            Box(Modifier.weight(1f)) {
                                when {
                                    index < devices.size -> AuroraDeviceCard(devices[index]) {
                                        activateShellDevice(core, it, openOverview)
                                    }
                                    showAdd && index == devices.size -> AuroraPairCard { openConnection() }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun AuroraDeviceColumn(core: Core, version: Int, openOverview: () -> Unit) {
    @Suppress("UNUSED_EXPRESSION") version
    val devices = shellDevicesFrom(core)
    if (devices.isEmpty()) return
    Column(Modifier.padding(bottom = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        for (device in devices) AuroraDeviceCard(device, inset = Space.s12) { activateShellDevice(core, it, openOverview) }
    }
}

@Composable
internal fun AuroraSectionLabel(name: String) {
    Text(
        name.uppercase(Locale.forLanguageTag(I18n.lang)),
        color = pal.muted,
        fontSize = TypeSize.s11,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.8.sp,
        maxLines = 1,
        modifier = Modifier.padding(start = Space.s12, top = Space.s12, bottom = Space.s4),
    )
}

@Composable
internal fun AuroraThisPhone(name: String, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp)
            .auroraGlass()
            .padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.phone, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Column(Modifier.padding(start = Space.s12)) {
            Text(name, color = pal.text, fontSize = TypeSize.s14, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tr("This phone"), color = pal.muted, fontSize = TypeSize.s11, maxLines = 1)
        }
    }
}
