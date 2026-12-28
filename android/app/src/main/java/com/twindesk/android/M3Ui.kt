// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Material 3 replacements for the Mac look-alikes (MacCard, MacRow, MacSwitch, Pill) that every
// page used to draw, issue #228. Rows are ListItems in one Surface group; a switch is the M3
// Switch on a toggleable row; status is a chip; an overflow is a vertical more icon with a menu.
package com.twindesk.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// The vertical overflow the Material 3 (and One UI) menus use; Ico.more is the horizontal dots.
internal val MoreVert: ImageVector = lineIcon("moreVert", "M10 4.5h.1 M10 10h.1 M10 15.5h.1")

// One settings card: an optional section title and action above a group of rows on a translucent
// surface with the large shape. The rows divide themselves (first = false).
@Composable
internal fun SettingsGroup(
    title: String = "",
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.padding(bottom = Space.s16)) {
        if (title.isNotEmpty() || action != null) Row(
            Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s4, bottom = Space.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // A group title is a heading, so TalkBack can jump between sections. An empty title
            // adds no heading node; the row can still be drawn for its action.
            Text(
                title,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.weight(1f).then(
                    if (title.isNotEmpty()) Modifier.semantics { heading() } else Modifier,
                ),
            )
            action?.invoke()
        }
        CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurface) {
            Column(Modifier.fillMaxWidth().auroraGlass(radius = Radius.r16, base = MaterialTheme.colorScheme.surfaceContainer), content = content)
        }
    }
}

// One row: the label, an optional hint under it, and trailing controls. A tap on the row is its
// action when onClick is given. first leaves out the divider above the row.
@Composable
internal fun SettingsRow(
    label: String,
    hint: String = "",
    first: Boolean = false,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    SettingsDivider(first)
    val row = Modifier
        .alpha(if (enabled) 1f else 0.38f)
        .then(if (onClick != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick) else Modifier)
    if (trailing != null) TrailingListItem(row, label, hint, trailing)
    else ListItem(
        headlineContent = { Text(label, fontWeight = FontWeight.Medium) },
        supportingContent = if (hint.isNotEmpty()) ({ Text(hint) }) else null,
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = row,
    )
}

// A ListItem with trailing controls, drawn as the M3 one: its paddings, its least heights for one, two
// and three lines, and the controls at the top beside a hint of more than one line. The M3 one always
// keeps them beside the text, however little room is left for it; here they go under it (fitsBeside).
@Composable
private fun TrailingListItem(modifier: Modifier, label: String, hint: String, trailing: @Composable RowScope.() -> Unit) {
    val hintLines = remember { intArrayOf(0) } // written while the text is measured, read right after it
    val colors = MaterialTheme.colorScheme
    Layout(
        content = {
            Column {
                // Provided, not passed as style=: the M3 one merges into the current style, and keeps its line spacing.
                ProvideTextStyle(MaterialTheme.typography.bodyLarge) { Text(label, color = colors.onSurface, fontWeight = FontWeight.Medium) }
                if (hint.isNotEmpty()) ProvideTextStyle(MaterialTheme.typography.bodyMedium) {
                    Text(hint, color = colors.onSurfaceVariant, onTextLayout = { hintLines[0] = it.lineCount })
                }
            }
            CompositionLocalProvider(LocalContentColor provides colors.onSurfaceVariant) {
                ProvideTextStyle(MaterialTheme.typography.labelSmall) { RowControls(trailing) }
            }
        },
        modifier = Modifier.semantics(mergeDescendants = true) {}.then(modifier).fillMaxWidth(),
    ) { (text, controls), c ->
        val side = Space.s16.roundToPx()
        val w = c.maxWidth - 2 * side
        val ctl = controls.measure(Constraints(maxWidth = w))
        val beside = ctl.width == 0 || fitsBeside(w, ctl.width, side, text.minIntrinsicWidth(Constraints.Infinity))
        val txt = text.measure(Constraints(maxWidth = if (beside && ctl.width > 0) w - ctl.width - side else w))
        val threeLine = hint.isNotEmpty() && hintLines[0] > 1
        val pad = (if (threeLine) Space.s12 else Space.s8).roundToPx()
        val least = (if (hint.isEmpty()) 56.dp else if (threeLine) 88.dp else 72.dp).roundToPx()
        if (beside) {
            val h = maxOf(least, maxOf(txt.height, ctl.height) + 2 * pad)
            fun at(part: Int) = if (threeLine) pad else (h - part) / 2
            layout(c.maxWidth, h) {
                txt.placeRelative(side, at(txt.height))
                ctl.placeRelative(side + w - ctl.width, at(ctl.height))
            }
        } else {
            val end = Space.s12.roundToPx()
            layout(c.maxWidth, end + txt.height + Space.s8.roundToPx() + ctl.height + end) {
                txt.placeRelative(side, end)
                ctl.placeRelative(side + w - ctl.width, end + txt.height + Space.s8.roundToPx())
            }
        }
    }
}

// A row that is one switch for TalkBack: the row carries the label, the hint, the checked state,
// the switch role and the toggle action, and the drawn Switch adds none of its own.
@Composable
internal fun SettingsSwitchRow(
    label: String,
    hint: String,
    on: Boolean,
    first: Boolean = false,
    enabled: Boolean = true,
    onChange: (Boolean) -> Unit,
) {
    SettingsDivider(first)
    ListItem(
        headlineContent = { Text(label, fontWeight = FontWeight.Medium) },
        supportingContent = if (hint.isNotEmpty()) ({ Text(hint) }) else null,
        trailingContent = { Switch(checked = on, onCheckedChange = null, enabled = enabled) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier
            .alpha(if (enabled) 1f else 0.38f)
            .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange),
    )
}

// The hairline between rows in a group, inset past the row's icon/label edge.
@Composable
private fun SettingsDivider(first: Boolean) {
    if (!first) HorizontalDivider(
        modifier = Modifier.padding(start = Space.s16),
        thickness = Dp.Hairline, color = pal.edge,
    )
}

// A status chip: a label in a tonal container, never a fake button. M3 chips are actions, so a
// state ("Allowed", "Paired", "Wi-Fi only") uses the chip's shape and colour, not its click.
@Composable
internal fun StatusChip(text: String, kind: String = "") {
    val scheme = MaterialTheme.colorScheme
    val container = when (kind) {
        "good" -> scheme.secondaryContainer
        "bad" -> scheme.errorContainer
        "muted" -> scheme.surfaceVariant
        else -> scheme.primaryContainer
    }
    val content = when (kind) {
        "good" -> scheme.onSecondaryContainer
        "bad" -> scheme.onErrorContainer
        "muted" -> scheme.onSurfaceVariant
        else -> scheme.onPrimaryContainer
    }
    Surface(shape = MaterialTheme.shapes.small, color = container, contentColor = content) {
        Text(
            text,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = Space.s8, vertical = Space.s4),
        )
    }
}

// The overflow control: a vertical more icon that opens a fold-aware menu. The menu's items get
// dismiss() so each one closes it, as Material 3 menus do.
@Composable
internal fun MoreMenu(
    contentDescription: String,
    modifier: Modifier = Modifier,
    inContentPane: Boolean = true,
    content: @Composable ColumnScope.(dismiss: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        IconButton(onClick = { open = true }) {
            Icon(MoreVert, contentDescription, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        FoldDropdownMenu(expanded = open, onDismissRequest = { open = false }, inContentPane = inContentPane) {
            content { open = false }
        }
    }
}

// A single-choice segmented control: one M3 SegmentedButton per option, the current one checked.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Segments(
    options: List<Pair<String, String>>,
    selected: String,
    modifier: Modifier = Modifier,
    onPick: (String) -> Unit,
) {
    SingleChoiceSegmentedButtonRow(modifier) {
        options.forEachIndexed { i, (id, label) ->
            SegmentedButton(
                selected = id == selected,
                onClick = { if (id != selected) onPick(id) },
                shape = SegmentedButtonDefaults.itemShape(i, options.size),
            ) { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}
