// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// In-app feedback while TwinDesk is in front is a Material 3 Snackbar from the one host in the
// shell. A Toast is for work that finishes while the app is in the background, so the Toasts in
// ShareActivity, QrActivity, MirrorRail, QuickActions, LocalSend, VoiceNote and PeerScreen stay:
// each runs in its own activity or window, outside the shell, where no Snackbar host is composed.
internal val LocalSnackbarHostState = compositionLocalOf<SnackbarHostState?> { null }

// The message channel the shell's pages use. With no host above it (a preview or a test) a
// message is dropped instead of crashing; the host queues messages shown while one is up.
internal class Snack(private val host: SnackbarHostState?, private val scope: CoroutineScope) {
    fun show(message: String, action: String? = null, onAction: () -> Unit = {}) {
        val state = host ?: return
        scope.launch {
            if (state.showSnackbar(message, actionLabel = action) == SnackbarResult.ActionPerformed) onAction()
        }
    }
}

@Composable
internal fun rememberSnack(): Snack {
    val host = LocalSnackbarHostState.current
    val scope = rememberCoroutineScope()
    return remember(host, scope) { Snack(host, scope) }
}
