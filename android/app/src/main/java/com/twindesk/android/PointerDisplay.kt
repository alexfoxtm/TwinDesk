// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The display the shared pointer belongs on. In Samsung DeX the desktop and the apps on it live
// on an external display, while the tablet's own display stays Display.DEFAULT_DISPLAY. A pointer
// kept on the tablet stops at its edge (known limitation #127), so in DeX it follows the external
// display. Without DeX it stays on the default display.
package com.twindesk.android

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.hardware.display.DisplayManager
import android.util.DisplayMetrics
import android.view.Display

internal data class PointerScreen(
    val id: Int,
    val width: Int,
    val height: Int,
    val rotation: Int,
    val dpi: Int,
    val isDefault: Boolean,
    val presentation: Boolean,
    val appWindow: Boolean,
)

// The name scrcpy gives the virtual display behind a Mac app window (mac/vendor/scrcpy-server).
private const val APP_WINDOW_DISPLAY = "scrcpy"

// The DeX monitor is a real presentation display. A Mac app window is scrcpy's virtual display:
// it is created public and for presentation too (virtual-display flags 0x1CB), so presentation
// alone cannot tell them apart, but it is an app window and never a monitor. Every other
// non-default display is something an app made too: the screen-share mirrors ("TwinDesk" in
// Mirror.kt, "TwinDesk peer" in PeerScreen.kt) are private virtual displays, made with
// AUTO_MIRROR alone, so neither presentation nor a monitor. Only a presentation display can be
// the DeX monitor; with DeX on the tablet's own screen the tablet keeps the pointer. More than
// one external display: the first that DisplayManager lists.
internal fun pointerDisplay(screens: List<PointerScreen>, deskMode: Boolean): PointerScreen? {
    val def = screens.firstOrNull { it.isDefault }
    if (!deskMode) return def ?: screens.firstOrNull()
    return screens.firstOrNull { !it.isDefault && it.presentation && !it.appWindow }
        ?: def ?: screens.firstOrNull()
}

internal fun deskMode(context: Context): Boolean =
    (context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
        Configuration.UI_MODE_TYPE_DESK

internal fun Display.pointerScreen(): PointerScreen {
    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    getRealMetrics(metrics)
    // The tablet keeps the panel's own pixels, as it always reported. An external display is
    // addressed in the logical pixels its WindowManager uses.
    val (width, height) =
        if (displayId == Display.DEFAULT_DISPLAY) panelSize() else metrics.widthPixels to metrics.heightPixels
    return PointerScreen(
        id = displayId,
        width = width,
        height = height,
        rotation = rotation,
        dpi = metrics.densityDpi,
        isDefault = displayId == Display.DEFAULT_DISPLAY,
        presentation = flags and Display.FLAG_PRESENTATION != 0,
        appWindow = name == APP_WINDOW_DISPLAY,
    )
}

private fun Display.panelSize(): Pair<Int, Int> {
    val mode = mode
    return if (rotation % 2 == 0) mode.physicalWidth to mode.physicalHeight
    else mode.physicalHeight to mode.physicalWidth
}

internal fun pointerDisplay(context: Context): PointerScreen? {
    val manager = context.getSystemService(DisplayManager::class.java) ?: return null
    return pointerDisplay(manager.displays.map { it.pointerScreen() }, deskMode(context))
}

// The window context for that display. The default display keeps the service's own context: its
// window type and token belong to it. Another display needs a display context, or its
// WindowManager clamps the pointer to the tablet's bounds.
internal fun pointerWindowContext(base: Context, displayId: Int): Context {
    if (displayId == Display.DEFAULT_DISPLAY) return base
    val manager = base.getSystemService(DisplayManager::class.java) ?: return base
    val display = manager.getDisplay(displayId) ?: return base
    return base.createDisplayContext(display)
}
