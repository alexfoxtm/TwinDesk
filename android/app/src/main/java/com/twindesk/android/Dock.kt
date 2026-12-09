// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's Dock: rounded tiles on a translucent bar along the bottom, a dot under the current
// item, like the macOS Dock. It switches displays and desktops (DockModel lists them). It is an overlay:
// it never takes room from the picture, never letterboxes it and never changes the viewer size the Mac
// gets. Hidden by default; a small handle at the bottom shows it (a tap, or an upward swipe that starts
// on the handle). It hides 3 s after the last touch on it, right after a pick, or on a tap outside it;
// touches on it, and that outside tap, never reach the Mac.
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
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay

private val DockBar = Color(0x99303034)
private val DockLine = Color(0x33FFFFFF)
private val TileFill = Color(0xCC4A4A50)
private val TileOn = Color(0xE63A5F99)
private val TileOff = Color(0x663A3A3E)
private val Ink = Color(0xFFF4F4F6)
private val Dot = Color(0xFFE6E6EA)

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
        // The grip stays 72 dp. The slot is the full width so a centred handle can leave the hinge.
        CreaseSafe(Modifier.align(Alignment.BottomCenter).zIndex(3f).fillMaxWidth().height(foldTouchTarget(48.dp))) {
            DockHandle(Modifier) { visibility = visibility.open(now()) }
        }
    }
    AnimatedVisibility(
        open,
        enter = if (reduceMotion) EnterTransition.None else fadeIn() + slideInVertically { it / 2 },
        exit = if (reduceMotion) ExitTransition.None else fadeOut() + slideOutVertically { it / 2 },
        modifier = Modifier.align(Alignment.BottomCenter).zIndex(4f).fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
    ) {
        // The closed grip already leaves the hinge. The open row is the rest of that layout:
        // a full-width slot keeps a centred tile row from being placed back across the crease.
        CreaseSafe(Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (note.isNotEmpty()) Text(
                    note, color = Ink, fontSize = 12.sp,
                    modifier = Modifier.padding(bottom = 6.dp).clip(RoundedCornerShape(12.dp)).background(DockBar)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                )
                DockBarRow(items,
                    onTouch = { visibility = visibility.touch(now()) },
                    onDisplay = { onDisplay(it); visibility = visibility.picked() },
                    onDesktop = { d, s -> onDesktop(d, s); visibility = visibility.picked() },
                )
            }
        }
    }
}

@Composable
private fun DockHandle(modifier: Modifier, onOpen: () -> Unit) {
    val density = LocalDensity.current
    val label = tr("Show Dock")
    Box(
        modifier
            .width(72.dp).height(foldTouchTarget(48.dp))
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
        Box(Modifier.padding(bottom = 8.dp).width(40.dp).height(5.dp).clip(RoundedCornerShape(3.dp)).background(Color(0x99FFFFFF)))
    }
}

@Composable
private fun DockBarRow(
    items: List<DockModel.Item>,
    onTouch: () -> Unit,
    onDisplay: (String) -> Unit,
    onDesktop: (String, String) -> Unit,
) {
    val list = rememberLazyListState()
    val currentAt = items.indexOfFirst { (it is DockModel.Item.Desktop && it.current) }
    LaunchedEffect(currentAt) { if (currentAt > 0) list.scrollToItem((currentAt - 2).coerceAtLeast(0)) }
    LazyRow(
        state = list,
        modifier = Modifier
            .widthIn(max = 720.dp)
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
            },
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        itemsIndexed(items, key = { index, item -> dockKey(index, item) }) { _, item ->
            when (item) {
                is DockModel.Item.Display -> DisplayTile(item) { onDisplay(item.selectionId) }
                is DockModel.Item.Desktop -> DesktopTile(item) { onDesktop(item.displayId, item.spaceId) }
                is DockModel.Item.Window -> WindowTile(item)
                DockModel.Item.Divider -> Box(Modifier.padding(horizontal = 2.dp).width(1.dp).height(44.dp).background(DockLine))
                DockModel.Item.More -> Text("…", color = Ink, fontSize = 18.sp,
                    modifier = Modifier.padding(horizontal = 6.dp).clearAndSetSemantics {
                        contentDescription = tr("More desktops are on this Mac than this list shows")
                    })
            }
        }
    }
}

private fun dockKey(index: Int, item: DockModel.Item): String = when (item) {
    is DockModel.Item.Display -> "display-${item.selectionId}"
    is DockModel.Item.Desktop -> "desk-${item.displayId}-${item.spaceId}"
    is DockModel.Item.Window -> "win-${item.wid}"
    else -> "sep-$index"
}

@Composable
private fun Tile(
    current: Boolean,
    enabled: Boolean,
    highlight: Boolean,
    description: String,
    onClick: () -> Unit,
    content: @Composable BoxScope.() -> Unit,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .size(52.dp)
                .clip(RoundedCornerShape(13.dp))
                .background(if (highlight) TileOn else if (enabled || current) TileFill else TileOff)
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
            content = content,
        )
        // The dot under the current item.
        Box(Modifier.padding(top = 4.dp).size(5.dp).clip(CircleShape).background(if (current) Dot else Color.Transparent))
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
    val status = if (item.current) tr("Viewing") else if (item.switching) tr("Switching") else ""
    val description = listOf(name, kind, status).filter { it.isNotEmpty() }.joinToString(", ")
    Tile(item.current, item.enabled, item.switching, description, onClick) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            DockMonitor()
            Text(item.number.toString(), color = Ink, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

@Composable
private fun DesktopTile(item: DockModel.Item.Desktop, onClick: () -> Unit) {
    val label = tr("Desktop {n}", "n" to item.number)
    val description = if (item.current) label + ", " + tr("Current") else label
    Tile(item.current, item.enabled, false, description, onClick) {
        Text(item.number.toString(), color = if (item.current) Color.White else Ink, fontSize = 20.sp,
            fontWeight = if (item.current) FontWeight.Bold else FontWeight.Medium, maxLines = 1)
    }
}

@Composable
private fun WindowTile(item: DockModel.Item.Window) {
    Tile(item.current, false, false, item.title, {}) {
        Text(item.title.take(2), color = Ink, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Clip)
    }
}

@Composable
private fun DockMonitor() {
    Canvas(Modifier.size(width = 22.dp, height = 16.dp)) {
        val stroke = 1.6.dp.toPx()
        drawRoundRect(
            color = Color(0xFFD5DBE7), topLeft = Offset(stroke, stroke),
            size = Size(size.width - stroke * 2, size.height * 0.68f),
            cornerRadius = CornerRadius(3.dp.toPx(), 3.dp.toPx()), style = Stroke(stroke),
        )
        drawLine(Color(0xFFD5DBE7), Offset(size.width / 2, size.height * 0.72f), Offset(size.width / 2, size.height * 0.92f), stroke)
        drawLine(Color(0xFFD5DBE7), Offset(size.width * 0.32f, size.height * 0.92f), Offset(size.width * 0.68f, size.height * 0.92f), stroke)
    }
}

// A folded window: the picture is in the other pane, so a tap there hides the Dock too (and does
// not reach the Mac) while it is open.
@Composable
internal fun DockPictureShield(onTap: () -> Unit) {
    Box(Modifier.fillMaxSize().clickable(interactionSource = null, indication = null, onClick = onTap)
        .semantics { contentDescription = tr("Hide Dock") })
}
