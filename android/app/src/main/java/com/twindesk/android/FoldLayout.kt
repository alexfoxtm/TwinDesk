// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import kotlin.math.abs
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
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
    if (band.top >= height || band.bottom <= 0 || band.right <= 0 || band.left >= width) return null
    return if (vertical) {
        val left = IntRect(0, 0, band.left.coerceIn(0, width), height)
        val right = IntRect(band.right.coerceIn(0, width), 0, width, height)
        if (left.width == 0) return FoldPanes(right, right)
        if (right.width == 0) return FoldPanes(left, left)
        if (left.width >= right.width) FoldPanes(left, right) else FoldPanes(right, left)
    } else {
        val top = IntRect(0, 0, width, band.top.coerceIn(0, height))
        val bottom = IntRect(0, band.bottom.coerceIn(0, height), width, height)
        when {
            top.height == 0 -> FoldPanes(bottom, bottom)
            bottom.height == 0 -> FoldPanes(top, top)
            else -> FoldPanes(top, bottom)
        }
    }
}

internal class FoldWindow(activity: ComponentActivity) {
    private val hinge = mutableStateOf<WindowHinge?>(null)
    val splitsWindow: Boolean get() = hinge.value?.splitsWindow == true

    init {
        activity.lifecycleScope.launch {
            activity.repeatOnLifecycle(Lifecycle.State.STARTED) {
                WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { layout ->
                    hinge.value = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()?.let { feature ->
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

internal enum class FlatControls { Bottom, Start }

// 48dp is the Android control that meets a 44pt target. A larger control stays larger.
internal val FoldTouchTarget = 48.dp

internal fun foldTouchTarget(current: Dp): Dp = if (current < FoldTouchTarget) FoldTouchTarget else current

// Cover is the compact outer window. The inner screen is the wide flat window. A half-open
// book puts the sidebar in the controls pane; a half-open tabletop keeps the tab bar below.
internal data class FoldChrome(
    val sidebar: Boolean,
    val tabBar: Boolean,
    val compact: Boolean,
    val searchDock: Boolean,
)

internal fun foldChrome(widthDp: Int, heightDp: Int, hinge: WindowHinge?): FoldChrome {
    val split = hinge?.splitsWindow == true
    val book = split && hinge?.vertical == true
    val tabletop = split && hinge?.vertical == false
    val wide = !split && widthDp >= 600 && heightDp >= 480
    val sidebar = wide || book
    return FoldChrome(
        sidebar = sidebar,
        tabBar = !sidebar,
        compact = !sidebar && !tabletop && (widthDp < 600 || heightDp < 480),
        searchDock = sidebar || (tabletop && widthDp >= 600),
    )
}

// The hinge band in this control's coordinates. A flat inner crease does not split the page.
// A zero-width or zero-height line inside the slot is still a crease: IntRect.isEmpty is true
// for that line, and overlaps is the check that keeps it.
internal fun WindowHinge?.bandLocal(origin: IntOffset, width: Int, height: Int): IntRect? {
    if (this == null || width <= 0 || height <= 0) return null
    val local = bounds.translate(-origin)
    val window = IntRect(0, 0, width, height)
    if (!local.overlaps(window)) return null
    val hit = IntRect(
        maxOf(local.left, window.left),
        maxOf(local.top, window.top),
        minOf(local.right, window.right),
        minOf(local.bottom, window.bottom),
    )
    return if (hit.left > hit.right || hit.top > hit.bottom) null else hit
}

// The largest part of [control] that misses [crease] and still meets [minTouchPx], or the same
// rect shifted clear when clipping would drop it under that size. Null only when nothing fits.
// [crease] may be a hinge line, so a miss is !overlaps. isEmpty is true for that line even when
// the control runs across it.
internal fun clearOfCrease(control: IntRect, crease: IntRect?, minTouchPx: Int = 0): IntRect? {
    if (control.isEmpty) return null
    if (crease == null || !control.overlaps(crease)) return control
    val hit = control.intersect(crease)
    if (hit.left > hit.right || hit.top > hit.bottom) return control
    val clipped = listOf(
        IntRect(control.left, control.top, hit.left, control.bottom),
        IntRect(hit.right, control.top, control.right, control.bottom),
        IntRect(control.left, control.top, control.right, hit.top),
        IntRect(control.left, hit.bottom, control.right, control.bottom),
    ).filter { !it.isEmpty }
    val kept = if (minTouchPx > 0) clipped.filter { it.width >= minTouchPx && it.height >= minTouchPx } else clipped
    if (kept.isNotEmpty()) {
        return kept.maxWith(compareBy({ it.width.toLong() * it.height }, { it.width }, { -it.top }))
    }
    val shifts = listOf(
        control.translate(crease.left - control.right, 0),
        control.translate(crease.right - control.left, 0),
        control.translate(0, crease.top - control.bottom),
        control.translate(0, crease.bottom - control.top),
    ).filter { !it.isEmpty && !it.overlaps(crease) }
    if (shifts.isEmpty()) return null
    val verticalCrease = crease.width <= crease.height
    return shifts.minWith(compareBy(
        { abs(it.left - control.left) + abs(it.top - control.top) },
        { if (verticalCrease) abs(it.left - control.left) else -it.top },
    ))
}

// One child. Its touch target moves into the largest part of this slot that misses the hinge.
// A slot that already misses the hinge keeps the child's measured size and place.
@Composable
internal fun CreaseSafe(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val hinge = LocalWindowHinge.current
    var origin by remember { mutableStateOf(IntOffset.Zero) }
    var knownHeight by remember { mutableStateOf(0) }
    Layout(
        modifier = modifier.onGloballyPositioned {
            val p = it.positionInWindow()
            val next = IntOffset(p.x.roundToInt(), p.y.roundToInt())
            if (origin != next) origin = next
            if (knownHeight != it.size.height) knownHeight = it.size.height
        },
        content = content,
    ) { measurables, constraints ->
        val child = measurables.firstOrNull()
        if (child == null) {
            layout(0, 0) {}
        } else {
            val slotW = if (constraints.maxWidth == Constraints.Infinity) 0 else constraints.maxWidth
            val fixedH = constraints.hasFixedHeight && constraints.maxHeight != Constraints.Infinity
            val slotH = if (fixedH) constraints.maxHeight else knownHeight
            val crease = if (slotW > 0 && slotH > 0) hinge.value.bandLocal(origin, slotW, slotH) else null
            val safe = if (slotH > 0) clearOfCrease(IntRect(0, 0, slotW, slotH), crease, FoldTouchTarget.roundToPx()) else null
            val maxW = (safe?.width ?: slotW).coerceAtLeast(0)
            val maxH = if (fixedH) (safe?.height ?: slotH).coerceAtLeast(0) else constraints.maxHeight
            val placed = child.measure(Constraints(0, if (slotW == 0) constraints.maxWidth else maxW, 0, maxH))
            val layoutW = if (constraints.hasFixedWidth && slotW > 0) slotW else placed.width
            val layoutH = if (fixedH) slotH else placed.height
            val regionW = safe?.width ?: placed.width
            val x = (safe?.left ?: 0) + ((regionW - placed.width) / 2).coerceAtLeast(0)
            val y = if (fixedH) (safe?.top ?: 0) else 0
            layout(layoutW, layoutH) { placed.place(x, y) }
        }
    }
}

// Each slot always occupies the same composition position. A pose change only remeasures and
// places the existing nodes, including AndroidView, its focused editor, and any open viewer sheet.
@Composable
internal fun FoldLayout(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
    controlsModifier: Modifier = Modifier,
    flatControls: FlatControls? = null,
    useControlsPane: Boolean = false,
    controlsPaneMin: Dp = Dp.Unspecified,
    controls: (@Composable BoxScope.() -> Unit)? = null,
) {
    val hinge = LocalWindowHinge.current
    var origin by remember { mutableStateOf(IntOffset.Zero) }
    val ime = WindowInsets.ime
    val view = LocalView.current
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
        val controlsChild = children.getOrNull(1)
        // The IME can use nearly all of the tabletop's lower pane. Keep the bar
        // with the page when the remaining space would clip its touch targets.
        val shortBottomPane = flatControls == FlatControls.Bottom && panes != null && panes.controls.height < 72.dp.roundToPx()
        if ((panes == null || panes.content == panes.controls || shortBottomPane) && flatControls != null && controlsChild != null) {
            val clear = panes?.content ?: full
            val sidebar = flatControls == FlatControls.Start
            val b = controlsChild.measure(
                if (sidebar) Constraints(0, clear.width, clear.height, clear.height)
                else Constraints(clear.width, clear.width, 0, clear.height)
            )
            val a = children[0].measure(Constraints.fixed(
                clear.width - if (sidebar) b.width else 0,
                clear.height - if (sidebar) 0 else b.height,
            ))
            layout(full.width, full.height) {
                val rtlSidebar = sidebar && layoutDirection == androidx.compose.ui.unit.LayoutDirection.Rtl
                a.place(clear.left + if (sidebar && !rtlSidebar) b.width else 0, clear.top)
                b.place(if (rtlSidebar) clear.right - b.width else clear.left, clear.top + if (sidebar) 0 else a.height)
            }
        } else {
            val minControls = if (controlsPaneMin == Dp.Unspecified) 0 else controlsPaneMin.roundToPx()
            // The inset is only what a resize has not already removed from the pane.
            val moveToContent = minControls > 0 && panes != null && panes.controls.top > panes.content.top && run {
                val covered = controlsImeCover(origin.y + panes.controls.bottom, panes.controls.height,
                    view.rootView.height, ime.getBottom(this))
                val lowerHeight = panes.controls.height - covered
                lowerHeight < minControls && panes.content.height > lowerHeight
            }
            val picture = (if (useControlsPane && !moveToContent) panes?.controls else panes?.content) ?: full
            val actions = panes?.controls ?: full
            val a = children[0].measure(Constraints.fixed(picture.width, picture.height))
            val b = controlsChild?.measure(Constraints.fixed(actions.width, actions.height))
            layout(full.width, full.height) {
                a.place(picture.left, picture.top)
                b?.place(actions.left, actions.top)
            }
        }
    }
}

private fun controlsImeCover(paneBottom: Int, paneHeight: Int, windowHeight: Int, imeHeight: Int): Int {
    if (imeHeight <= 0 || windowHeight <= 0 || paneHeight <= 0) return 0
    return paneImeOverlap(paneBottom, paneHeight, windowHeight, imeHeight)
}
