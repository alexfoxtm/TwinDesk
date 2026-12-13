// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock: one floating dark surface with two labelled groups, Displays and Desktops,
// each with recognizable icons, a calm tile for every item and a short current mark (an accent fill
// and a dot), like the macOS Dock. It switches displays and desktops (DockModel lists them). The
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
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
// Wide enough for two groups of six tiles, each 6 × 48 dp plus five 4 dp gaps and 2 dp edge padding:
// 2 × 312 + the 10 dp between the groups. Below it the groups stack and use the whole width.
private val SideBySideAt = 634.dp

private fun now() = android.os.SystemClock.uptimeMillis()

// The Dock and its handle. state: the shared visibility (the toolbar's Displays & desktops button opens
// it). items: DockModel.items. note: why a switch is waiting or did not happen.
@Composable
internal fun BoxScope.MacDock(
    state: MutableState<DockModel.Visibility>,
    items: List<DockModel.Item>,
    note: String,
    reduceMotion: Boolean,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
) {
    var visibility by state
    val open = visibility.shown && items.isNotEmpty()
    LaunchedEffect(visibility, items.isEmpty()) {
        if (items.isEmpty() && visibility.shown) visibility = DockModel.Visibility()
        val left = visibility.left(now()) ?: return@LaunchedEffect
        delay(left)
        if (visibility.due(now())) visibility = DockModel.Visibility()
    }
    BackHandler(open) { visibility = visibility.outside() }
    if (open) {
        // A tap outside the Dock hides it and does not reach the Mac.
        Box(Modifier.fillMaxSize().zIndex(3f).clickable(remember { MutableInteractionSource() }, null) {
            visibility = visibility.outside()
        }.semantics { contentDescription = tr("Hide Dock") })
    } else if (items.isNotEmpty()) {
        DockHandle(Modifier.align(Alignment.BottomCenter).zIndex(3f)) { visibility = visibility.open(now()) }
    }
    AnimatedVisibility(
        open,
        enter = if (reduceMotion) EnterTransition.None else fadeIn() + slideInVertically { it / 2 },
        exit = if (reduceMotion) ExitTransition.None else fadeOut() + slideOutVertically { it / 2 },
        modifier = Modifier.align(Alignment.BottomCenter).zIndex(4f).padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (note.isNotEmpty()) Text(
                note, color = Ink, fontSize = 12.sp,
                modifier = Modifier.padding(bottom = 6.dp).clip(RoundedCornerShape(12.dp)).background(DockBar)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
            DockSurface(
                items = items,
                onTouch = { visibility = visibility.touch(now()) },
                onDisplay = { onDisplay(it); visibility = visibility.picked() },
                onDesktop = { d, s -> onDesktop(d, s); visibility = visibility.picked() },
            )
        }
    }
}

// One surface, two captioned groups. Side by side when the pane has the room, stacked when it does not.
@Composable
private fun DockSurface(
    items: List<DockModel.Item>,
    onTouch: () -> Unit,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
) {
    val groups = remember(items) { DockModel.groups(items) }
    Column(
        Modifier
            .widthIn(max = 760.dp)
            .clip(RoundedCornerShape(22.dp))
            .background(DockBar)
            .border(1.dp, DockLine, RoundedCornerShape(22.dp))
            // Every touch on the Dock counts as the last touch (observed, not consumed).
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        awaitPointerEvent(PointerEventPass.Initial)
                        onTouch()
                    }
                }
            }
            .padding(horizontal = 8.dp, vertical = 8.dp),
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val sideBySide = maxWidth >= SideBySideAt
            val showDisplays = groups.displays.isNotEmpty()
            val showDesktops = groups.desktops.isNotEmpty() || groups.more
            if (sideBySide) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GroupGap)) {
                if (showDisplays) DisplayGroup(groups.displays, Modifier.weight(1f), onDisplay)
                if (showDesktops) DesktopGroup(groups.desktops, groups.more, Modifier.weight(1f), onDesktop)
            } else Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (showDisplays) DisplayGroup(groups.displays, Modifier.fillMaxWidth(), onDisplay)
                if (showDesktops) DesktopGroup(groups.desktops, groups.more, Modifier.fillMaxWidth(), onDesktop)
            }
        }
        if (groups.windows.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            WindowGroup(groups.windows, Modifier.fillMaxWidth())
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
    LaunchedEffect(currentIndex, list) {
        if (currentIndex < 0) return@LaunchedEffect
        list.scrollToItem(currentIndex)
        // Center the current item when the row is longer than its pane; a short row is already centered.
        val info = list.layoutInfo
        val viewport = info.viewportEndOffset - info.viewportStartOffset
        val shown = info.visibleItemsInfo.firstOrNull { it.index == currentIndex } ?: return@LaunchedEffect
        val wanted = (viewport - shown.size) / 2
        if (wanted > 0 && (list.canScrollForward || list.canScrollBackward)) list.scrollBy((shown.offset - wanted).toFloat())
    }
    Column(modifier) {
        Row(
            Modifier.padding(start = 6.dp, bottom = 4.dp).semantics { heading() },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, tint = Muted, modifier = Modifier.size(13.dp))
            Text(caption, color = Muted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 5.dp))
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // A short group is centered by its own padding. Long groups keep a small edge padding and
            // scroll, so the first tile is never half off at rest just because the arrangement is centered.
            val contentWidth = if (cells == 0) 0.dp else Cell * cells + TileGap * (cells - 1)
            val lead = ((maxWidth - contentWidth) / 2 - 2.dp).coerceAtLeast(0.dp)
            LazyRow(
                state = list,
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 2.dp + lead),
                horizontalArrangement = Arrangement.spacedBy(TileGap),
                verticalAlignment = Alignment.CenterVertically,
                // A scroll comes to rest on a tile, never halfway through one.
                flingBehavior = rememberSnapFlingBehavior(lazyListState = list),
                content = content,
            )
            if (list.canScrollBackward) EdgeCue(forward = false)
            if (list.canScrollForward) EdgeCue(forward = true)
        }
    }
}

// The hint that a group goes on: a fade toward the edge and a small chevron pointing that way. It is
// decorative (no semantics) and takes no touch, so the tiles under it stay whole and usable.
@Composable
private fun BoxScope.EdgeCue(forward: Boolean) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // End is direction-aware: in RTL the list's end is on the left, so forward is the end both ways.
    val atEnd = forward
    val align = if (atEnd) Alignment.CenterEnd else Alignment.CenterStart
    val colors = if (atEnd) listOf(Color.Transparent, DockBar) else listOf(DockBar, Color.Transparent)
    val arrow = when {
        forward && rtl -> Ico.left
        forward -> Ico.right
        rtl -> Ico.right
        else -> Ico.left
    }
    Box(
        Modifier.align(align).width(30.dp).fillMaxHeight().background(Brush.horizontalGradient(colors)),
        contentAlignment = if (atEnd) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Icon(arrow, null, tint = Muted, modifier = Modifier.padding(horizontal = 3.dp).size(12.dp))
    }
}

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
            Modifier.padding(bottom = 6.dp).width(64.dp).height(24.dp)
                .clip(RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)).background(Color(0xCC2A2B2F)),
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.width(34.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Color(0xCCFFFFFF)))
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
                Modifier.size(Pill).clip(RoundedCornerShape(11.dp))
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
    Tile(item.current, item.enabled, item.switching || item.starting, description, onClick) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            DockMonitor(virtual = item.virtual, tint = Ink)
            Text(item.number.toString(), color = Ink, fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1)
        }
    }
}

@Composable
private fun DesktopTile(item: DockModel.Item.Desktop, onClick: () -> Unit) {
    val label = tr("Desktop {n}", "n" to item.number)
    val description = if (item.current) label + ", " + tr("Current") else label
    Tile(item.current, item.enabled, false, description, onClick) {
        Text(item.number.toString(), color = Ink, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1)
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
        Text(item.title.take(2), color = Ink, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Clip)
    }
}

@Composable
private fun DockMonitor(virtual: Boolean, tint: Color) {
    Canvas(Modifier.size(width = 18.dp, height = 12.dp)) {
        val stroke = 1.4.dp.toPx()
        drawRoundRect(
            color = tint, topLeft = Offset(stroke, stroke),
            size = Size(size.width - stroke * 2, size.height * 0.66f),
            cornerRadius = CornerRadius(2.5.dp.toPx(), 2.5.dp.toPx()), style = Stroke(stroke),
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

// A folded window: the picture is in the other pane, so a tap there hides the Dock too (and does
// not reach the Mac) while it is open.
@Composable
internal fun DockPictureShield(onTap: () -> Unit) {
    Box(Modifier.fillMaxSize().clickable(interactionSource = null, indication = null, onClick = onTap)
        .semantics { contentDescription = tr("Hide Dock") })
}
