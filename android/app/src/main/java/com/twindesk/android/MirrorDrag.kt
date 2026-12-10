// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The one file a gesture in this phone's mirrored screen holds, for the computer (phone.drag.file):
// {name, data} with data the file's bytes, base64. The computer writes them under its own temp
// directory and starts a native drag; a path is never sent, so the phone cannot name a file already
// on the computer. No name, or no data: nothing held (the message clears what the computer kept).
//
//   on drag start: core.mirrorDrag.hold(uri)   // the one file the gesture holds
//   on drag end:   core.mirrorDrag.clear()
//
// Only the URI the gesture holds is opened: never a sibling, a folder, or a path built from its name.
package com.twindesk.android

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import java.io.ByteArrayOutputStream

class MirrorDrag(private val core: Core) {
    // The file this gesture holds: read that URI alone, then send its name and bytes. An unreadable
    // URI, a folder, a name that is not a plain file name, or a file whose base64 would not fit in
    // one message sends nothing held.
    fun hold(uri: Uri?) {
        val held = heldFile(uri, core.ctx.contentResolver)
        if (held == null) {
            clear()
            return
        }
        val m = msg(
            Proto.T.PHONE_DRAG_FILE,
            "name" to held.first,
            "data" to Base64.encodeToString(held.second, Base64.NO_WRAP),
        )
        // The socket counts the string actually written, after JSON escaping: org.json writes every
        // '/' in base64 as '\/', so an all-0xFF file doubles. A message at or over the limit closes
        // the phone's socket (OkHttp's queue overflows), so send the empty clear message instead and
        // hold nothing back.
        if (m.toString().toByteArray(Charsets.UTF_8).size >= Proto.MAX_PAYLOAD) {
            clear()
            return
        }
        core.send(m)
    }

    fun clear() {
        core.send(msg(Proto.T.PHONE_DRAG_FILE))
    }

    companion object {
        // The most raw bytes that can fit in one message even before JSON escaping: data is base64,
        // four bytes for every three of the file, and the name and envelope ride along. A larger file
        // is refused before it is read (its size alone proves it cannot fit). A file at or below this
        // may still not fit once org.json escapes '/' as '\/', so hold() measures the finished message
        // and clears instead of sending it.
        private const val ENVELOPE_ROOM = 64 * 1024
        const val MAX_DATA = (Proto.MAX_PAYLOAD - ENVELOPE_ROOM) / 4 * 3 // one held file
    }
}

// The name and bytes of the one file at uri, or null. Only uri is read.
internal fun heldFile(uri: Uri?, cr: ContentResolver): Pair<String, ByteArray>? {
    if (uri == null) return null
    var name = ""
    var size = -1L
    runCatching {
        cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                name = c.getString(0)?.trim().orEmpty()
                size = if (c.isNull(1)) -1L else c.getLong(1)
            }
        }
    }
    if (name.isEmpty()) name = uri.lastPathSegment?.substringAfterLast('/')?.trim().orEmpty()
    // A plain file name: the computer makes it a file in its temp directory, so no separators or
    // control characters, and never a folder marker.
    if (name.isEmpty() || name == "." || name == ".." || name.length > 255 ||
        name.any { it == '/' || it == '\\' || it < ' ' }) return null
    if (size > MirrorDrag.MAX_DATA) return null
    val bytes = runCatching {
        cr.openInputStream(uri)?.use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (out.size() <= MirrorDrag.MAX_DATA) {
                val n = input.read(buffer, 0, minOf(buffer.size, MirrorDrag.MAX_DATA + 1 - out.size()))
                if (n < 0) break
                if (n == 0) continue
                out.write(buffer, 0, n)
            }
            out.toByteArray()
        }
    }.getOrNull() ?: return null
    // An empty file has no data to carry: the computer would start no drag for it.
    if (bytes.isEmpty() || bytes.size > MirrorDrag.MAX_DATA) return null
    return name to bytes
}
