// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The display the shared pointer belongs on. In Samsung DeX the desktop and the apps on it live
// on an external display, while the tablet's own display stays Display.DEFAULT_DISPLAY. A pointer
// kept on the tablet stops at its edge (known limitation #127), so in DeX it follows the external
// display. Without DeX nothing changes: the default display.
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
)

// The DeX monitor is a presentation display; an app window's virtual display is not one, so it
// is only a fallback. A tablet showing DeX on its own screen has no other display, so it keeps
// the default. More than one external display: the first that DisplayManager lists.
internal fun pointerDisplay(screens: List<PointerScreen>, deskMode: Boolean): PointerScreen? {
    val def = screens.firstOrNull { it.isDefault }
    if (!deskMode) return def ?: screens.firstOrNull()
    return screens.firstOrNull { !it.isDefault && it.presentation }
        ?: screens.firstOrNull { !it.isDefault }
        ?: def ?: screens.firstOrNull()
}

internal fun deskMode(context: Context): Boolean =
    (context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
        Configuration.UI_MODE_TYPE_DESK

internal fun Display.pointerScreen(): PointerScreen {
    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    getRealMetrics(metrics)
    return PointerScreen(
        id = displayId,
        width = metrics.widthPixels,
        height = metrics.heightPixels,
        rotation = rotation,
        dpi = metrics.densityDpi,
        isDefault = displayId == Display.DEFAULT_DISPLAY,
        presentation = flags and Display.FLAG_PRESENTATION != 0,
    )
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
