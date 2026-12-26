// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.Manifest
import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.MatrixCursor
import android.net.Uri
import android.provider.ContactsContract
import java.util.concurrent.ExecutorService
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class CallsContactsTest {
    @Test fun interleavedPeopleKeepTheirOwnFirstNumberAndLabelOnlyWhileGranted() {
        val core = core()
        val app = shadowOf(RuntimeEnvironment.getApplication())
        var queries = 0
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun getType(uri: Uri): String? = null
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
            override fun query(uri: Uri, cols: Array<out String>?, selection: String?, args: Array<out String>?, order: String?) =
                MatrixCursor(requireNotNull(cols)).apply {
                    queries++
                    addRow(arrayOf<Any>(1, "A", "+1 23", 0, "first", 1))
                    addRow(arrayOf<Any>(2, "A", "+123", 0, "other", 0))
                    addRow(arrayOf<Any>(1, "A", "+1-23", 0, "duplicate", 1))
                    addRow(arrayOf<Any>(1, "A", "123", 0, "local", 1))
                    addRow(arrayOf<Any>(1, "A", "1 23", 0, "again", 1))
                }
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { authority = ContactsContract.AUTHORITY })
        ShadowContentResolver.registerProviderInternal(ContactsContract.AUTHORITY, provider)
        try {
            val calls = Calls(core.hub, core)
            app.grantPermissions(Manifest.permission.READ_CONTACTS)
            val people = calls.contacts("")
            assertEquals(2, people.length())
            val numbers = people.getJSONObject(0).getJSONArray("numbers")
            assertEquals(2, numbers.length())
            assertEquals("+1 23", numbers.getJSONObject(0).getString("n"))
            assertEquals("first", numbers.getJSONObject(0).getString("label"))
            assertEquals("123", numbers.getJSONObject(1).getString("n"))
            assertEquals("other", people.getJSONObject(1).getJSONArray("numbers").getJSONObject(0).getString("label"))
            app.denyPermissions(Manifest.permission.READ_CONTACTS)
            assertEquals(0, calls.contacts("").length())
            assertEquals(1, queries)
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }
}
