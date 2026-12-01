// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers, shared/ui-timeline.js): what was copied both ways, the computer's
// notifications shown here, and files sent and received, newest first, with a filter. Built only from
// what TwinDesk already keeps (History.kt, Files.recent): nothing more is recorded for it, and with the
// module off (General › Modules) the page isn't there. A copied item is copied again with a tap.
package com.twindesk.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

internal data class ActivityEntry(val at: Long, val kind: String, val title: String, val text: String, val dir: String = "", val truncated: Boolean = false) {
    val copyable: Boolean get() = kind == "clip" && !truncated
    val preview: String get() = text.take(20_000)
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
        MacCard { MacRow(tr("Activity is off: nothing is read or listed. Turn it on with the switch at the top."), "", first = true) }
        return
    }
    val all = if (peerMode) core.peer.activity() else {
        val clips = core.history.clip().map {
            val title = when {
                it.dir != "in" -> tr("Copied here")
                it.sourceName.isNotEmpty() -> tr("Copied on {name}", "name" to it.sourceName)
                else -> tr("Clipboard")
            }
            ActivityEntry(it.at, "clip", title, it.text, it.dir, truncated = !it.clipCopyable)
        }
        val notifs = core.history.notifs().map { ActivityEntry(it.at, "notif", listOf(it.app, it.title).filter { s -> s.isNotEmpty() }.joinToString(": "), it.text) }
        val files = core.files.recentActivity().map { ActivityEntry(it.at, "file", it.text, "") }
        (clips + notifs + files).sortedByDescending { it.at }
    }
    val opts = listOf("all" to tr("All"), "clip" to tr("Clipboard"), "notif" to tr("Notifications"), "file" to tr("Files"))
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        opts.forEachIndexed { i, (k, label) ->
            SegmentedButton(selected = kind == k, onClick = { kind = k }, shape = SegmentedButtonDefaults.itemShape(i, opts.size)) { Text(label, fontSize = 12.sp, maxLines = 1) }
        }
    }
    val list = (if (kind == "all") all else all.filter { it.kind == kind }).take(200)
    MacCard {
        if (list.isEmpty()) MacRow(tr("Nothing yet"), if (peerMode) "" else tr("Turn on Keep history on the Clipboard or Notifications page to keep it after TwinDesk closes"), first = true)
        val fmt = DateFormat.getTimeInstance(DateFormat.SHORT)
        list.forEachIndexed { i, e ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(pal.line))
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                    .then(if (e.copyable) Modifier.clickable { core.clip.copyAgain(Clip.Item(e.dir, e.text)) } else Modifier)
                    .padding(horizontal = 4.dp, vertical = 10.dp),
            ) {
                Text(e.title, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (e.text.isNotEmpty()) Text(e.preview.replace('\n', ' '), color = pal.muted, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(fmt.format(Date(e.at)) + if (e.copyable) tr(" · tap to copy") else "", color = pal.faint, fontSize = 12.sp, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
}
