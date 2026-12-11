// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ProviderInfo
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns as C
import java.io.File
import java.security.MessageDigest
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowContentResolver
import org.robolectric.shadows.ShadowPendingIntent

@Implements(PendingIntent::class)
class MovePendingIntentShadow : ShadowPendingIntent() {
    @Implementation
    override fun cancel() {
        if (savedIntent.action == "fixture.TRASH") throw SecurityException("MediaProvider owns this token")
        super.cancel()
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, shadows = [TestEnvironmentShadow::class, MovePendingIntentShadow::class])
class MediaMoveTest {
    private class Photos(private val context: Context, private val bytes: File) : ContentProvider() {
        val requests = mutableListOf<List<Uri>>()
        var deleteCalls = 0
        var providerToken: PendingIntent? = null
        var generation = 1L
        var visible = true

        override fun onCreate() = true
        override fun getType(uri: Uri) = "image/jpeg"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?): Int { deleteCalls++; return 0 }

        override fun query(uri: Uri, projection: Array<out String>?, where: String?, args: Array<out String>?, sort: String?): MatrixCursor {
            val cols = requireNotNull(projection)
            return MatrixCursor(cols).apply {
                if (visible && ContentUris.parseId(uri) in listOf(10L, 20L)) addRow(cols.map { col ->
                    when (col) {
                        C.VOLUME_NAME -> MediaStore.VOLUME_EXTERNAL_PRIMARY
                        C.DISPLAY_NAME -> "fixture.jpg"
                        C.SIZE -> bytes.length()
                        C.DATE_MODIFIED -> 100L
                        C.GENERATION_MODIFIED -> generation
                        C.IS_TRASHED, C.IS_PENDING -> 0
                        else -> error(col)
                    }
                })
            }
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            check(visible && mode == "r" && MediaStore.getRequireOriginal(uri))
            return ParcelFileDescriptor.open(bytes, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        @Suppress("DEPRECATION")
        override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
            check(method == "create_trash_request")
            val uris = extras?.getParcelableArrayList<Uri>("uri_list")
                ?: extras?.getParcelable<android.content.ClipData>("clip_data")?.let { cd ->
                    (0 until cd.itemCount).map { cd.getItemAt(it).uri }
                } ?: error("no photo URIs")
            requests += uris
            val systemPrompt = PendingIntent.getActivity(context, requests.size, Intent("fixture.TRASH"), PendingIntent.FLAG_IMMUTABLE)
            providerToken = systemPrompt
            shadowOf(systemPrompt).setCreatorPackage("com.android.providers.media")
            return Bundle().apply { putParcelable("result", systemPrompt) }
        }
    }

    private class Fixture : AutoCloseable {
        val app = RuntimeEnvironment.getApplication()
        val bytes = File.createTempFile("photo-move", ".jpg", app.cacheDir).apply { writeText("synthetic bytes") }
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes.readBytes()).hex()
        val provider = Photos(app, bytes)
        val core = core(app)
        val socket = RecordingSocket()
        val route = Link.TrustedRoute(socket, "fixture", "fixture-pin")
        val ids = JSONArray(listOf("i10", "i20"))
        val op = UUID.randomUUID().toString()

        private val singleton = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        private val previous = singleton.get(null)

        init {
            singleton.set(null, core)
            shadowOf(app).grantPermissions(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            provider.attachInfo(app, ProviderInfo().apply { authority = MediaStore.AUTHORITY })
            ShadowContentResolver.registerProviderInternal(MediaStore.AUTHORITY, provider)
            core.link.write("ws", socket)
            core.link.write("host", Host("fixture", "Mac", "mac", "192.0.2.1", 47800, "fixture-pin", "fixture-token", 0))
            core.link.write("state", "connected")
            send(msg(Proto.T.HUB_POLICY, "media" to true, "photoMove" to true))
        }

        fun frames(type: String) = socket.frames.map(::JSONObject).filter { it.optString("t") == type }

        fun send(m: JSONObject, source: RecordingSocket = socket) {
            core.onMessage(m, route, source)
            shadowOf(Looper.getMainLooper()).idle()
        }

        // Exercise the staged coordinator directly. Wire compatibility is tested through Core.
        fun stagedMove(m: JSONObject, source: RecordingSocket = socket) {
            core.hub.onPhotoMove(m, source, route)
        }

        fun await(check: () -> Boolean) {
            val deadline = System.nanoTime() + 5_000_000_000L
            while (System.nanoTime() < deadline) {
                shadowOf(Looper.getMainLooper()).idle()
                if (check()) return
                Thread.yield()
            }
            assertTrue("timed out waiting for synthetic transfer", check())
        }

        fun offer(id: String): JSONObject {
            val batch = UUID.randomUUID().toString()
            stagedMove(msg(Proto.T.MEDIA_MOVE, "a" to "get", "op" to op, "id" to id, "batch" to batch, "ids" to ids))
            await { frames(Proto.T.FILE_OFFER).any { it.optString("batch") == batch } }
            return frames(Proto.T.FILE_OFFER).last().also {
                assertEquals(id, it.getString("photoId"))
                assertEquals(op, it.getString("op"))
                assertEquals(hash, it.getString("sha256"))
                assertEquals(bytes.length(), it.getLong("size"))
            }
        }

        fun deliver(offer: JSONObject) {
            val id = offer.getString("id")
            send(msg(Proto.T.FILE_ACCEPT, "id" to id))
            await { frames(Proto.T.FILE_END).any { it.optString("id") == id } }
            send(msg(Proto.T.FILES_DONE, "batch" to offer.getString("batch"), "ok" to true, "files" to 1))
        }

        fun trashRequest(sha: String = hash): JSONObject {
            val items = (0 until ids.length()).map { i ->
                JSONObject().put("id", ids.getString(i)).put("size", bytes.length()).put("sha256", sha)
            }
            return msg(Proto.T.MEDIA_MOVE, "a" to "trash", "op" to op, "items" to JSONArray(items))
        }

        fun requestReview(): PendingIntent {
            deliver(offer("i10"))
            deliver(offer("i20"))
            stagedMove(trashRequest())
            await { frames(Proto.T.MEDIA_MOVE).any { it.optInt("confirm") == 2 } }
            return app.getSystemService(NotificationManager::class.java).activeNotifications
                .single { it.id == 33 }.notification.contentIntent
        }

        fun tap(entry: Intent): Activity {
            val activity = Class.forName(entry.component!!.className).asSubclass(Activity::class.java)
            return Robolectric.buildActivity(activity, entry).setup().get()
        }

        override fun close() {
            singleton.set(null, previous)
            send(msg(Proto.T.HUB_POLICY, "media" to false))
            TestEnvironmentShadow.allFilesAccess = false
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            bytes.delete()
        }
    }

    @Test fun earlierMacCannotStartMoveWhileOrdinarySaveAndTrashStillWork() = Fixture().use { f ->
        val media = f.frames(Proto.T.HUB_STATE).last().getJSONObject("media")
        assertEquals("partial", media.getString("perm"))
        val batch = UUID.randomUUID().toString()
        f.send(msg(Proto.T.MEDIA_MOVE, "a" to "get", "op" to f.op, "id" to "i10", "batch" to batch, "ids" to f.ids))
        f.send(f.trashRequest())
        f.send(msg(Proto.T.MEDIA_MOVE, "a" to "end", "op" to f.op))
        assertTrue("Move requests must be consumed without a reply", f.frames(Proto.T.MEDIA_MOVE).isEmpty())
        assertTrue("Move must not offer a file", f.frames(Proto.T.FILE_OFFER).isEmpty())
        assertFalse("the phone must omit the Move capability", media.has("move"))
        assertTrue(f.provider.requests.isEmpty())
        assertEquals(0, f.provider.deleteCalls)
        val notifications = f.app.getSystemService(NotificationManager::class.java)
        assertTrue(notifications.activeNotifications.isEmpty())

        assertTrue(media.getBoolean("saveAs"))
        assertTrue(media.getBoolean("trash"))
        f.send(msg(Proto.T.MEDIA_SAVE, "ids" to JSONArray(listOf("i10"))))
        f.await { f.frames(Proto.T.FILE_OFFER).any { it.optString("drop") == "send" } }
        val saveBatch = UUID.randomUUID().toString()
        f.send(msg(Proto.T.MEDIA_SAVE_AS, "id" to "i10", "batch" to saveBatch))
        f.await { f.frames(Proto.T.FILE_OFFER).any { it.optString("batch") == saveBatch } }
        assertEquals(listOf("send", "photo-save-as"), f.frames(Proto.T.FILE_OFFER).map { it.getString("drop") })
        f.send(msg(Proto.T.MEDIA_DELETE, "action" to "trash", "ids" to JSONArray(listOf("i10"))))
        f.await { f.frames(Proto.T.MEDIA_DELETE).any { it.optInt("confirm") == 1 } }
        assertEquals(listOf(10L), f.provider.requests.single().map(ContentUris::parseId))
        assertEquals(listOf(Notify.ID_MEDIA_TRASH), notifications.activeNotifications.map { it.id })
        assertEquals(0, f.provider.deleteCalls)
    }

    @Test fun stopAndRevocationRetireTheTapEvenWhenProviderTokensCannotBeCanceled() {
        for (stop in listOf(true, false)) Fixture().use { f ->
            val action = f.requestReview()
            // Round one exposed this provider-owned token. Android refuses to cancel it.
            val providerToken = f.provider.providerToken ?: PendingIntent.getActivity(f.app, 0,
                Intent("fixture.TRASH"), PendingIntent.FLAG_IMMUTABLE)
            shadowOf(providerToken).setCreatorPackage("com.android.providers.media")
            assertThrows(SecurityException::class.java) { providerToken.cancel() }

            val entry = shadowOf(action).savedIntent
            if (stop) f.stagedMove(msg(Proto.T.MEDIA_MOVE, "a" to "end", "op" to f.op))
            else f.send(msg(Proto.T.HUB_POLICY, "media" to false))
            assertFalse(f.app.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == 33 })
            assertTrue(shadowOf(action).isCanceled)
            assertThrows(PendingIntent.CanceledException::class.java) { action.send() }
            // Simulate a launch Android already dispatched before cancellation reached it.
            assertTrue(f.tap(entry).isFinishing)
            assertTrue(f.provider.requests.isEmpty())
            assertEquals(0, f.provider.deleteCalls)
        }
    }

    @Test fun tapRechecksSameSizeEditsAndKeepsOriginalsWithoutVersionBoundConsent() {
        for (edited in listOf(false, true)) Fixture().use { f ->
            TestEnvironmentShadow.allFilesAccess = true
            val action = f.requestReview()
            if (edited) f.bytes.writeText("different bytes") // Same size and MediaStore generation.
            assertTrue("provider consent must not be created at notification time", f.provider.requests.isEmpty())
            assertEquals(f.app.packageName, action.creatorPackage)
            assertTrue(shadowOf(action).isImmutable)
            action.send()
            assertThrows(PendingIntent.CanceledException::class.java) { action.send() }
            val activity = f.tap(shadowOf(f.app).nextStartedActivity)
            val why = if (edited) "changed" else "system"
            f.await { f.frames(Proto.T.MEDIA_MOVE).any { it.optString("why") == why } }
            assertTrue(activity.isFinishing)
            assertFalse(f.app.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == 33 })
            assertTrue(f.provider.requests.isEmpty())
            assertEquals(0, f.provider.deleteCalls)
        }
    }

    @Test fun missingDeliveryWrongDigestAndChangedOriginalAllBlockTheEntireRequest() {
        for (failure in listOf("undelivered", "digest", "changed", "source", "revoke")) Fixture().use { f ->
            f.deliver(f.offer("i10"))
            val last = f.offer("i20")
            if (failure != "undelivered") f.deliver(last)
            if (failure == "changed") f.provider.generation++
            if (failure == "revoke") f.send(msg(Proto.T.HUB_POLICY, "media" to false))
            f.stagedMove(f.trashRequest(if (failure == "digest") "0".repeat(64) else f.hash),
                if (failure == "source") RecordingSocket() else f.socket)
            if (failure !in listOf("source", "revoke")) {
                f.await { f.frames(Proto.T.MEDIA_MOVE).any { it.opt("a") == "trash" && it.opt("ok") == false } }
            }
            assertFalse(failure, f.frames(Proto.T.MEDIA_MOVE).any { it.optInt("confirm") > 0 })
            assertTrue(failure, f.provider.requests.isEmpty())
            assertEquals(0, f.provider.deleteCalls)
        }
    }
}
