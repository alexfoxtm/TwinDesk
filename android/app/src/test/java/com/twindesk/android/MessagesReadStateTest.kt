// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages.kt: archive, mark read, mark unread and mark all read write the SMS and MMS providers only
// while this app already holds Android's default-texting-app role. Without it, nothing is written
// and the computer is told why (synthetic fixtures only).
package com.twindesk.android

import android.Manifest
import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.MatrixCursor
import android.net.Uri
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MessagesReadStateTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val updates = mutableListOf<Uri>()

    private fun provider(authority: String) {
        val fixture = object : ContentProvider() {
            override fun onCreate() = true
            override fun getType(uri: Uri): String? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?): Int {
                updates += uri
                return 1
            }
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun query(uri: Uri, cols: Array<out String>?, selection: String?, args: Array<out String>?, order: String?) =
                MatrixCursor(cols ?: arrayOf())
        }
        fixture.attachInfo(app, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, fixture)
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        core.link.write("ws", socket)
        core.link.write("host", Host("fixture", "Fixture", "mac", "192.0.2.1", 47800, "fixture-pin", "fixture-token", 0))
        core.link.write("state", "connected")
    }

    private fun replies(socket: RecordingSocket) = socket.frames.map { JSONObject(it) }
        .filter { it.optString("t") == Proto.T.SMS_READ_STATE_DONE }

    private class Fixture(val core: Core, val socket: RecordingSocket, val route: Link.TrustedRoute, val service: Messages)

    private fun fixture(roleHeld: Boolean): Fixture {
        shadowOf(app).grantPermissions(Manifest.permission.READ_SMS)
        updates.clear()
        provider("sms")
        provider("mms")
        provider("mms-sms")
        val core = core()
        val socket = RecordingSocket()
        connect(core, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val service = Messages(core.hub, core, route) { roleHeld }
        core.hub.write("messagesOn", true)
        core.hub.write("messages", service)
        return Fixture(core, socket, route, service)
    }

    private fun act(f: Fixture, op: String) = f.service.readState(
        msg(Proto.T.SMS_READ_STATE, "ref" to op, "op" to op, "thread" to "7", "id" to "s12"), f.route
    )

    // The decision itself: each of the four actions has a provider write with the role, and none
    // without it. The role is never assumed from the READ_SMS permission.
    @Test fun readStateWritesNeedTheDefaultTextingAppRole() {
        for (op in Messages.ReadStateOp.entries) {
            assertTrue("$op with the role", Messages.readStateWrites(true, op, 7, "s12").isNotEmpty())
            assertTrue("$op without the role", Messages.readStateWrites(false, op, 7, "s12").isEmpty())
            assertTrue("$op with no action", Messages.readStateWrites(true, null, 7, "s12").isEmpty())
        }

        val archive = Messages.readStateWrites(true, Messages.ReadStateOp.ARCHIVE, 7, "s12").single()
        assertEquals("content://mms-sms/conversations/7", archive.uri)
        assertEquals(1, archive.values.getAsInteger("archived")!!)
        val read = Messages.readStateWrites(true, Messages.ReadStateOp.READ, 7, "s12").single()
        assertEquals("content://sms", read.uri)
        assertEquals(1, read.values.getAsInteger("read")!!)
        assertEquals("_id = ?", read.selection)
        assertEquals(listOf("12"), read.args?.toList())
        val unread = Messages.readStateWrites(true, Messages.ReadStateOp.UNREAD, 7, "m12").single()
        assertEquals("content://mms", unread.uri)
        assertEquals(0, unread.values.getAsInteger("read")!!)
        // Mark all read covers plain texts and picture messages, not only content://sms.
        val all = Messages.readStateWrites(true, Messages.ReadStateOp.ALL_READ, 7, "s12")
        assertEquals(listOf("content://sms", "content://mms"), all.map { it.uri })
        assertTrue(all.all { it.values.getAsInteger("read") == 1 && it.selection == "read = 0" })
        assertTrue("a malformed id is never a wider update", Messages.readStateWrites(true, Messages.ReadStateOp.READ, 7, "x12").isEmpty())
        assertTrue(Messages.readStateWrites(true, Messages.ReadStateOp.ARCHIVE, 0, "s12").isEmpty())
    }

    // Missing role: no provider update at all, and every reply says why.
    @Test fun readStateWithoutTheRoleWritesNothing() {
        val f = fixture(false)
        try {
            for (op in listOf("archive", "read", "unread", "allRead")) act(f, op)
            assertTrue("no role, no write", updates.isEmpty())
            val out = replies(f.socket)
            assertEquals(4, out.size)
            assertTrue("no role is refused", out.all { !it.optBoolean("ok") })
            assertEquals(Messages.ROLE_REQUIRED, out.first().optString("error"))
        } finally {
            f.core.bg.shutdownNow()
            f.core.timers.shutdownNow()
        }
    }

    // Allowed role: the four actions each write once and each reply says ok.
    @Test fun readStateWithTheRoleWritesTheFourActions() {
        val f = fixture(true)
        try {
            for (op in listOf("archive", "read", "unread", "allRead")) act(f, op)
            // Mark all read writes both stores: plain texts and picture messages.
            assertEquals("archive, two message writes, and mark all read's two", 5, updates.size)
            assertEquals(listOf(
                "content://mms-sms/conversations/7", "content://sms", "content://sms", "content://sms", "content://mms"
            ), updates.map { it.toString() })
            val done = replies(f.socket)
            assertEquals(4, done.size)
            assertTrue("with the role each action is done", done.all { it.optBoolean("ok") })
            assertFalse(done.any { it.optString("error").isNotEmpty() })
        } finally {
            f.core.bg.shutdownNow()
            f.core.timers.shutdownNow()
        }
    }

    // One shared fixture (android/app/src/test/resources/messages-readstate.json) holds the real
    // messages, and shared/test/phonehub-readstate.js reads the same file: a field renamed on
    // either side of the wire fails here or there.
    @Test fun theSharedFixtureAgreesWithTheWire() {
        val f = fixture(true)
        try {
            val text = requireNotNull(javaClass.classLoader?.getResourceAsStream("messages-readstate.json")).bufferedReader().readText()
            val shared = JSONObject(text)
            val requests = shared.getJSONArray("requests")
            val receipts = shared.getJSONArray("replies")
            for (i in 0 until requests.length()) {
                val request = requests.getJSONObject(i)
                f.service.readState(request, f.route)
                val done = replies(f.socket).last()
                val receipt = receipts.getJSONObject(i)
                for (key in receipt.keys()) {
                    assertEquals("$key of ${request.optString("op")}", receipt.opt(key), done.opt(key))
                }
                assertEquals("the receipt names its request", request.optString("ref"), done.optString("ref"))
            }
            assertEquals("archive and read each wrote once", 2, updates.size)
        } finally {
            f.core.bg.shutdownNow()
            f.core.timers.shutdownNow()
        }
    }
}
