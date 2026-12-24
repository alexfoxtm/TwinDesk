// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An incoming file whose Downloads row was inserted but whose stream cannot be opened is
// cancelled without leaving a hidden pending row behind. The row's name has only whole characters.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerIncomingFileTest {
    // MediaStore's Downloads collection, kept small: an insert adds a pending row, delete removes it.
    private class Downloads : ContentProvider() {
        val rows = LinkedHashMap<Uri, ContentValues>()
        val names = ArrayList<String>() // of every row asked for, also those deleted since
        val folders = ArrayList<String>() // the same rows' folders
        private var next = 1L
        override fun onCreate() = true
        override fun insert(uri: Uri, values: ContentValues?): Uri {
            val row = ContentUris.withAppendedId(uri, next++)
            rows[row] = ContentValues(values ?: ContentValues())
            names.add(values?.getAsString(MediaStore.Downloads.DISPLAY_NAME).orEmpty())
            folders.add(values?.getAsString(MediaStore.Downloads.RELATIVE_PATH).orEmpty())
            return row
        }
        // A full disk or a revoked write grant: the row exists but no stream does.
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? = null
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = if (rows.remove(uri) != null) 1 else 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int {
            val row = rows[uri] ?: return 0
            if (values != null) row.putAll(values)
            return 1
        }
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
        override fun getType(uri: Uri): String? = null
    }

    @Test fun aFailedOpenLeavesNoPendingRow() =
        assertEquals("the pending Downloads row was left behind", 0, offered("note.txt").rows.size)

    @Test fun aLongNameIsNotCutInsideAnEmoji() {
        val name = offered("a".repeat(199) + "\uD83D\uDE00" + "b".repeat(60) + ".pdf").names.single()
        assertEquals("half an emoji was left in the name", name, String(name.toByteArray()))
        assertTrue("the extension was cut off: $name", name.endsWith(".pdf"))
        assertTrue("Android stores at most 255 bytes", name.toByteArray().size <= 255)
    }

    // Half an emoji left by the sender's own cut is dropped before the name is checked.
    @Test fun halfAnEmojiFromTheSenderIsDropped() {
        assertEquals("ab.txt", offered("a\uD83Db.txt").names.single())
        assertEquals("file", offered("..\uD83D").names.single())
    }

    // "..", spaces and a letter pass the check for ".." and are then cut and trimmed to it.
    @Test fun aCutNameIsNeverAParentFolder() {
        val gap = " ".repeat(220)
        for (dots in listOf("..", ".")) {
            assertEquals("Download/TwinDesk/file/", offered("$dots${gap}x/note.txt").folders.single())
            assertEquals("file", offered("$dots${gap}x").names.single())
        }
        assertEquals("Download/TwinDesk/Trip/", offered("Trip/note.txt").folders.single())
    }

    @Test fun aNameThatFitsIsUnchanged() {
        for (name in listOf("note.txt", "Отчёт за май.pdf", "\uD83D\uDE00 party.jpg", "a".repeat(196) + ".txt"))
            assertEquals(name, offered(name).names.single())
    }

    private fun offered(name: String): Downloads {
        val app = RuntimeEnvironment.getApplication()
        val downloads = Downloads()
        downloads.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, downloads)
        val core = core(app)
        try {
            val offer = JSONObject()
                .put("t", "f.offer")
                .put("id", "incoming-1")
                .put("name", name)
                .put("rel", name)
                .put("size", 12)
                .put("batch", "batch-1")
                .put("count", 1)
                .put("bytes", 12)
            val inOffer = Peer::class.java.getDeclaredMethod("inOffer", JSONObject::class.java).apply { isAccessible = true }

            inOffer.invoke(core.peer, offer)
            return downloads
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
