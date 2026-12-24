// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One conversation's older messages (Messages.thread): Android keeps an MMS's time in whole seconds
// and an SMS's in milliseconds, so a page that ends on an SMS can have an MMS earlier in that second.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import java.util.concurrent.ExecutorService
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class MessagesThreadPageTest {
    // The phone's message store as real tables, so the app's own selections decide what comes back.
    private class Store(private val db: SQLiteDatabase, private val table: String) : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor =
            if (uri.pathSegments.isNotEmpty()) MatrixCursor(projection?.map { it }?.toTypedArray() ?: emptyArray()) // an MMS's parts and addresses
            else db.query(table, projection, selection, args, null, null, sort)
        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    @Test fun anMmsInTheBoundarysOwnSecondIsOnTheNextPage() = withMessages { messages, db ->
        db.execSQL("INSERT INTO sms VALUES (1, '+15550001', 'newer', 1700000005500, 1, 7)")
        db.execSQL("INSERT INTO mms VALUES (2, 1700000005, 1, 7)")
        db.execSQL("INSERT INTO sms VALUES (3, '+15550001', 'older', 1700000004000, 1, 7)")

        val first = messages.thread(JSONObject().put("id", "7").put("n", 1))
        assertEquals(listOf("s1"), ids(first))
        val second = messages.thread(JSONObject().put("id", "7").put("n", 10).put("before", 1_700_000_005_500L))
        assertEquals("the MMS was skipped", listOf("m2", "s3"), ids(second))
        assertFalse(second.getBoolean("more"))
    }

    // A page that ends on the MMS itself does not repeat it, and rows at the boundary do not use up
    // the page.
    @Test fun aPageEndingOnAnMmsDoesNotRepeatIt() = withMessages { messages, db ->
        db.execSQL("INSERT INTO mms VALUES (2, 1700000005, 1, 7)")
        db.execSQL("INSERT INTO mms VALUES (4, 1700000003, 1, 7)")
        db.execSQL("INSERT INTO mms VALUES (5, 1700000002, 1, 7)")

        val page = messages.thread(JSONObject().put("id", "7").put("n", 1).put("before", 1_700_000_005_000L))
        assertEquals(listOf("m4"), ids(page))
        assertEquals(true, page.getBoolean("more"))
    }

    private fun ids(page: JSONObject) = page.getJSONArray("items").let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("id") } }

    private fun withMessages(block: (Messages, SQLiteDatabase) -> Unit) {
        val core = core()
        val db = SQLiteDatabase.create(null)
        try {
            db.execSQL("CREATE TABLE sms (_id INTEGER, address TEXT, body TEXT, date INTEGER, type INTEGER, thread_id INTEGER)")
            db.execSQL("CREATE TABLE mms (_id INTEGER, date INTEGER, msg_box INTEGER, thread_id INTEGER)")
            for (table in listOf("sms", "mms")) {
                val provider = Store(db, table)
                provider.attachInfo(core.ctx, ProviderInfo().apply { authority = table })
                ShadowContentResolver.registerProviderInternal(table, provider)
            }
            block(Messages(core.hub, core), db)
        } finally {
            db.close()
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
