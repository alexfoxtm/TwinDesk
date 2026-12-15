// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The display the shared pointer belongs on. In Samsung DeX the desktop and the apps on it live
// on an external display, while the tablet's own display stays Display.DEFAULT_DISPLAY. A pointer
// kept on the tablet stops at its edge (known limitation #127), so in DeX it follows the external
// display. Without DeX it stays on the panel in use: on a foldable, folded, that is the cover
// display (its own id, 1 on Samsung), not the dark inner panel.
// The same choice serves the screen shares (Mirror.kt, PeerScreen.kt): they encode the panel the
// person is looking at and re-encode when it changes, so the cover display's id must be handled.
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
    // Android reports the panel in use as on. Defaults to true so a faked screen is "in use"
    // unless a test says otherwise.
    val on: Boolean = true,
    // A display an app made (a screen-share mirror, scrcpy's app window): Android reports it on
    // while it runs, so its state says nothing about the panel the person is looking at.
    val virtual: Boolean = false,
)

// The name scrcpy gives the virtual display behind a Mac app window (mac/vendor/scrcpy-server).
private const val APP_WINDOW_DISPLAY = "scrcpy"

// One display as this app sees it: its id and whether Android reports it on. virtual marks a
// display the app made itself (a screen share's mirror), which is on whenever it runs and must
// never count as the panel in use.
internal data class ScreenState(val id: Int, val on: Boolean, val virtual: Boolean = false)

// The display in use now. A foldable keeps both panels listed and turns one on at a time:
// folded, the cover display is on and the inner one off (the cover has its own id, 1 on
// Samsung, so an id check must never drop it). The default display wins while it is on, as it
// always did; another display counts only when the default is off, and the default is the
// fallback when nothing says it is on or the list is empty. A display an app made is never a
// candidate, whatever state Android reports for it.
internal fun activeDisplayId(screens: List<ScreenState>, defaultId: Int = Display.DEFAULT_DISPLAY): Int {
    val usable = screens.filter { !it.virtual }
    return usable.firstOrNull { it.on && it.id == defaultId }?.id
        ?: usable.firstOrNull { it.on }?.id
        ?: usable.firstOrNull { it.id == defaultId }?.id
        ?: screens.firstOrNull { it.id == defaultId }?.id
        ?: defaultId
}

// The id of the display the screen shares follow. Same rule as the pointer: the panel in use
// (a foldable's cover while folded), so the picture's size, density and re-encode are the panel's.
internal fun captureDisplayId(screens: List<ScreenState>, defaultId: Int = Display.DEFAULT_DISPLAY): Int =
    activeDisplayId(screens, defaultId)

// A display change matters for the shared picture when it is the active display's or the
// default's: the fold turns one panel off as the other comes on, and either event may arrive
// first. Reading the active display's size again is cheap, and an unchanged size does nothing.
internal fun displayChangeMatters(id: Int, activeId: Int, defaultId: Int = Display.DEFAULT_DISPLAY): Boolean =
    id == activeId || id == defaultId

// A running screen share: the virtual display it keeps, the display its MediaProjection mirrors,
// and the panel its geometry and stream metadata follow. A fold changes only the last:
// MediaProjection fixes the mirror when the grant is made (Mirror.kt), and the one virtual
// display is resized, never re-created.
internal data class ShareDisplay(val virtualId: Int, val mirrorId: Int, val followId: Int)

// The share after a display event: the panel in use is followed while the virtual display and
// the grant's mirror stay. The running share reads the panel itself; this is the rule it keeps.
internal fun ShareDisplay.following(screens: List<ScreenState>, defaultId: Int = Display.DEFAULT_DISPLAY): ShareDisplay =
    copy(followId = activeDisplayId(screens, defaultId))

// A display an app made: a screen-share mirror is a private virtual display, and scrcpy's app
// window is public but still not a panel. Android reports either on while it runs.
internal fun Display.madeByApp(): Boolean =
    flags and Display.FLAG_PRIVATE != 0 || name == APP_WINDOW_DISPLAY

// The active display, from DisplayManager. Null when it has none.
internal fun activeDisplay(manager: DisplayManager?): Display? {
    val displays = manager?.displays ?: return null
    val id = activeDisplayId(displays.map {
        ScreenState(it.displayId, it.state == Display.STATE_ON, it.madeByApp())
    })
    return displays.firstOrNull { it.displayId == id } ?: displays.firstOrNull { !it.madeByApp() } ?: displays.firstOrNull()
}

// The display the screen shares read their geometry from: the panel in use, or the default when
// none says it is on. Mirror.kt and PeerScreen.kt both go through it, so a fold's cover display
// sizes and re-encodes the picture instead of the dark inner panel.
internal fun captureDisplay(manager: DisplayManager?): Display? =
    activeDisplay(manager) ?: manager?.getDisplay(Display.DEFAULT_DISPLAY)

// The DeX monitor is a real presentation display. A Mac app window is scrcpy's virtual display:
// it is created public and for presentation too (virtual-display flags 0x1CB), so presentation
// alone cannot tell them apart, but it is an app window and never a monitor. Every other
// non-default display is something an app made too: the screen-share mirrors ("TwinDesk" in
// Mirror.kt, "TwinDesk peer" in PeerScreen.kt) are private virtual displays, made with
// AUTO_MIRROR alone, so neither presentation nor a monitor. Only a presentation display can be
// the DeX monitor; with DeX on the tablet's own screen the tablet keeps the pointer. More than
// one external display: the first that DisplayManager lists.
internal fun pointerDisplay(screens: List<PointerScreen>, deskMode: Boolean): PointerScreen? {
    if (screens.isEmpty()) return null
    // The panel in use: the cover display while folded, the inner one otherwise. A faked screen
    // with no state stays the default. A display an app made (the mirror, scrcpy's window) is
    // never a candidate even while Android reports it on.
    val id = activeDisplayId(screens.map { ScreenState(it.id, it.on, it.virtual) })
    // Never let list order hand the pointer to a virtual display when the chosen id is absent.
    val active = screens.firstOrNull { it.id == id } ?: screens.firstOrNull { !it.virtual } ?: screens.first()
    if (!deskMode) return active
    return screens.firstOrNull { !it.isDefault && it.presentation && !it.appWindow && !it.virtual }
        ?: active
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
        on = state == Display.STATE_ON,
        virtual = madeByApp(),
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
