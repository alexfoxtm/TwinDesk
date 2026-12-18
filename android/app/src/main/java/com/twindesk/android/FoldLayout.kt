// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.activity.ComponentActivity
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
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

// The app's backdrop behind a picture that does not fill its window (the bands around a
// 16:10 computer on a squarer screen). The Remote's existing dark, not pure black.
internal val ViewerBackdrop = Color(0xFF0B0B0D)

// What a full-screen picture keeps clear of: every side of the system bars (a side navigation
// bar in landscape, the status bar) and the display cutout, each side independently. A hidden bar
// gives 0, and a bar that is visible anyway (split screen, freeform, Samsung's taskbar) is padded.
// The IME is not here: the controls pane reads it through controlsImeCover / controlsPaneMin.
internal val FullScreenInsets: WindowInsets
    @Composable get() = WindowInsets.systemBars.union(WindowInsets.displayCutout)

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
        val configuration = LocalConfiguration.current
        CompositionLocalProvider(
            LocalWindowHinge provides hinge,
            LocalWindowClass provides windowClass(configuration.screenWidthDp, configuration.screenHeightDp),
            content = content,
        )
    }
}

internal val LocalWindowHinge = staticCompositionLocalOf<State<WindowHinge?>> { mutableStateOf(null) }

// The activity window's size class (multi-window included: it is the window LocalConfiguration
// describes). These are WindowSizeClass's breakpoints from window 1.3.0.
internal const val WIDTH_MEDIUM_DP = 600
internal const val WIDTH_EXPANDED_DP = 840
internal const val HEIGHT_COMPACT_DP = 480

internal enum class WidthClass { Compact, Medium, Expanded }

internal data class WindowClass(val width: WidthClass, val compactHeight: Boolean)

internal fun windowClass(widthDp: Int, heightDp: Int): WindowClass = WindowClass(
    when {
        widthDp < WIDTH_MEDIUM_DP -> WidthClass.Compact
        widthDp < WIDTH_EXPANDED_DP -> WidthClass.Medium
        else -> WidthClass.Expanded
    },
    heightDp < HEIGHT_COMPACT_DP,
)

internal val LocalWindowClass = staticCompositionLocalOf { windowClass(0, 0) }

// Which navigation a window gets. The hinge wins: a book fold gives the sidebar a full-height side,
// a tabletop keeps the bottom bar in the lower pane. Otherwise a wide enough window gets the
// sidebar unless it is short (a phone in landscape).
internal enum class ShellNav { Sidebar, Bottom }

internal fun shellNav(cls: WindowClass, hinge: WindowHinge?): ShellNav {
    val split = hinge?.takeIf { it.splitsWindow }
    return when {
        split?.vertical == true -> ShellNav.Sidebar
        split != null -> ShellNav.Bottom
        cls.compactHeight -> ShellNav.Bottom
        cls.width == WidthClass.Compact -> ShellNav.Bottom
        else -> ShellNav.Sidebar
    }
}

internal enum class FlatControls { Bottom, Start }

// The system's Remove animations setting (Animator duration scale 0), one read for every fold
// transition and the viewer's chrome.
@Composable
internal fun reduceMotion(): Boolean = android.provider.Settings.Global.getFloat(
    LocalContext.current.contentResolver,
    android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
    1f,
) == 0f

// Where a pane starts while a fold settles. Progress 1 (or no band) is its final place. A pane on
// the far side of the band starts distancePx further from the crease and eases in, so it never
// crosses the band: a top or left pane at -d, a bottom or right pane at +d.
internal fun settleOffset(pane: IntRect, band: IntRect?, progress: Float, distancePx: Int): IntOffset {
    if (band == null || progress >= 1f) return IntOffset.Zero
    val d = (distancePx * (1f - progress)).roundToInt()
    if (d == 0) return IntOffset.Zero
    return if (band.width < band.height) {
        IntOffset(if (pane.center.x < band.center.x) -d else d, 0)
    } else {
        IntOffset(0, if (pane.center.y < band.center.y) -d else d)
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
    // One settle per pose change (flat, book, tabletop). Layout always snaps to the target panes;
    // only drawing fades and eases, so the WebView and SurfaceView are not resized every frame.
    val settle = remember { Animatable(1f) }
    val poseKey = hinge.value?.let { if (it.splitsWindow) (if (it.vertical) 2 else 1) else 0 } ?: 0
    val motionReduced = reduceMotion()
    var firstPose by remember { mutableStateOf(true) }
    LaunchedEffect(poseKey) {
        if (firstPose) { firstPose = false; return@LaunchedEffect }
        if (motionReduced) settle.snapTo(1f)
        else {
            settle.snapTo(0f)
            settle.animateTo(1f, tween(240, easing = FastOutSlowInEasing))
        }
    }
    Layout(
        modifier = modifier.fillMaxSize().onGloballyPositioned {
            val p = it.positionInWindow()
            val next = IntOffset(p.x.roundToInt(), p.y.roundToInt())
            if (origin != next) origin = next
        },
        content = {
            Box(Modifier.clipToBounds()) {
                content()
                // The content pane is not translated (a SurfaceView ignores layer transforms):
                // a scrim fades over it instead. Compose draws above the SurfaceView's hole.
                Box(Modifier.fillMaxSize().graphicsLayer { alpha = 0.35f * (1f - settle.value) }.background(ViewerBackdrop))
            }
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
            val band = hinge.value?.takeIf { it.splitsWindow }?.bounds?.translate(-origin)
            val distance = 12.dp.roundToPx()
            layout(full.width, full.height) {
                a.place(picture.left, picture.top)
                b?.placeWithLayer(actions.left, actions.top) {
                    val offset = settleOffset(actions, band, settle.value, distance)
                    translationX = offset.x.toFloat()
                    translationY = offset.y.toFloat()
                    alpha = 0.6f + 0.4f * settle.value
                }
            }
        }
    }
}

private fun controlsImeCover(paneBottom: Int, paneHeight: Int, windowHeight: Int, imeHeight: Int): Int {
    if (imeHeight <= 0 || windowHeight <= 0 || paneHeight <= 0) return 0
    return paneImeOverlap(paneBottom, paneHeight, windowHeight, imeHeight)
}
