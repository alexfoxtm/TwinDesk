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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
internal fun AuroraTopBar(peer: String, live: Boolean, waiting: Boolean, modifier: Modifier = Modifier) {
    val edge = pal.edge
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp)
            .background(pal.panel)
            .drawBehind {
                drawLine(edge, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.dp.toPx())
            }
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .testTag("shell-top-bar"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Spacer(Modifier.weight(1f))
        Row(
            Modifier.widthIn(max = 220.dp).heightIn(min = 32.dp)
                .clip(RoundedCornerShape(20.dp))
                .border(1.dp, pal.edge, RoundedCornerShape(20.dp))
                .padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Dot(when { live -> pal.good; waiting -> pal.warn; else -> pal.faint }, 6)
            Text(
                peer, color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 6.dp),
            )
        }
    }
}

@Composable
internal fun AuroraCommandBar(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier
            .shadow(6.dp, shape, ambientColor = Color.Black.copy(alpha = 0.08f), spotColor = Color.Black.copy(alpha = 0.16f))
            .then(if (focused) Modifier.border(2.dp, pal.accent, shape) else Modifier)
            .clip(shape)
            .background(Brush.horizontalGradient(AuroraStrip))
            .padding(1.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(pal.panel)
            .onFocusChanged { focused = it.isFocused }
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .heightIn(min = 48.dp)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

@Composable
internal fun AuroraDeviceCard(device: ShellDevice, modifier: Modifier = Modifier, onClick: (ShellDevice) -> Unit) {
    val shape = RoundedCornerShape(13.dp)
    val edge = pal.edge
    val accent = pal.accent
    val selectedEdge = androidx.compose.ui.graphics.lerp(edge, accent, 0.58f)
    var focused by remember { mutableStateOf(false) }
    val dark = pal.text.luminance() > 0.5f
    Row(
        modifier.fillMaxWidth().heightIn(min = 60.dp)
            .clip(shape)
            .background(pal.panel)
            .then(if (device.connected) Modifier.auroraCanvas(dark) else Modifier)
            .border(1.dp, when { focused -> accent; device.connected -> selectedEdge; else -> edge }, shape)
            .clickable(role = Role.Button, onClick = { onClick(device) })
            .onFocusChanged { focused = it.isFocused }
            .semantics { selected = device.connected }
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (device.phone) Ico.phone else Ico.display, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Column(Modifier.padding(start = 10.dp).weight(1f)) {
            Text(device.name, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val sub = shellDeviceSubtitle(device)
            if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Dot(
            when {
                device.connected -> pal.good
                device.waiting -> pal.warn
                else -> pal.faint
            },
            6,
        )
    }
}

@Composable
internal fun AuroraPairCard(modifier: Modifier = Modifier, onClick: () -> Unit) {
    val edge = pal.edge
    val accent = pal.accent
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().heightIn(min = 60.dp)
            .clip(RoundedCornerShape(13.dp))
            .drawBehind {
                drawRoundRect(
                    color = if (focused) accent else edge,
                    style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 7f))),
                    cornerRadius = CornerRadius(13.dp.toPx(), 13.dp.toPx()),
                )
            }
            .clickable(role = Role.Button, onClick = onClick)
            .onFocusChanged { focused = it.isFocused }
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.link, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Text(
            tr("Pair a device"), color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
            modifier = Modifier.padding(start = 10.dp),
        )
    }
}

@Composable
internal fun AuroraDeviceGrid(core: Core, version: Int, onConnection: Boolean, openOverview: () -> Unit, openConnection: () -> Unit) {
    @Suppress("UNUSED_EXPRESSION") version
    val devices = shellDevicesFrom(core).filterNot { it.connected }
    val showAdd = auroraShowsPairCard(onConnection)
    if (devices.isEmpty() && !showAdd) return
    Column(Modifier.padding(bottom = 16.dp)) {
        Text(tr("Devices"), color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val cols = auroraDeviceColumns(maxWidth.value)
            val extra = if (showAdd) 1 else 0
            val count = devices.size + extra
            val rows = (count + cols - 1) / cols
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (row in 0 until rows) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
    Column(Modifier.padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (device in devices) AuroraDeviceCard(device) { activateShellDevice(core, it, openOverview) }
    }
}

@Composable
internal fun AuroraSectionLabel(name: String) {
    Text(
        name.uppercase(Locale.forLanguageTag(I18n.lang)),
        color = pal.muted,
        fontSize = 10.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.8.sp,
        maxLines = 1,
        modifier = Modifier.padding(start = 9.dp, top = 11.dp, bottom = 3.dp),
    )
}

@Composable
internal fun AuroraThisPhone(name: String, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(pal.panel)
            .border(1.dp, pal.edge, RoundedCornerShape(12.dp))
            .padding(horizontal = 9.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ico.phone, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Column(Modifier.padding(start = 9.dp)) {
            Text(name, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tr("This phone"), color = pal.muted, fontSize = 11.sp, maxLines = 1)
        }
    }
}
