// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// History's own view (History.kt): the clipboard's or the notifications', newest first, with a
// filter; tap a complete clipboard entry to copy it. And the History card on the Clipboard and
// Notifications pages: Keep history, for how long, Open, and a shortcut on the Overview.
package com.twindesk.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date

private fun ago(at: Long): String {
    val s = (System.currentTimeMillis() - at) / 1000
    return when {
        s < 60 -> tr("Just now")
        s < 3600 -> tr("{count} min ago", "count" to (s / 60))
        s < 86400 -> DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))
        else -> DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(at))
    }
}

@Composable
internal fun rememberHistoryRows(history: History, clip: Boolean, query: String): List<History.Entry> {
    val revision = if (clip) history.clipRevision else history.notifRevision
    val all = remember(history, clip, revision) { if (clip) history.clip() else history.notifs() }
    return remember(all, query) {
        val q = query.trim()
        if (q.isEmpty()) all else all.filter {
            it.text.contains(q, ignoreCase = true) || it.title.contains(q, ignoreCase = true) || it.app.contains(q, ignoreCase = true)
        }
    }
}

@Composable
fun HistoryScreen(core: Core, v: Int, what: String) {
    @Suppress("UNUSED_EXPRESSION") v
    val clip = what == "clip"
    val name = core.host?.name ?: tr("the computer")
    var q by rememberSaveable { mutableStateOf("") }
    val close = { History.view.value = null }
    val back = rememberBackPreview(close)
    val count = if (clip) core.history.clipCount() else core.history.notifCount()
    val list = rememberHistoryRows(core.history, clip, q)
    Column(Modifier.fillMaxSize().then(back).background(pal.content).safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = Space.s4, end = Space.s4, top = Space.s8), verticalAlignment = Alignment.CenterVertically) {
            Text("‹ " + tr("Back"), color = pal.accent, fontSize = TypeSize.s16, modifier = Modifier.clip(MaterialTheme.shapes.small).clickable { close() }.padding(Space.s12))
            Box(Modifier.weight(1f))
            if (count > 0) Text(tr("Clear"), color = pal.bad, fontSize = TypeSize.s16, modifier = Modifier.clip(MaterialTheme.shapes.small).clickable { core.history.clear(what) }.padding(Space.s12))
        }
        Text(if (clip) tr("Clipboard history") else tr("Notification history"), color = pal.text, style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(horizontal = Space.s16))
        Text(
            if (core.history.save) tr("Kept encrypted on this {device} for {count} days", "count" to core.history.days, "device" to "phone") else tr("Since TwinDesk opened. Keep history on its page to keep it longer"),
            color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s2, bottom = Space.s12),
        )
        Row(
            Modifier.padding(horizontal = Space.s16).fillMaxWidth().height(48.dp).clip(RoundedCornerShape(50)).background(pal.card).padding(horizontal = Space.s16),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ico.search, null, tint = pal.muted, modifier = Modifier.size(18.dp))
            Box(Modifier.padding(start = Space.s8).weight(1f)) {
                if (q.isEmpty()) Text(tr("Filter"), color = pal.faint, style = MaterialTheme.typography.bodyLarge)
                BasicTextField(q, { q = it }, singleLine = true, textStyle = TextStyle(color = pal.text, fontSize = TypeSize.s15), cursorBrush = SolidColor(pal.accent), modifier = Modifier.fillMaxWidth())
            }
        }
        if (list.isEmpty()) Text(if (count == 0) tr("Nothing yet") else tr("Nothing found"), color = pal.muted, fontSize = TypeSize.s14, modifier = Modifier.padding(Space.s24))
        LazyColumn(Modifier.fillMaxWidth().weight(1f).padding(horizontal = Space.s16, vertical = Space.s8)) {
            itemsIndexed(list, key = { i, e -> "$i:${e.at}" }) { i, e ->
                val copyable = clip && e.clipCopyable
                Column {
                    if (i > 0) Box(Modifier.padding(start = Space.s8).fillMaxWidth().height(1.dp).background(pal.line))
                    Column(
                        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                            .then(if (copyable) Modifier.clickable { core.clip.copyAgain(Clip.Item(e.dir, e.text)) } else Modifier)
                            .padding(horizontal = Space.s8, vertical = Space.s12),
                    ) {
                        if (!clip) Text(listOf(e.app, e.title).filter { it.isNotEmpty() }.joinToString(" · "), color = pal.text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (e.text.isNotEmpty()) Text(e.text.replace('\n', ' '), color = if (clip) pal.text else pal.muted, fontSize = if (clip) TypeSize.s15 else TypeSize.s14, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Text(
                            (if (clip) (if (e.dir == "in") tr("From {name}", "name" to name) else tr("To {name}", "name" to name)) + " · " else "") + ago(e.at) + (if (copyable) tr(" · tap to copy") else ""),
                            color = pal.faint, fontSize = TypeSize.s12, modifier = Modifier.padding(top = Space.s2),
                        )
                    }
                }
            }
        }
    }
}

// The History card on the Clipboard and Notifications pages.
@Composable
fun HistoryCard(core: Core, what: String) {
    val h = core.history
    val tile = if (what == "clip") "clipHistory" else "notifHistory"
    var pinned by remember { mutableStateOf(Tiles.has(core.store, tile)) }
    SettingsGroup(tr("History")) {
        SettingsRow(
            if (what == "clip") tr("Clipboard history") else tr("Notification history"),
            tr("{count} items", "count" to (if (what == "clip") h.clipCount() else h.notifCount())),
            first = true,
        ) {
            TextButton(onClick = { History.view.value = what }) { Text(tr("Open")) }
        }
        SettingsSwitchRow(tr("Keep history"), if (h.save) tr("Encrypted on this {device}, with a key only TwinDesk can use", "device" to "phone") else tr("Off: forgotten when TwinDesk quits"), h.save) { h.setSave(it) }
        if (h.save) {
            SettingsRow(tr("Keep for"), tr("Older items are deleted"))
            val opts = listOf(1 to tr("A day"), 7 to tr("A week"), 30 to tr("30 days"), 365 to tr("A year"))
            Segments(opts.map { it.first.toString() to it.second }, h.days.toString(), Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s16, bottom = Space.s12)) {
                h.setDays(it.toInt())
            }
        }
        if (h.error.isNotEmpty()) SettingsRow(h.error)
        SettingsSwitchRow(tr("Shortcut on the Overview"), tr("Opens this history"), pinned) { Tiles.set(core.store, tile, it); pinned = it; core.changed() }
    }
}
