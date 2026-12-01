// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember

@Composable
internal fun Viewer(core: Core, host: WebHost, rail: MirrorRail, started: Boolean, close: () -> Unit) {
    val overview = remember(core.host?.id) { mutableStateOf(false) }
    val folded = LocalWindowHinge.current.value?.splitsWindow == true
    ViewerFrame(core, host, close, pictureOverlay = {
        if (folded && overview.value) OverviewPictureShield()
    }, rail = rail) {
        val bar = remember { mutableStateOf(true) }
        val keyboard = viewerKeyboardVisible()
        val toggleKeyboard: () -> Unit = { core.screen.keyboard(!keyboard) }
        val end: () -> Unit = { core.screen.end(); close() }
        ViewerChrome(core, host, rail, started, bar, keyboard,
            overviewState = overview,
            toggleKeyboard = toggleKeyboard,
            stop = { core.screen.control(share = false) },
            close = end,
            moreEntries = { viewerMoreEntries(core, rail) },
            rowEntries = viewerRowEntries(keyboard, toggleKeyboard, end),
        )
    }
}
