// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.roundToInt
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay


@Composable
internal fun viewerLoginBehindVideo(core: Core, login: Boolean, lockPage: LockPage): Boolean {
    val s = core.screen
    var fastLatched by remember(core.host?.id) { mutableStateOf(false) }
    LaunchedEffect(login, core.lockView.locked, s.videoPlaying, s.videoUnavailable, s.sharing) {
        if (!login || core.lockView.locked || !s.sharing || s.videoUnavailable) fastLatched = false
        else if (s.videoPlaying) fastLatched = true
    }
    LaunchedEffect(login, core.lockView.locked, fastLatched, s.videoPlaying) {
        if (login && !core.lockView.locked && fastLatched && !s.videoPlaying) {
            delay(10000)
            if (!s.videoPlaying) fastLatched = false
        }
    }
    // A stale RFB crop must stay behind the regular viewer until the next lock reconnects it.
    val fast = login && !core.lockView.locked && (s.videoPlaying || fastLatched || core.lockView.layoutStale)
    LaunchedEffect(login, fast) { if (login) lockPage.present(!fast) }
    return fast
}

@Composable
internal fun ObserveViewerLogin(core: Core, login: Boolean, openLogin: () -> Unit, closeLogin: () -> Unit, onOffered: () -> Unit) {
    var offered by remember(core.host?.id) { mutableStateOf(false) }
    LaunchedEffect(core.lockView.locked, core.lockView.available, login) {
        if (!core.lockView.locked) offered = false
        if (login && !core.lockView.available) closeLogin()
        else if (core.lockView.locked && core.lockView.available && !login && !offered) {
            offered = true
            android.util.Log.i("TwinDeskLock", "viewer-auto-open")
            openLogin()
            onOffered()
        }
    }
}

@Composable
internal fun ViewerLoginSurface(lockPage: LockPage, fast: Boolean, bar: Boolean, keyboard: Boolean) {
    Box(Modifier.fillMaxSize().zIndex(if (fast) -1f else 0f).padding(top = if (bar && !keyboard) 92.dp else Space.s8)) {
        AndroidView(factory = { lockPage.view.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } }, modifier = Modifier.fillMaxSize())
    }
}

internal fun paneImeOverlap(paneBottom: Int, paneHeight: Int, windowHeight: Int, imeHeight: Int): Int =
    if (imeHeight == 0) 0 else (paneBottom - (windowHeight - imeHeight)).coerceIn(0, paneHeight)

@Composable
internal fun ViewerLoginEditor(editor: android.view.View, bar: Boolean, keyboard: Boolean) {
    val decor = LocalActivity.current?.window?.decorView ?: LocalView.current.rootView
    val density = LocalDensity.current
    val ime = WindowInsets.ime
    var bounds by remember { mutableStateOf(0 to 0) }
    Box(Modifier.fillMaxSize().onGloballyPositioned {
        val height = it.size.height
        bounds = (it.positionInWindow().y.roundToInt() + height) to height
    }) {
        val overlap = paneImeOverlap(bounds.first, bounds.second, decor.height, ime.getBottom(density))
        Box(Modifier.fillMaxSize().padding(top = if (bar && !keyboard) 92.dp else Space.s8,
            bottom = with(density) { overlap.toDp() })) {
            AndroidView(
                factory = { editor.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } },
                modifier = Modifier.align(Alignment.Center).fillMaxHeight().widthIn(max = 480.dp).fillMaxWidth(),
            )
        }
    }
}

@Composable
internal fun ViewerWithLogin(
    core: Core,
    host: WebHost,
    rail: MirrorRail,
    started: Boolean,
    lockPage: LockPage,
    login: Boolean,
    openLogin: () -> Unit,
    closeLogin: () -> Unit,
    pictureOverlay: @Composable BoxScope.() -> Unit,
    close: () -> Unit,
) {
    val bar = remember { mutableStateOf(true) }
    val keyboard = viewerKeyboardVisible()
    val revision by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") revision
    val fast = viewerLoginBehindVideo(core, login, lockPage)
    val showLogin = login && !fast
    ObserveViewerLogin(core, login, openLogin, closeLogin) { bar.value = true }
    val folded = LocalWindowHinge.current.value?.splitsWindow == true
    val dock = remember(core.host?.id, showLogin) { mutableStateOf(DockModel.Visibility()) }
    val shield = remember(core.host?.id, showLogin) { DockShield() }
    ViewerFrame(core, host, close, pictureOverlay = {
        if (login) ViewerLoginSurface(lockPage, fast, bar.value && !folded, keyboard)
        // The same lifetime as the Dock's own outside shield: a tap while it fades still cannot
        // reach the Mac picture.
        if (folded && DockModel.shield(dock.value.shown, shield.active)) DockPictureShield(shield) {
            // The picture pane's dismissal is as final as the Dock's own: retire the Apps client
            // in the same call, so no frame can run between the close and the cleanup.
            dock.value = dock.value.outside()
            core.screen.dockApps.hide()
        }
        pictureOverlay()
    }, rail = rail) {
        val stop: () -> Unit = { closeLogin(); core.screen.control(share = false) }
        val end: () -> Unit = { closeLogin(); core.screen.end(); close() }
        if (showLogin) {
            if (lockPage.credentialsRequested) ViewerLoginEditor(lockPage.authView, bar.value, keyboard)
            LaunchedEffect(rail) { rail.showEdge(true) }
            val reduceMotion = android.provider.Settings.Global.getFloat(
                LocalContext.current.contentResolver,
                android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            ) == 0f
            if (!keyboard) Box(
                Modifier.align(Alignment.TopCenter).padding(top = Space.s4).width(72.dp).height(18.dp)
                    .clip(CircleShape).background(Color(0x55FFFFFF))
                    .clickable { bar.value = !bar.value },
            )
            AnimatedVisibility(
                bar.value && !keyboard,
                enter = if (reduceMotion) EnterTransition.None else fadeIn(),
                exit = if (reduceMotion) ExitTransition.None else fadeOut(),
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 28.dp, start = Space.s8, end = Space.s8),
            ) {
                Row(
                    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color(0xE6202124))
                        .horizontalScroll(rememberScrollState()).padding(horizontal = Space.s8, vertical = Space.s4),
                    horizontalArrangement = Arrangement.spacedBy(Space.s4),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(core.host?.name ?: "Mac", color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = Space.s8).widthIn(max = 160.dp))
                    Text(doctorTransport(core), color = Color.White, fontSize = TypeSize.s11,
                        modifier = Modifier.padding(end = Space.s4).clip(MaterialTheme.shapes.small)
                            .background(if (core.link.wired) Color(0xFF30D158).copy(alpha = 0.35f) else Color(0x33FFFFFF))
                            .padding(horizontal = Space.s8, vertical = Space.s2))
                    TextButton(onClick = { stop(); bar.value = true }) { Text(tr("Stop"), color = Color.White) }
                    TextButton(onClick = { closeLogin(); bar.value = true }) { Text(tr("Back"), color = Color.White) }
                    TextButton(onClick = { lockPage.keyboard(!keyboard); bar.value = true }) {
                        Text(if (keyboard) tr("Hide keyboard") else tr("Keyboard"), color = Color.White)
                    }
                    TextButton(onClick = end) { Text(tr("Close"), color = Color.White) }
                }
            }
        } else {
            val entries = if (core.lockView.locked && core.lockView.available && !login) {
                listOf(ViewerMenuEntry(tr("Open Mac login screen"), false) { openLogin(); bar.value = true })
            } else emptyList()
            val toggleKeyboard: () -> Unit = { core.screen.keyboard(!keyboard) }
            ViewerChrome(core, host, rail, started, bar, keyboard,
                dockState = dock,
                dockShield = shield,
                toggleKeyboard = toggleKeyboard,
                stop = stop,
                close = end,
                moreEntries = { viewerMoreEntries(core, rail) + entries },
                rowEntries = entries + viewerRowEntries(keyboard, toggleKeyboard, end),
            )
        }
    }
}
