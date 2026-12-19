// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The in-app predictive back preview (#291): while the back gesture moves, a closing overlay
// scales and slides with it; a cancelled gesture restores it; a completed one closes it once.
// The mapping is a pure function, tested without a device in BackPreviewTest.
package com.twindesk.android

import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach

// What a closing overlay draws at one point of the gesture: its scale about the centre, and how
// far it slides toward the edge the gesture came from, as a fraction of its width.
internal data class BackPreview(val scale: Float, val slide: Float) {
    companion object { val Identity = BackPreview(1f, 0f) }
}

// The scale at the end of a completed gesture; the test pins progress 1 to it.
internal const val BACK_PREVIEW_END_SCALE = 0.9f

// Gesture progress to what the overlay draws. 0 is untouched and 1 is the end; with Remove
// animations on there is no preview at all, while back still closes.
internal fun backPreview(progress: Float, animationsEnabled: Boolean): BackPreview {
    if (!animationsEnabled) return BackPreview.Identity
    val p = progress.coerceIn(0f, 1f)
    return BackPreview(scale = 1f - (1f - BACK_PREVIEW_END_SCALE) * p, slide = p)
}

// One predictive back gesture: draw every progress step, and close exactly once when it
// completes. A cancelled gesture ends the flow with CancellationException, so close is never
// reached; the finally restores the overlay either way.
internal suspend fun driveBackPreview(
    progress: Flow<Float>,
    animationsEnabled: Boolean,
    onPreview: (BackPreview) -> Unit,
    onClose: () -> Unit,
) {
    try {
        progress.collect { onPreview(backPreview(it, animationsEnabled)) }
        onClose()
    } finally {
        onPreview(BackPreview.Identity)
    }
}

// Attach to a closing overlay's root, before its background: installs the predictive back
// handler that closes it once, and returns the modifier that draws the preview. The states are
// read inside the layer block, so a moving gesture invalidates the layer, not the whole screen.
@Composable
internal fun rememberBackPreview(close: () -> Unit): Modifier {
    val animationsEnabled = !reduceMotion()
    val preview = remember { mutableStateOf(BackPreview.Identity) }
    val edge = remember { mutableIntStateOf(BackEventCompat.EDGE_LEFT) }
    PredictiveBackHandler { progress ->
        driveBackPreview(
            progress = progress.onEach { edge.intValue = it.swipeEdge }.map { it.progress },
            animationsEnabled = animationsEnabled,
            onPreview = { preview.value = it },
            onClose = close,
        )
    }
    return Modifier.graphicsLayer {
        val p = preview.value
        scaleX = p.scale
        scaleY = p.scale
        translationX = p.slide * size.width * when (edge.intValue) {
            BackEventCompat.EDGE_LEFT -> 1f
            BackEventCompat.EDGE_RIGHT -> -1f
            else -> 0f
        }
    }
}
