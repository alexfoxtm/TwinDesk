// TwinDesk — GPL-3.0, see LICENSE.
// The Connection page's Material 3 pieces: a titled group of ListItem rows, the row itself, the
// stock Switch, the row actions, and the vertical overflow. Only the Connection page uses these;
// the shared Mac-style components (Ui.kt) are another issue's.
package com.twindesk.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

// The vertical overflow ("more"), Material 3's, in the app's own line-icon style (Ui.kt Ico).
internal val IcoMoreVert = lineIcon("moreVert", "M10 4.5h.1 M10 10h.1 M10 15.5h.1")

// One titled group of rows: the section header in the scheme's primary, the rows on one surface.
// A card title's action (Refresh, Scan) sits at the end of the header line.
@Composable
internal fun ConnectionGroup(title: String = "", action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        if (title.isNotEmpty() || action != null) Row(
            Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.weight(1f))
            action?.invoke()
        }
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(content = content)
        }
    }
}

// One row: label, optional hint and trailing controls. The group's surface shows through, so a
// group reads as one list.
@Composable
internal fun ConnectionRow(label: String, hint: String = "", trailing: (@Composable RowScope.() -> Unit)? = null) {
    ListItem(
        headlineContent = { Text(label, style = MaterialTheme.typography.bodyLarge) },
        supportingContent = if (hint.isEmpty()) null else {
            { Text(hint, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        },
        trailingContent = trailing?.let { content -> { Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { content() } } },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

// A row whose control is a switch. The Switch is Material 3's own (no restyled thumb or track),
// and it is the node TalkBack names with the row's words, as SwitchRow's is.
@Composable
internal fun ConnectionSwitchRow(label: String, hint: String, on: Boolean, onChange: (Boolean) -> Unit) {
    ConnectionRow(label, hint, trailing = {
        Switch(checked = on, onCheckedChange = onChange, modifier = Modifier.semantics { contentDescription = label })
    })
}

// The page's row action: a tonal button, not a pill that reads as a chip.
@Composable
internal fun ConnectionAction(label: String, onClick: () -> Unit) {
    FilledTonalButton(onClick = onClick) { Text(label) }
}

// The overflow: vertical, and named for TalkBack.
@Composable
internal fun ConnectionMore(label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(IcoMoreVert, label) }
}
