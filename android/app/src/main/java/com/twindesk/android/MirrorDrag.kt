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
        // Link.sendOn measures the string it writes against what this socket already queues
        // (MirrorDrag.fitsSocket) and refuses a message that would overflow it. Refused, or not
        // connected: clear, so the computer drops any older held file.
        if (!core.send(m)) clear()
    }

    fun clear() {
        core.send(msg(Proto.T.PHONE_DRAG_FILE))
    }

    companion object {
        // The most raw bytes that fit an empty queue with QUEUE_ROOM to spare, before JSON escaping:
        // data is base64, four bytes for every three of the file, and the name and envelope ride
        // along. A larger file is refused before it is read (its size alone proves it cannot fit).
        // Whether the finished message fits the socket, escaped and behind whatever it already
        // queues, is judged in Link.sendOn (fitsSocket); hold() clears when that refuses it.
        private const val ENVELOPE_ROOM = 64 * 1024
        // Room for what other senders on this socket may add after the drag message is queued:
        // Files.kt and PhotoBackup.kt each pass their own ~1 MiB gate and may then send one chunk
        // (<= 174,768 + 87,384 bytes once org.json escapes '/'). 512 KiB covers both plus control traffic.
        const val QUEUE_ROOM = 512 * 1024
        const val MAX_DATA = (Proto.MAX_PAYLOAD - ENVELOPE_ROOM - QUEUE_ROOM) / 4 * 3 // 12,140,544

        // Whether a phone.drag.file message of `bytes` (UTF-8, as written) can join a socket that
        // already queues `queued` bytes without OkHttp closing it (queue + message > 16 MiB closes).
        fun fitsSocket(bytes: Int, queued: Long): Boolean =
            bytes.toLong() + queued + QUEUE_ROOM <= Proto.MAX_PAYLOAD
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
