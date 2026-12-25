// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock: one floating dark surface with two labelled groups, Displays and Desktops,
// each with recognizable icons, a calm tile for every item and a short current mark (an accent fill
// and a dot), like the macOS Dock. Above them, when this Mac offers it, a single row of real app
// icons launches or switches apps (a dot for a running app, a wider bar for the front one). It
// switches displays and desktops (DockModel lists them). The
// groups sit side by side when the pane has the room (6 displays and 6 desktops fit at 680 dp) and
// stack when it does not; each scrolls on its own, so a long desktop list never hides a display. It is
// an overlay: it never takes room from the picture, never letterboxes it and never changes the viewer
// size the Mac gets. Hidden by default; a small handle at the bottom shows it (a tap, or an upward
// swipe that starts on the handle). It hides 3 s after the last touch on it, right after a pick, or on
// a tap outside it; touches on it, and that outside tap, never reach the Mac.
package com.twindesk.android

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay

private val DockBar = Color(0xD9303034)
private val DockLine = Color(0x33FFFFFF)
private val TileFill = Color(0x1FFFFFFF)
private val TileOn = Color(0xFF2F6BD1)
private val TileOff = Color(0x0AFFFFFF)
private val Ink = Color(0xFFF4F4F6)
private val Muted = Color(0xFFC6C8CE)
private val Dot = Color(0xFFFFFFFF)

// The cell every tile's hit target has: never smaller, however small the pill inside looks.
private val Cell = 48.dp
private val Pill = 40.dp
private val TileGap = 4.dp
private val GroupGap = 10.dp
// The apps row: the same whole 48 dp target as a switch tile, with the icon drawn inside it.
private val AppCell = 48.dp
private val AppIcon = 38.dp
// The marker under an app cell and the separator above the switch groups, in dp: 7 + 12.
private val AppMarker = 7.dp
private val AppSeparator = 12.dp
// Wide enough for two groups of six tiles, each 6 × 48 dp plus five 4 dp gaps: 2 × 308 + the
// 10 dp between the groups = 626, so 634 keeps a little room. Below it the groups stack.
private val SideBySideAt = 634.dp
// The narrowest edge a fade and chevron need to be unmistakable: an overflowing row reserves this
// much on each side, so the cue is never squeezed out by whole-cell margins on a narrow pane.
private val CueWidth = 12.dp

private fun now() = android.os.SystemClock.uptimeMillis()

// Both panes watch the lifetime of the animated content, including an interrupted entrance.
@Stable
internal class DockShield {
    var active by mutableStateOf(false)
        internal set
}

// The Dock and its handle. state: the shared visibility (the toolbar's Displays & desktops button opens
// it). shield: the shared lifetime the picture pane also reads. items: DockModel.items. note: why a
// switch is waiting or did not happen. onHide: told the moment the Dock dismisses, before the frame
// that removes it, so the Apps client can drop its opening synchronously instead of waiting for a
// later composition or a posted expiry.
// The Dock's handle and tiles clear the bottom bar and also a side navigation bar or cutout in
// landscape, not only the bottom one.
internal val DockHandleInsets = WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal

@Composable
internal fun BoxScope.MacDock(
    state: MutableState<DockModel.Visibility>,
    items: List<DockModel.Item>,
    // The lifetime the picture pane also reads; the viewer passes its own.
    shield: DockShield = remember { DockShield() },
    note: String,
    reduceMotion: Boolean,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
    apps: List<ViewerDockApp> = emptyList(),
    onApp: (ViewerDockApp) -> Boolean = { false },
    onHide: () -> Unit = {},
    // Told, from a real measurement, whether the Apps row fits above the switch groups here. The
    // viewer uses it so a pane too short to show the row never asks the Mac for a list.
    onAppsFit: (Boolean) -> Unit = {},
) = key(state, shield) {
    var visibility by state
    val hideNow by rememberUpdatedState(onHide)
    val open = visibility.shown && items.isNotEmpty()
    LaunchedEffect(visibility, items.isEmpty()) {
        if (items.isEmpty() && visibility.shown) { visibility = DockModel.Visibility(); hideNow() }
        val left = visibility.left(now()) ?: return@LaunchedEffect
        delay(left)
        if (visibility.due(now())) { visibility = DockModel.Visibility(); hideNow() }
    }
    BackHandler(open) { visibility = visibility.outside(); hideNow() }
    val transition = remember { MutableTransitionState(false) }
    transition.targetState = open
    if (DockModel.shield(open, shield.active)) {
        DockPictureShield(shield, Modifier.zIndex(3f)) { visibility = visibility.outside(); hideNow() }
    } else if (items.isNotEmpty()) {
        DockHandle(
            Modifier.align(Alignment.BottomCenter).zIndex(3f)
                .windowInsetsPadding(WindowInsets.safeDrawing.only(DockHandleInsets)),
        ) { visibility = visibility.open(now()) }
    }
    AnimatedVisibility(
        visibleState = transition,
        enter = if (reduceMotion) EnterTransition.None else fadeIn() + slideInVertically { it / 2 },
        exit = if (reduceMotion) ExitTransition.None else fadeOut() + slideOutVertically { it / 2 },
        modifier = Modifier.align(Alignment.BottomCenter).zIndex(4f)
            .padding(start = Space.s12, end = Space.s12, bottom = Space.s8)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(DockHandleInsets)),
    ) {
        // A reversed entrance can still draw tiles even when both transition states are false.
        // Release this viewer's shield only when its content actually leaves composition.
        DisposableEffect(shield) {
            shield.active = true
            onDispose { shield.active = false }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (note.isNotEmpty()) Text(
                note, color = Ink, fontSize = TypeSize.s12,
                modifier = Modifier.padding(bottom = Space.s8).clip(MaterialTheme.shapes.medium).background(DockBar)
                    .padding(horizontal = Space.s12, vertical = Space.s4),
            )
            BoxWithConstraints {
                DockSurface(
                    items = items,
                    apps = apps,
                    reduceMotion = reduceMotion,
                    onTouch = { visibility = visibility.touch(now()) },
                    // A pick closes the Dock first, and only acts while it is still shown: a second tap
                    // on a tile that is fading out does nothing.
                    onDisplay = { if (visibility.shown) { visibility = visibility.picked(); hideNow(); onDisplay(it) } },
                    onDesktop = { d, s -> if (visibility.shown) { visibility = visibility.picked(); hideNow(); onDesktop(d, s) } },
                    // An app closes it too, but only once the client took the activation: a refused
                    // one leaves the row up. visibility is read from its state, so a queued second
                    // tap after the first one closed the Dock does nothing.
                    onApp = { app ->
                        if (visibility.shown) {
                            val took = onApp(app)
                            if (took) { visibility = visibility.picked(); hideNow() }
                            took
                        } else false
                    },
                    // Only an open Dock's fit matters: during the exit the row is already gone.
                    onAppsFit = { if (open) onAppsFit(it) },
                )
            }
        }
    }
}

// One surface, two captioned groups. Side by side when the pane has the room, stacked when it does not.
// The Apps row is admitted only after the switch groups have been measured at the current font
// scale: a short pane keeps both groups whole and drops the row instead of squeezing their targets.
@Composable
private fun DockSurface(
    items: List<DockModel.Item>,
    apps: List<ViewerDockApp>,
    reduceMotion: Boolean,
    onTouch: () -> Unit,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
    onApp: (ViewerDockApp) -> Boolean,
    onAppsFit: (Boolean) -> Unit,
) {
    val groups = remember(items) { DockModel.groups(items) }
    Box(
        Modifier
            .widthIn(max = 760.dp)
            // The surface keeps the pane's width whether or not the apps have arrived, so the two
            // switch groups never move sideways when the app row appears.
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.r20))
            .background(DockBar)
            .border(1.dp, DockLine, RoundedCornerShape(Radius.r20))
            // Every touch on the Dock counts as the last touch (observed, not consumed).
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        awaitPointerEvent(PointerEventPass.Initial)
                        onTouch()
                    }
                }
            }
            .padding(horizontal = Space.s8, vertical = Space.s8),
    ) {
        DockSurfaceContent(groups, apps, reduceMotion, onDisplay, onDesktop, onApp, onAppsFit)
    }
}

// The surface's one vertical stack, measured in two passes: the selectors first (their real height
// depends on the font scale), then the Apps row only if it still fits above them.
@Composable
private fun DockSurfaceContent(
    groups: DockModel.Groups,
    apps: List<ViewerDockApp>,
    reduceMotion: Boolean,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
    onApp: (ViewerDockApp) -> Boolean,
    onAppsFit: (Boolean) -> Unit,
) {
    val density = LocalDensity.current
    SubcomposeLayout(Modifier.fillMaxWidth()) { constraints ->
        val width = constraints.maxWidth
        val heightLimit = constraints.maxHeight
        val selectorSpace = subcompose(Slot.Selectors) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                SelectorGroups(groups, onDisplay, onDesktop)
                if (groups.windows.isNotEmpty()) {
                    Spacer(Modifier.height(Space.s8))
                    WindowGroup(groups.windows, Modifier.fillMaxWidth())
                }
            }
        }.map { it.measure(Constraints(maxWidth = width, maxHeight = heightLimit)) }
        val selectorHeight = selectorSpace.sumOf { it.height }
        // The app row's height is fixed by its cell and marker, not by text: 48 + 7, and 12 for
        // the separator. Reserve it only when the measured groups still fit beside it.
        val appsNeeded = with(density) { (AppCell + AppMarker + AppSeparator).roundToPx() }
        val fits = selectorHeight + appsNeeded <= heightLimit
        // Report the real result; equal writes are no-ops, so this settles in one frame.
        onAppsFit(fits)
        val showApps = apps.isNotEmpty() && fits
        val appSpace = if (!showApps) emptyList() else subcompose(Slot.Apps) {
            Column(Modifier.fillMaxWidth()) {
                AppsStrip(apps, reduceMotion, Modifier.fillMaxWidth(), onApp)
                Box(Modifier.padding(top = 6.dp, bottom = 5.dp).fillMaxWidth().height(1.dp).background(DockLine))
            }
        }.map { it.measure(Constraints(maxWidth = width, maxHeight = heightLimit - selectorHeight)) }
        val contentHeight = selectorHeight + appSpace.sumOf { it.height }
        layout(width, contentHeight.coerceIn(0, heightLimit)) {
            var y = 0
            for (part in appSpace) { part.place(0, y); y += part.height }
            for (part in selectorSpace) { part.place((width - part.width) / 2, y); y += part.height }
        }
    }
}

private enum class Slot { Selectors, Apps }

// The two switch groups (and any window tiles): side by side when the pane has the room, stacked
// when it does not. Each group is centered inside the surface's width at every size.
@Composable
private fun SelectorGroups(
    groups: DockModel.Groups,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        val sideBySide = maxWidth >= SideBySideAt
        val showDisplays = groups.displays.isNotEmpty()
        val showDesktops = groups.desktops.isNotEmpty() || groups.more
        if (sideBySide && showDisplays && showDesktops) {
            val density = LocalDensity.current
            val gap = with(density) { TileGap.roundToPx() }
            val pitch = with(density) { Cell.roundToPx() } + gap
            val displayCells = groups.displays.size
            val desktopCells = groups.desktops.size + if (groups.more) 1 else 0
            val avail = constraints.maxWidth - with(density) { GroupGap.roundToPx() }
            val natD = (displayCells * pitch - gap).coerceAtLeast(0)
            val natK = (desktopCells * pitch - gap).coerceAtLeast(0)
            if (natD + natK <= avail) {
                // Both groups are short: each wraps to its own natural width, so the surface
                // never draws a full-width strip of empty bar around one tile.
                Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(GroupGap)) {
                    DisplayGroup(groups.displays, Modifier, onDisplay)
                    DesktopGroup(groups.desktops, groups.more, Modifier, onDesktop)
                }
            } else {
                // Split the width, giving a short group what it needs and the long one the rest.
                val half = avail / 2
                var d = when {
                    natD <= half -> natD
                    natK <= half -> avail - natK
                    else -> half
                }
                var k = (avail - d).coerceAtLeast(0)
                // Keep a caption readable: a short group still gets a minimum lane.
                val min = with(density) { 96.dp.roundToPx() }
                if (d < min && k - (min - d) >= min) { k -= min - d; d = min }
                else if (k < min && d - (min - k) >= min) { d -= min - k; k = min }
                Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(GroupGap)) {
                    DisplayGroup(groups.displays, Modifier.width(with(density) { d.toDp() }), onDisplay)
                    DesktopGroup(groups.desktops, groups.more, Modifier.width(with(density) { k.toDp() }), onDesktop)
                }
            }
        } else Column(
            verticalArrangement = Arrangement.spacedBy(Space.s8),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (showDisplays) DisplayGroup(groups.displays, Modifier, onDisplay)
            if (showDesktops) DesktopGroup(groups.desktops, groups.more, Modifier, onDesktop)
        }
    }
}

@Composable
private fun DisplayGroup(displays: List<DockModel.Item.Display>, modifier: Modifier, onDisplay: (String) -> Unit) {
    DockGroup(tr("Displays"), Ico.display, displays.indexOfFirst { it.current }, displays.size, modifier) {
        items(displays, key = { "display-${it.selectionId}" }) { item -> DisplayTile(item) { onDisplay(item.selectionId) } }
    }
}

@Composable
private fun DesktopGroup(desktops: List<DockModel.Item.Desktop>, more: Boolean, modifier: Modifier, onDesktop: (String, String) -> Unit) {
    DockGroup(tr("Desktops"), Ico.deck, desktops.indexOfFirst { it.current }, desktops.size + if (more) 1 else 0, modifier) {
        items(desktops, key = { "desk-${it.displayId}-${it.spaceId}" }) { item -> DesktopTile(item) { onDesktop(item.displayId, item.spaceId) } }
        if (more) item(key = "more") { MoreTile() }
    }
}

@Composable
private fun WindowGroup(windows: List<DockModel.Item.Window>, modifier: Modifier) {
    DockGroup(tr("Windows"), Ico.overview, -1, windows.size, modifier) {
        items(windows, key = { "win-${it.wid}" }) { item -> WindowTile(item) }
    }
}

// A caption (its icon and name) and one row that scrolls on its own. The row starts at the current
// item, keeps every tile whole at rest, and fades with a chevron where more waits.
@Composable
private fun DockGroup(
    caption: String,
    icon: ImageVector,
    currentIndex: Int,
    cells: Int,
    modifier: Modifier,
    content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit,
) {
    val list = rememberLazyListState()
    val density = LocalDensity.current
    Column(modifier) {
        Row(
            Modifier.padding(start = Space.s8, bottom = Space.s4).semantics { heading() },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, tint = Muted, modifier = Modifier.size(13.dp))
            Text(caption, color = Muted, fontSize = TypeSize.s11, fontWeight = FontWeight.SemiBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s4))
        }
        BoxWithConstraints {
            // Whole cells only, in pixels: the row is sized to a whole number of cells with equal
            // margins, so a snap at either end rests on whole cells and pixel rounding cannot make
            // a short row scroll.
            val fit = DockModel.rowWindow(constraints.maxWidth, cells,
                with(density) { Cell.roundToPx() }, with(density) { TileGap.roundToPx() })
            val overflow = fit.whole < cells
            val pitch = with(density) { (Cell + TileGap).roundToPx() }
            // The lane the row lives in. When it scrolls that is the whole width, so the equal
            // margins are real layout and the edge fade sits in them, never over a tile; when it
            // all fits it is the row's natural width, so a short group stays short.
            val lane = if (overflow) constraints.maxWidth else fit.widthPx
            LaunchedEffect(currentIndex, list, fit) {
                if (currentIndex < 0) return@LaunchedEffect
                val first = list.firstVisibleItemIndex
                val offset = list.firstVisibleItemScrollOffset
                // With no offset the first `whole` tiles are exactly the whole ones; with an offset
                // the first tile is partly out.
                val lastWhole = first + fit.whole - 1
                val shown = currentIndex in first..lastWhole && (currentIndex > first || offset == 0)
                // A width change can leave the current tile outside: bring it back, but leave an
                // ordinary manual scroll alone while the current tile is still whole.
                if (!shown) list.scrollToItem(DockModel.firstShown(currentIndex, fit.whole, cells))
            }
            // A scroll that rests mid-cell (an accessibility page is a viewport, not a whole
            // pitch) moves on to the nearest whole cell. It never starts while one runs, and it
            // never returns a manual scroll to the selected item.
            LaunchedEffect(list, pitch, overflow) {
                if (!overflow) return@LaunchedEffect
                snapshotFlow { list.isScrollInProgress }.collect { scrolling ->
                    if (scrolling) return@collect
                    val first = list.layoutInfo.visibleItemsInfo.firstOrNull() ?: return@collect
                    val delta = DockModel.snapDelta(first.offset, pitch)
                    if (delta != 0) list.scrollBy(delta.toFloat())
                }
            }
            Box(Modifier.align(Alignment.Center).width(with(density) { lane.toDp() })) {
                LazyRow(
                    state = list,
                    modifier = Modifier.align(Alignment.Center).width(with(density) { fit.widthPx.toDp() }),
                    horizontalArrangement = Arrangement.spacedBy(TileGap),
                    verticalAlignment = Alignment.CenterVertically,
                    userScrollEnabled = overflow,
                    // A scroll comes to rest on a tile's leading edge, never halfway through one.
                    flingBehavior = rememberSnapFlingBehavior(lazyListState = list, snapPosition = SnapPosition.Start),
                    content = content,
                )
                if (overflow) {
                    if (list.canScrollBackward) EdgeCue(forward = false, fadeWidth = fit.marginPx)
                    if (list.canScrollForward) EdgeCue(forward = true, fadeWidth = fit.marginPx)
                }
            }
        }
    }
}

// The hint that a group goes on: a fade toward the edge and a small chevron pointing that way. It is
// decorative (no semantics) and takes no touch, so the tiles under it stay usable. matchParentSize
// keeps it out of the row's height: a cue never makes the Dock taller.
@Composable
private fun BoxScope.EdgeCue(forward: Boolean, fadeWidth: Float) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // End is direction-aware: in RTL the list's end is on the left, so forward is the end both ways.
    val atEnd = forward
    val physicalRight = if (rtl) !atEnd else atEnd
    // The gradient fades into the bar at the physical edge whichever side it sits on.
    val colors = if (physicalRight) listOf(Color.Transparent, DockBar) else listOf(DockBar, Color.Transparent)
    val arrow = when {
        forward && rtl -> Ico.left
        forward -> Ico.right
        rtl -> Ico.right
        else -> Ico.left
    }
    val density = LocalDensity.current
    val width = with(density) { fadeWidth.toDp() }
    val cue = with(density) { CueWidth.roundToPx() }
    Box(Modifier.matchParentSize(), contentAlignment = if (atEnd) Alignment.CenterEnd else Alignment.CenterStart) {
        Box(
            Modifier.width(width).fillMaxHeight().background(Brush.horizontalGradient(colors)),
            contentAlignment = if (physicalRight) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            // Decide in the same rounded pixels the gutter reserved, never in dp from a pixel width.
            if (DockModel.cueArrow(fadeWidth, cue)) Icon(arrow, null, tint = Muted, modifier = Modifier.padding(horizontal = Space.s2).size(12.dp))
        }
    }
}

// The apps row: one scrolling strip of real Mac app icons, whole cells at rest like the groups.
@Composable
private fun AppsStrip(
    apps: List<ViewerDockApp>,
    reduceMotion: Boolean,
    modifier: Modifier,
    onApp: (ViewerDockApp) -> Boolean,
) {
    val list = rememberLazyListState()
    val density = LocalDensity.current
    BoxWithConstraints(modifier) {
        val cell = with(density) { AppCell.roundToPx() }
        val gap = with(density) { TileGap.roundToPx() }
        // Whether the row overflows at this width decides whether a cue gutter is reserved. The
        // gutter is real layout: a narrow pane still shows the chevron instead of losing it in a
        // 6 dp margin, and the fade never sits over a cell.
        val overflow = DockModel.rowWindow(constraints.maxWidth, apps.size, cell, gap).whole < apps.size
        val gutter = if (overflow) with(density) { CueWidth.roundToPx() } else 0
        val fit = DockModel.rowWindow(constraints.maxWidth - 2 * gutter, apps.size, cell, gap)
        val pitch = cell + gap
        LazyRow(
            state = list,
            modifier = Modifier.align(Alignment.Center).width(with(density) { fit.widthPx.toDp() }),
            horizontalArrangement = Arrangement.spacedBy(TileGap),
            verticalAlignment = Alignment.CenterVertically,
            userScrollEnabled = overflow,
            flingBehavior = rememberSnapFlingBehavior(lazyListState = list, snapPosition = SnapPosition.Start),
        ) {
            // No key: a refreshed row updates the cell in place, so nothing slides under a finger.
            itemsIndexed(apps) { _, app -> AppTile(app, reduceMotion) { onApp(app) } }
        }
        if (overflow) {
            // Same whole-cell correction as the switch groups: an accessibility page is a viewport,
            // not a pitch, so a row resting mid-cell moves on to the nearest whole cell.
            LaunchedEffect(list, pitch, overflow) {
                snapshotFlow { list.isScrollInProgress }.collect { scrolling ->
                    if (scrolling) return@collect
                    val first = list.layoutInfo.visibleItemsInfo.firstOrNull() ?: return@collect
                    val delta = DockModel.snapDelta(first.offset, pitch)
                    if (delta != 0) list.scrollBy(delta.toFloat())
                }
            }
            if (list.canScrollBackward) EdgeCue(forward = false, fadeWidth = gutter.toFloat())
            if (list.canScrollForward) EdgeCue(forward = true, fadeWidth = gutter.toFloat())
        }
    }
}

// One app: a whole 48 dp target with its icon (or a dignified initial), a dot under a running app
// and a wider bar under the front one. The name and what a tap does are its accessible label. A
// pointer, a keyboard and an accessibility action all share one guarded action, and the action
// reports whether the client took it so a refusal keeps the Dock open.
@Composable
private fun AppTile(app: ViewerDockApp, reduceMotion: Boolean, onTap: () -> Boolean) {
    val status = when {
        app.front -> tr("Current app")
        app.running -> tr("Running")
        else -> ""
    }
    val description = if (status.isEmpty()) app.name else "${app.name}, $status"
    val actionLabel = if (app.running) tr("Switch") else tr("Open")
    // A tap retained from a row that has gone does nothing, even if the same app comes back later:
    // the latch belongs to this cell's composition, not to the app.
    val latch = remember(app) { TapLatch() }
    DisposableEffect(app) { onDispose { latch.live = false } }
    val interaction = remember { MutableInteractionSource() }
    var focused by remember { mutableStateOf(false) }
    val act = { if (latch.live) onTap() else false }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .size(AppCell)
                // A plain press, so the tap accessibility keeps is a closure of ours: one held
                // from a row that has gone must do nothing, and must not touch a disposed node.
                .then(
                    if (reduceMotion) Modifier
                    else Modifier.indication(interaction, ripple(color = Color.White.copy(alpha = 0.18f))),
                )
                .onFocusChanged { focused = it.isFocused }
                .onKeyEvent { event ->
                    val activates = event.key == Key.Enter || event.key == Key.Spacebar ||
                        event.key == Key.DirectionCenter || event.key == Key.NumPadEnter
                    if (event.type == KeyEventType.KeyUp && activates) { act(); true } else false
                }
                .focusable()
                // Keyboard focus is drawn as a ring, not only implied: Tab and the D-pad reach every cell.
                .then(if (focused) Modifier.border(2.dp, Ink, MaterialTheme.shapes.medium) else Modifier)
                .pointerInput(app) {
                    detectTapGestures(onPress = { offset ->
                        val press = PressInteraction.Press(offset)
                        interaction.emit(press)
                        val released = tryAwaitRelease()
                        interaction.emit(if (released) PressInteraction.Release(press) else PressInteraction.Cancel(press))
                        if (released && latch.live) onTap()
                    })
                }
                .semantics(mergeDescendants = true) {
                    contentDescription = description
                    role = Role.Button
                    onClick(label = actionLabel) { act() }
                },
            contentAlignment = Alignment.Center,
        ) {
            val icon = app.icon?.takeIf { !it.isRecycled && it.width > 0 && it.height > 0 }
            if (icon != null) {
                // The art is the tile: no generic square behind a real icon.
                Image(icon.asImageBitmap(), null, Modifier.size(AppIcon).clip(MaterialTheme.shapes.small))
            } else {
                Box(
                    Modifier.size(AppIcon).clip(MaterialTheme.shapes.small).background(TileFill),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        appInitial(app.name),
                        color = Ink, fontSize = TypeSize.s16, fontWeight = FontWeight.Medium, maxLines = 1,
                    )
                }
            }
        }
        Box(Modifier.height(7.dp), contentAlignment = Alignment.Center) {
            when {
                // A shape, not only a colour: a bar is the front app, a dot another running one.
                app.front -> Box(Modifier.width(12.dp).height(3.dp).clip(CircleShape).background(Dot))
                app.running -> Box(Modifier.size(4.dp).clip(CircleShape).background(Dot))
            }
        }
    }
}

// The dignified initial for an app without a usable icon: the first full grapheme, so an emoji or
// a surrogate pair stays whole instead of becoming a lone UTF-16 half. A blank name is "?".
internal fun appInitial(name: String): String {
    val text = name.trim()
    if (text.isEmpty()) return "?"
    val breaks = java.text.BreakIterator.getCharacterInstance()
    breaks.setText(text)
    val end = breaks.next()
    if (end <= 0) return "?"
    return text.substring(0, end).uppercase()
}

// Whether the tap from this cell is still live: cleared when its composition is disposed.
private class TapLatch { var live = true }

@Composable
private fun DockHandle(modifier: Modifier, onOpen: () -> Unit) {
    val density = LocalDensity.current
    val label = tr("Show Dock")
    Box(
        modifier
            .width(96.dp).height(48.dp)
            .clickable(role = Role.Button, onClickLabel = label) { onOpen() }
            .pointerInput(Unit) {
                var dy = 0f
                detectVerticalDragGestures(
                    onDragStart = { dy = 0f },
                    onVerticalDrag = { change, amount ->
                        change.consume()
                        dy += with(density) { amount.toDp().value }
                        if (DockModel.swipeOpens(startedOnHandle = true, dyDp = dy)) { dy = 0f; onOpen() }
                    },
                )
            }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Box(
            Modifier.padding(bottom = Space.s8).width(64.dp).height(24.dp)
                .clip(RoundedCornerShape(topStart = Radius.r12, topEnd = Radius.r12)).background(Color(0xCC2A2B2F)),
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.width(34.dp).height(4.dp).clip(CircleShape).background(Color(0xCCFFFFFF)))
        }
    }
}

// A tile: a 48 dp hit target with a smaller-looking pill inside, and the current mark under it.
// current: accent fill and a dot (a shape, not only colour). busy: a wait, drawn as a spinner.
@Composable
private fun Tile(
    current: Boolean,
    enabled: Boolean,
    busy: Boolean,
    description: String,
    onClick: () -> Unit,
    content: @Composable BoxScope.() -> Unit,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .size(Cell)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = ripple(color = Color.White.copy(alpha = 0.22f)),
                    enabled = enabled,
                    role = Role.Button,
                ) { onClick() }
                .clearAndSetSemantics {
                    role = Role.Button
                    selected = current
                    if (!enabled) disabled()
                    contentDescription = description
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.size(Pill).clip(MaterialTheme.shapes.medium)
                    .background(if (current) TileOn else if (enabled) TileFill else TileOff),
                contentAlignment = Alignment.Center,
            ) {
                // A tile that cannot be tapped reads quieter, unless it is the current one or busy.
                Box(
                    Modifier.then(if (!enabled && !busy && !current) Modifier.alpha(0.5f) else Modifier),
                    contentAlignment = Alignment.Center,
                ) { content() }
            }
        }
        Box(Modifier.height(7.dp), contentAlignment = Alignment.Center) {
            when {
                busy -> CircularProgressIndicator(Modifier.size(7.dp), color = Ink, strokeWidth = 1.4.dp)
                current -> Box(Modifier.size(5.dp).clip(CircleShape).background(Dot))
            }
        }
    }
}

@Composable
private fun DisplayTile(item: DockModel.Item.Display, onClick: () -> Unit) {
    val name = item.name.ifBlank { tr("This screen") }
    val kind = when {
        item.starting -> tr("Start virtual display")
        item.virtual -> tr("Virtual display")
        item.primary -> tr("Main display")
        else -> tr("Display {n}", "n" to item.number)
    }
    val status = when {
        item.current -> tr("Viewing")
        item.switching -> tr("Switching")
        else -> ""
    }
    val description = listOf(name, kind, status).filter { it.isNotEmpty() }.joinToString(", ")
    // Progress belongs to the request in flight, not to an offered slot that has not been chosen:
    // an idle virtual slot shows its plus, and only "switching" shows a spinner.
    Tile(item.current, item.enabled, item.switching, description, onClick) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            DockMonitor(virtual = item.virtual, tint = Ink)
            Text(item.number.toString(), color = Ink, fontSize = TypeSize.s11, fontWeight = FontWeight.Medium, maxLines = 1)
        }
    }
}

@Composable
private fun DesktopTile(item: DockModel.Item.Desktop, onClick: () -> Unit) {
    val label = tr("Desktop {n}", "n" to item.number)
    val description = if (item.current) label + ", " + tr("Current") else label
    Tile(item.current, item.enabled, false, description, onClick) {
        Text(item.number.toString(), color = Ink, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

@Composable
private fun MoreTile() {
    Tile(false, false, false, tr("More desktops are on this Mac than this list shows"), {}) {
        Icon(Ico.more, null, tint = Ink, modifier = Modifier.size(16.dp))
    }
}

@Composable
private fun WindowTile(item: DockModel.Item.Window) {
    Tile(item.current, false, false, item.title, {}) {
        Text(item.title.take(2), color = Ink, fontSize = TypeSize.s14, maxLines = 1, overflow = TextOverflow.Clip)
    }
}

@Composable
private fun DockMonitor(virtual: Boolean, tint: Color) {
    Canvas(Modifier.size(width = 18.dp, height = 12.dp)) {
        val stroke = 1.4.dp.toPx()
        drawRoundRect(
            color = tint, topLeft = Offset(stroke, stroke),
            size = Size(size.width - stroke * 2, size.height * 0.66f),
            cornerRadius = CornerRadius(2.5.dp.toPx(), 2.5.dp.toPx()) /* optical: the drawn screen */, style = Stroke(stroke),
        )
        drawLine(tint, Offset(size.width / 2, size.height * 0.7f), Offset(size.width / 2, size.height * 0.88f), stroke)
        drawLine(tint, Offset(size.width * 0.34f, size.height * 0.88f), Offset(size.width * 0.66f, size.height * 0.88f), stroke)
        if (virtual) {
            val cx = size.width / 2
            val cy = size.height * 0.36f
            val r = 3.dp.toPx()
            drawLine(tint, Offset(cx - r, cy), Offset(cx + r, cy), stroke)
            drawLine(tint, Offset(cx, cy - r), Offset(cx, cy + r), stroke)
        }
    }
}

// Disposal runs after composition. Recheck at placement so the old guard cannot catch a DOWN
// in the frame between removing the Dock and recomposing this pane.
@Composable
internal fun DockPictureShield(shield: DockShield, modifier: Modifier = Modifier, onTap: () -> Unit) {
    Layout(modifier = modifier, content = {
        Box(Modifier.fillMaxSize().clickable(interactionSource = null, indication = null, onClick = onTap)
            .semantics { contentDescription = tr("Hide Dock") })
    }) { children, constraints ->
        val guard = children.single().measure(constraints)
        layout(guard.width, guard.height) {
            if (shield.active) guard.place(0, 0)
        }
    }
}
