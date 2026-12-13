// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember

@Composable
internal fun Viewer(core: Core, host: WebHost, rail: MirrorRail, started: Boolean, close: () -> Unit) {
    val dock = remember(core.host?.id) { mutableStateOf(DockModel.Visibility()) }
    val shield = remember(core.host?.id) { DockShield() }
    val folded = LocalWindowHinge.current.value?.splitsWindow == true
    ViewerFrame(core, host, close, pictureOverlay = {
        // The same lifetime as the Dock's own outside shield: a tap while it fades still cannot
        // reach the Mac picture.
        if (folded && DockModel.shield(dock.value.shown, shield.active)) DockPictureShield(shield) {
            // The picture pane's dismissal is as final as the Dock's own: retire the Apps client
            // in the same call, so no frame can run between the close and the cleanup.
            dock.value = dock.value.outside()
            core.screen.dockApps.hide()
        }
    }, rail = rail) {
        val bar = remember { mutableStateOf(true) }
        val keyboard = viewerKeyboardVisible()
        val toggleKeyboard: () -> Unit = { core.screen.keyboard(!keyboard) }
        val end: () -> Unit = { core.screen.end(); close() }
        ViewerChrome(core, host, rail, started, bar, keyboard,
            dockState = dock,
            dockShield = shield,
            toggleKeyboard = toggleKeyboard,
            stop = { core.screen.control(share = false) },
            close = end,
            moreEntries = { viewerMoreEntries(core, rail) },
            rowEntries = viewerRowEntries(keyboard, toggleKeyboard, end),
        )
    }
}
