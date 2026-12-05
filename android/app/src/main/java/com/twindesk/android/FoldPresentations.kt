// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import kotlin.math.roundToInt

internal fun foldedMenuPosition(pane: IntRect, anchor: IntRect, popup: IntSize, rtl: Boolean): IntOffset {
    val x = if (rtl) anchor.right - popup.width else anchor.left
    val y = if (anchor.bottom + popup.height <= pane.bottom) anchor.bottom else anchor.top - popup.height
    return IntOffset(x.coerceIn(pane.left, maxOf(pane.left, pane.right - popup.width)),
        y.coerceIn(pane.top, maxOf(pane.top, pane.bottom - popup.height)))
}

@Composable
internal fun FoldDropdownMenu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    inContentPane: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val root = LocalView.current.rootView
    val hinge = LocalWindowHinge.current.value
    if (hinge?.splitsWindow != true) {
        DropdownMenu(expanded, onDismissRequest, content = content)
    } else if (expanded) {
        val visible = android.graphics.Rect().also(root::getWindowVisibleDisplayFrame)
        val screen = IntArray(2).also(root::getLocationOnScreen)
        val window = IntArray(2).also(root::getLocationInWindow)
        visible.offset(window[0] - screen[0], window[1] - screen[1])
        val cutout = ViewCompat.getRootWindowInsets(root)?.getInsets(WindowInsetsCompat.Type.displayCutout())
        val origin = IntOffset(cutout?.left ?: 0, cutout?.top ?: 0)
        val bounds = IntRect(origin.x, origin.y, root.width - (cutout?.right ?: 0), root.height - (cutout?.bottom ?: 0))
        if (bounds.width <= 0 || bounds.height <= 0) return
        val panes = hinge.panes(origin, bounds.width, bounds.height)
        val target = (if (inContentPane) panes?.content else panes?.controls)?.translate(origin) ?: bounds
        val pane = target.intersect(IntRect(visible.left, visible.top, visible.right, visible.bottom))
        if (pane.width <= 0 || pane.height <= 0) return
        val provider = object : PopupPositionProvider {
            override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset =
                foldedMenuPosition(pane, anchorBounds, popupContentSize, layoutDirection == LayoutDirection.Rtl)
        }
        val density = LocalDensity.current
        Popup(provider, onDismissRequest, PopupProperties(focusable = true)) {
            Surface(
                modifier = with(density) { Modifier.sizeIn(maxWidth = pane.width.toDp(), maxHeight = pane.height.toDp()) },
                shape = MaterialTheme.shapes.extraSmall,
                color = MaterialTheme.colorScheme.surfaceContainer,
                shadowElevation = 3.dp,
            ) {
                Column(Modifier.width(IntrinsicSize.Max).verticalScroll(rememberScrollState()).padding(vertical = 8.dp), content = content)
            }
        }
    }
}

@Composable
internal fun FoldAlertDialog(
    onDismissRequest: () -> Unit,
    containerColor: Color,
    title: @Composable () -> Unit,
    text: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: (@Composable () -> Unit)? = null,
    scrollText: Boolean = true,
) {
    val decor = LocalActivity.current?.window?.decorView
    val hinge = LocalWindowHinge.current.value
    val folded = hinge?.splitsWindow == true && decor != null
    var origin by remember { mutableStateOf(IntOffset.Zero) }
    var card by remember { mutableStateOf(IntRect.Zero) }
    val placement = if (folded) {
        Modifier.fillMaxSize().safeDrawingPadding().onGloballyPositioned {
            // Convert the dialog's local origin to the activity window used by WindowManager.
            val p = it.localToScreen(Offset.Zero)
            if (p.isSpecified) {
                val screen = IntArray(2).also(decor::getLocationOnScreen)
                val window = IntArray(2).also(decor::getLocationInWindow)
                origin = IntOffset(p.x.roundToInt() - screen[0] + window[0], p.y.roundToInt() - screen[1] + window[1])
            }
        }.pointerInput(onDismissRequest) {
            detectTapGestures { p ->
                if (!card.contains(IntOffset(p.x.roundToInt(), p.y.roundToInt()))) onDismissRequest()
            }
        }.layout { child, constraints ->
            val full = IntRect(0, 0, constraints.maxWidth, constraints.maxHeight)
            val pane = hinge.panes(origin, full.width, full.height)?.controls ?: full
            val margin = 16.dp.roundToPx()
            val dialog = child.measure(Constraints(maxWidth = (pane.width - margin).coerceAtLeast(0),
                maxHeight = (pane.height - margin).coerceAtLeast(0)))
            val left = pane.left + (pane.width - dialog.width) / 2
            val top = pane.top + (pane.height - dialog.height) / 2
            layout(full.width, full.height) {
                card = IntRect(left, top, left + dialog.width, top + dialog.height)
                dialog.place(left, top)
            }
        }
    } else Modifier
    AlertDialog(
        onDismissRequest = onDismissRequest,
        modifier = placement,
        properties = DialogProperties(usePlatformDefaultWidth = !folded),
        containerColor = containerColor,
        title = title,
        text = {
            Box(if (folded && scrollText) Modifier.verticalScroll(rememberScrollState()) else Modifier) { text() }
        },
        confirmButton = confirmButton,
        dismissButton = dismissButton,
    )
}
