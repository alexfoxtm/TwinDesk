// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers, shared/ui-timeline.js): what was copied both ways, the computer's
// notifications shown here, and files sent and received, newest first, with a filter. Built only from
// what TwinDesk already keeps (History.kt, Files.recent): nothing more is recorded for it, and with the
// module off (General › Modules) the page isn't there. A copied item is copied again with a tap.
package com.twindesk.android

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import java.text.DateFormat
import java.util.Date

internal data class ActivityEntry(val at: Long, val kind: String, val title: String, val text: String, val dir: String = "", val truncated: Boolean = false) {
    val copyable: Boolean get() = kind == "clip" && !truncated
    val preview: String get() {
        var end = minOf(140, text.length)
        if (end in 1 until text.length && text[end - 1].isHighSurrogate() && text[end].isLowSurrogate()) end--
        val line = text.substring(0, end).replace('\n', ' ')
        return if (end < text.length) "$line…" else line
    }
}

@Composable
internal fun ActivityPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val peerMode = core.host == null && core.peer.connected
    var kind by rememberSaveable { mutableStateOf("all") }
    // Its own switch: off, nothing is read or listed (History isn't opened for it).
    var on by rememberSaveable { mutableStateOf(core.store.flag("activity.on", true)) }
    PageHead(tr("Activity"), tr("Clipboard, notifications and files, newest first."), master = on) { on = it; core.store.setFlag("activity.on", it); core.changed() }
    if (!on) {
        SettingsGroup {
            SettingsRow(tr("Activity is off: nothing is read or listed. Turn it on with the switch at the top."), first = true)
        }
        return
    }
    val all = if (peerMode) core.peer.activity() else {
        val history = core.history
        val recent = core.files.recentActivity()
        remember(history, history.clipRevision, history.notifRevision, recent, I18n.lang) {
            val clips = history.clip().map {
                val title = when {
                    it.dir != "in" -> tr("Copied here")
                    it.sourceName.isNotEmpty() -> tr("Copied on {name}", "name" to it.sourceName)
                    else -> tr("Clipboard")
                }
                ActivityEntry(it.at, "clip", title, it.text, it.dir, truncated = !it.clipCopyable)
            }
            val notifs = history.notifs().map { ActivityEntry(it.at, "notif", listOf(it.app, it.title).filter { s -> s.isNotEmpty() }.joinToString(": "), it.text) }
            val files = recent.map { ActivityEntry(it.at, "file", it.text, "") }
            (clips + notifs + files).sortedByDescending { it.at }
        }
    }
    val opts = listOf("all" to tr("All"), "clip" to tr("Clipboard"), "notif" to tr("Notifications"), "file" to tr("Files"))
    Segments(opts, kind, Modifier.fillMaxWidth().padding(bottom = Space.s12)) { kind = it }
    val list = remember(all, kind) {
        all.asSequence().filter { kind == "all" || it.kind == kind }.take(200).toList()
    }
    SettingsGroup {
        if (list.isEmpty()) SettingsRow(tr("Nothing yet"), if (peerMode) "" else tr("Turn on Keep history on the Clipboard or Notifications page to keep it after TwinDesk closes"), first = true)
        val fmt = DateFormat.getTimeInstance(DateFormat.SHORT)
        list.forEachIndexed { i, e ->
            // A row's second line is short by design: the preview keeps two lines, then the time.
            SettingsRow(
                e.title,
                listOf(e.preview, fmt.format(Date(e.at)) + if (e.copyable) tr(" · tap to copy") else "").filter { it.isNotEmpty() }.joinToString("\n"),
                first = i == 0,
                onClick = if (e.copyable) ({ core.clip.copyAgain(Clip.Item(e.dir, e.text)) }) else null,
            )
        }
    }
}
