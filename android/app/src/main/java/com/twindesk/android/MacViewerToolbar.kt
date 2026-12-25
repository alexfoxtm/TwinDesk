// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac viewer's overlay; its size never changes the WebView or the Extend display.
// One row, as wide as the pane allows (never wider): the host's name, the one-tap tools that fit
// (ViewerQuickTools.kt), Displays & desktops, View options, Keyboard, More and Close. A quick-tool group
// the person switched off on the Screen page's Viewer controls card waits in its menu instead.
package com.twindesk.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val chrome = Color(0xF5232427)
private val border = Color(0xFF494A4F)
private val muted = Color(0xFFC4C7CD)
private val accent = Color(0xFFA9C9FF)
private val chromeShape = RoundedCornerShape(Radius.r16)
private val menuColors = darkColorScheme(
    surface = Color(0xFF27282B), surfaceContainer = Color(0xFF27282B),
    onSurface = Color.White, onSurfaceVariant = muted, primary = accent,
)

internal data class ViewerMenuEntry(val label: String, val selected: Boolean, val action: () -> Unit)

private const val TITLE_MAX_DP = 224f
private val presetStyle = TextStyle(fontSize = TypeSize.s14, fontWeight = FontWeight.SemiBold)

@Composable
internal fun MacViewerToolbar(
    title: String,
    detail: String,
    menu: String,
    onMenu: (String) -> Unit,
    canDisplay: Boolean,
    canScale: Boolean,
    scale: String,
    canResolution: Boolean,
    resolution: String,
    onResolution: (Int) -> Unit,
    onScale: (String) -> Unit,
    dockReady: Boolean,
    onDock: () -> Unit,
    modes: List<String>,
    mode: String,
    displays: List<MacDisplay>,
    displayId: String,
    spaces: Boolean,
    onRow: Set<String>,
    onMode: (String) -> Unit,
    onDisplay: (String) -> Unit,
    onSpace: (String) -> Unit,
    keyboard: Boolean,
    onKeyboard: () -> Unit,
    touchpad: Boolean,
    onTouchpad: (Boolean) -> Unit,
    moreEntries: List<ViewerMenuEntry>,
    onStop: (() -> Unit)?,
    onClose: () -> Unit,
) {
    MaterialTheme(colorScheme = menuColors) {
        BoxWithConstraints {
            // The row's room for the quick tools: the pane's width less the bar's padding, the title at its
            // least and the buttons always there. What does not fit goes into View options and More.
            val density = LocalDensity.current
            val measurer = rememberTextMeasurer()
            val presetLabel = { id: String -> when (id) { "fill" -> tr("Fill"); "fit" -> tr("Fit"); else -> "100%" } }
            val quick = ViewerQuickTools.tools(canScale, scale, spaces, onScale, onSpace)
            val dockModes = dockReady && modes.isNotEmpty()
            val resolutions = canScale && canResolution
            val buttons = listOf(canDisplay || spaces, dockModes || resolutions, true, true, true).count { it }
            // The presets' labels as ViewerPreset draws them: this theme's text style, the phone's font size.
            val style = LocalTextStyle.current.merge(presetStyle)
            val row = ViewerQuickTools.row(quick, ViewerQuickTools.room(maxWidth.value, buttons),
                width = { tool ->
                    if (tool.id !in ViewerQuickTools.scalePresets) ViewerQuickTools.TOOL_DP
                    else maxOf(ViewerQuickTools.TOOL_DP,
                        with(density) { measurer.measure(presetLabel(tool.id), style, maxLines = 1).size.width.toDp().value } + 20f)
                },
                gap = ViewerQuickTools.GROUP_GAP_DP, onRow = onRow)
            // What does not fit goes into a menu already on the bar, never another button: the presets into
            // View options, or More without it; previous / next desktop into More, unless the Displays &
            // desktops menu (no Dock) has them.
            val viewOptions = dockModes || resolutions
            val presetsInView = row.scaleInMenu && viewOptions
            val presetsInMore = row.scaleInMenu && !viewOptions
            val spacesInMore = row.spacesInMenu && dockReady
            Row(Modifier.clip(chromeShape).background(chrome).border(1.dp, border, chromeShape)
                .barSurface().padding(horizontal = 6.dp, vertical = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                // It gives up width first (ellipsis), so the buttons at the end are never cut off.
                ViewerTitle(title, detail, Modifier.weight(1f, fill = false)
                    .padding(start = 10.dp, end = Space.s8).widthIn(max = TITLE_MAX_DP.dp))
                // One tap each: Fill, Fit and Actual size while sharing, previous and next desktop when this
                // viewer may switch them; as many groups as fit on the row.
                var group = ""
                for (tool in row.inline) {
                    val g = if (tool.id in ViewerQuickTools.scalePresets) "scale" else "spaces"
                    if (g != group) ViewerDivider()
                    group = g
                    val run = { onMenu(""); tool.run() }
                    when (tool.id) {
                        "prev" -> ViewerTool(tr("Previous desktop"), Ico.left, false, run)
                        "next" -> ViewerTool(tr("Next desktop"), Ico.right, false, run)
                        "fill" -> ViewerPreset(presetLabel(tool.id), tr("Fill"), tool.selected, run)
                        "fit" -> ViewerPreset(presetLabel(tool.id), tr("Fit"), tool.selected, run)
                        else -> ViewerPreset(presetLabel(tool.id), tr("Actual size"), tool.selected, run)
                    }
                }
                if (row.inline.isNotEmpty()) ViewerDivider()
                if (canDisplay || spaces) Box {
                    // With this Mac's desktop catalog the button opens the Dock (Dock.kt); Mirror and
                    // Extend are then in View options, previous / next desktop on the row or in More.
                    ViewerTool(tr("Displays & desktops"), Ico.display, menu == "display") {
                        if (dockReady) onDock() else onMenu("display")
                    }
                    FoldDropdownMenu(expanded = menu == "display" && !dockReady, onDismissRequest = { onMenu("") }) {
                        for (choice in modes) {
                            ViewerChoice(if (choice == "mirror") tr("Mirror") else tr("Extend"), mode == choice, onMenu) { onMode(choice) }
                        }
                        if (displays.size > 1) {
                            if (modes.isNotEmpty()) HorizontalDivider()
                            for (display in displays) ViewerChoice(display.label(), display.id == displayId && mode != "extend", onMenu) { onDisplay(display.id) }
                        }
                        if (spaces) {
                            HorizontalDivider()
                            ViewerChoice(tr("Previous desktop"), false, onMenu) { onSpace("prev") }
                            ViewerChoice(tr("Next desktop"), false, onMenu) { onSpace("next") }
                        }
                    }
                }
                if (viewOptions) Box {
                    ViewerTool(tr("View options"), Ico.viewScale, menu == "view") { onMenu("view") }
                    FoldDropdownMenu(expanded = menu == "view", onDismissRequest = { onMenu("") }) {
                        if (presetsInView) ViewerPresetChoices(scale, onMenu, onScale)
                        if (dockModes) {
                            if (presetsInView) HorizontalDivider()
                            for (choice in modes) {
                                ViewerChoice(if (choice == "mirror") tr("Mirror") else tr("Extend"), mode == choice, onMenu) { onMode(choice) }
                            }
                        }
                        if (resolutions) {
                            if (dockModes || presetsInView) HorizontalDivider()
                            ViewerMenuLabel(tr("Resolution"))
                            for ((value, label) in listOf(1080 to "1080p", 1440 to "1440p", 2160 to "4K", 0 to tr("Full"))) {
                                ViewerChoice(label, resolution == value.toString(), onMenu) { onResolution(value) }
                            }
                        }
                    }
                }
                ViewerTool(if (keyboard) tr("Hide keyboard") else tr("Keyboard"), Ico.keyboard, keyboard, onKeyboard)
                Box {
                    ViewerTool(tr("More"), Ico.more, menu == "more") { onMenu("more") }
                    FoldDropdownMenu(expanded = menu == "more", onDismissRequest = { onMenu("") }) {
                        if (presetsInMore) {
                            ViewerPresetChoices(scale, onMenu, onScale)
                            HorizontalDivider()
                        }
                        if (spacesInMore) {
                            ViewerChoice(tr("Previous desktop"), false, onMenu) { onSpace("prev") }
                            ViewerChoice(tr("Next desktop"), false, onMenu) { onSpace("next") }
                            HorizontalDivider()
                        }
                        if (canScale) {
                            ViewerChoice(tr("Touchpad"), touchpad, onMenu) { onTouchpad(true) }
                            ViewerChoice(tr("Direct touch"), !touchpad, onMenu) { onTouchpad(false) }
                            HorizontalDivider()
                        }
                        for (entry in moreEntries) ViewerChoice(entry.label, entry.selected, onMenu, entry.action)
                        if (onStop != null) {
                            HorizontalDivider()
                            ViewerChoice(tr("Stop"), false, onMenu, onStop)
                        }
                    }
                }
                ViewerTool(tr("Close"), Ico.close, false, onClose)
            }
        }
    }
}

// The bar is a surface, not a hole: a touch on its padding, the host's name or a divider must not
// reach the Mac's picture under it. Its buttons still get their own taps first (the Main pass runs
// from the innermost node out), so this takes only a down none of them did. It leaves moves alone:
// a consumed move makes Compose cancel the tap of the control it was over, so a finger that shifts
// a pixel before lifting would lose its tap.
private fun Modifier.barSurface(): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            for (change in awaitPointerEvent(PointerEventPass.Main).changes) {
                if (!change.isConsumed && change.pressed && !change.previousPressed) change.consume()
            }
        }
    }
}

@Composable
private fun ViewerTitle(title: String, detail: String, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.Start) {
        Text(title, color = Color.White, fontSize = TypeSize.s14, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(detail, color = muted, fontSize = TypeSize.s11, lineHeight = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ViewerTool(label: String, icon: ImageVector, active: Boolean, click: () -> Unit) {
    Box(Modifier.size(48.dp).clip(MaterialTheme.shapes.medium)
        .background(if (active) Color(0x334E8BD9) else Color.Transparent)
        .clickable(role = Role.Button, onClick = click), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = if (active) accent else Color.White, modifier = Modifier.size(22.dp))
    }
}

@Composable
private fun ViewerPreset(label: String, description: String, selected: Boolean, click: () -> Unit) {
    Box(Modifier.height(48.dp).widthIn(min = 48.dp).clip(MaterialTheme.shapes.medium)
        .background(if (selected) Color(0x334E8BD9) else Color.Transparent)
        .clickable(role = Role.Button, onClick = click)
        .semantics { contentDescription = description; this.selected = selected }
        .padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
        Text(label, color = if (selected) accent else Color.White, fontSize = TypeSize.s14, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

// Fill, Fit and Actual size in a menu, when they are not on the row.
@Composable
private fun ViewerPresetChoices(scale: String, onMenu: (String) -> Unit, onScale: (String) -> Unit) {
    for (preset in ViewerQuickTools.scalePresets) {
        val label = when (preset) { "fill" -> tr("Fill"); "fit" -> tr("Fit"); else -> tr("Actual size") }
        ViewerChoice(label, scale == preset, onMenu) { onScale(preset) }
    }
}

@Composable
private fun ViewerDivider() {
    Box(Modifier.padding(horizontal = Space.s4).width(1.dp).height(24.dp).background(border))
}

@Composable
private fun ViewerMenuLabel(label: String) {
    Text(label, color = muted, fontSize = TypeSize.s12, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s8, bottom = Space.s2))
}

@Composable
private fun ViewerChoice(label: String, selected: Boolean, onMenu: (String) -> Unit, click: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label, color = if (selected) accent else Color.White) },
        trailingIcon = if (selected) ({ Icon(Ico.check, null, tint = accent, modifier = Modifier.size(18.dp)) }) else null,
        modifier = if (selected) Modifier.semantics { this.selected = true } else Modifier,
        onClick = { onMenu(""); click() },
    )
}
