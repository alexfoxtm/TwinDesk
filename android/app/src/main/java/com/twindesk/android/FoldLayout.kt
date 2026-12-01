// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

internal data class WindowHinge(
    val bounds: IntRect,
    val vertical: Boolean,
    val halfOpen: Boolean,
    val separating: Boolean,
    val occluding: Boolean,
) {
    val splitsWindow: Boolean get() = halfOpen && (separating || occluding)
}

internal data class FoldPanes(val content: IntRect, val controls: IntRect)

internal fun WindowHinge?.panes(windowOrigin: IntOffset, width: Int, height: Int): FoldPanes? {
    if (this == null || !splitsWindow) return null
    val band = bounds.translate(-windowOrigin)
    return if (vertical) {
        if (band.top >= height || band.bottom <= 0 || band.left <= 0 || band.right >= width) return null
        val left = IntRect(0, 0, band.left, height)
        val right = IntRect(band.right, 0, width, height)
        if (left.width >= right.width) FoldPanes(left, right) else FoldPanes(right, left)
    } else {
        if (band.left >= width || band.right <= 0 || band.top <= 0 || band.bottom >= height) return null
        FoldPanes(IntRect(0, 0, width, band.top), IntRect(0, band.bottom, width, height))
    }
}

internal class FoldWindow(activity: ComponentActivity) {
    private val hinge = mutableStateOf<WindowHinge?>(null)
    var hasHinge = false
        private set

    init {
        activity.lifecycleScope.launch {
            activity.repeatOnLifecycle(Lifecycle.State.STARTED) {
                WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { layout ->
                    hinge.value = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()?.let { feature ->
                        hasHinge = true
                        val b = feature.bounds
                        WindowHinge(IntRect(b.left, b.top, b.right, b.bottom),
                            feature.orientation == FoldingFeature.Orientation.VERTICAL,
                            feature.state == FoldingFeature.State.HALF_OPENED, feature.isSeparating,
                            feature.occlusionType == FoldingFeature.OcclusionType.FULL)
                    }
                }
            }
        }
    }

    @Composable
    fun Content(content: @Composable () -> Unit) {
        CompositionLocalProvider(LocalWindowHinge provides hinge, content = content)
    }
}

internal val LocalWindowHinge = staticCompositionLocalOf<State<WindowHinge?>> { mutableStateOf(null) }

// Each slot always occupies the same composition position. A pose change only remeasures and
// places the existing nodes, including AndroidView, its focused editor, and any open viewer sheet.
@Composable
internal fun FoldLayout(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
    controlsModifier: Modifier = Modifier,
    controls: (@Composable BoxScope.() -> Unit)? = null,
) {
    val hinge = LocalWindowHinge.current
    var origin by remember { mutableStateOf(IntOffset.Zero) }
    Layout(
        modifier = modifier.fillMaxSize().onGloballyPositioned {
            val p = it.positionInWindow()
            val next = IntOffset(p.x.roundToInt(), p.y.roundToInt())
            if (origin != next) origin = next
        },
        content = {
            Box(Modifier.clipToBounds(), content = content)
            if (controls != null) Box(controlsModifier.clipToBounds(), content = controls)
        },
    ) { children, constraints ->
        val full = IntRect(0, 0, constraints.maxWidth, constraints.maxHeight)
        val panes = hinge.value.panes(origin, full.width, full.height)
        val picture = panes?.content ?: full
        val actions = panes?.controls ?: full
        val a = children[0].measure(Constraints.fixed(picture.width, picture.height))
        val b = children.getOrNull(1)?.measure(Constraints.fixed(actions.width, actions.height))
        layout(full.width, full.height) {
            a.place(picture.left, picture.top)
            b?.place(actions.left, actions.top)
        }
    }
}
