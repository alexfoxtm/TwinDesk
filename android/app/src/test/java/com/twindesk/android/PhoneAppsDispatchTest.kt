// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.app.Notification
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.os.Looper
import android.os.SystemClock
import android.os.UserHandle
import android.os.UserManager
import android.service.notification.StatusBarNotification
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowApplicationPackageManager
import org.robolectric.shadows.ShadowLog
import java.io.OutputStream
import java.io.PrintStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PhoneAppsDispatchTest {
    @Implements(className = "com.twindesk.android.PhoneAppsKt", isInAndroidSdk = false)
    class FixtureProfileGate {
        companion object {
            @JvmStatic @Implementation fun profileNotificationAvailable() = true
        }
    }

    @Implements(className = "com.twindesk.android.ProfileAppsKt", isInAndroidSdk = false)
    internal class FixtureProfileEntries {
        companion object {
            @JvmStatic var paused = false
            @JvmStatic @Implementation fun profileEntries(source: ProfileSource<*>, sdk: Int, switchOn: Boolean,
                ownPackage: String, allowed: Map<String, String>): List<ProfileRow> {
                val ready = allowed["12"] == "managed" && !paused
                return listOf(ProfileRow("12", "managed", if (ready) "ready" else "locked",
                    if (ready) (1..3).map { ProfileAppRow("fixture.app$it", "Fixture", "fixture.app$it/.Main") } else emptyList()))
            }
        }
    }

    @Implements(className = "android.app.ApplicationPackageManager", isInAndroidSdk = false)
    class InventoryPackageManager : ShadowApplicationPackageManager() {
        var catalog: (() -> List<ResolveInfo>)? = null

        @Implementation
        override fun queryIntentActivities(intent: Intent, flags: Int): List<ResolveInfo> =
            if (intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER)) {
                catalog?.invoke() ?: super.queryIntentActivities(intent, flags)
            } else super.queryIntentActivities(intent, flags)
    }

    private class Socket : WebSocket {
        val replies = LinkedBlockingQueue<JSONObject>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String) = replies.offer(JSONObject(text))
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    // A rotation also nudges the link, which may queue an idle message before phone.info.
    private fun Socket.await(type: String): JSONObject {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (System.nanoTime() < deadline) {
            val m = replies.poll(100, TimeUnit.MILLISECONDS) ?: continue
            if (m.optString("t") == type) return m
        }
        throw AssertionError("no $type reply")
    }

    @Test fun profileConsentOffThenOnRetiresAnInFlightPublication() = withCore { core ->
        val store = core.store
        val otherStore = Store(core.ctx)
        val socket = Socket()
        connect(core.link, socket)
        store.putHost(host)
        val route = requireNotNull(core.link.currentTrustedRoute())
        fun revision() = store.profileConsent(host)
        assertNull(revision())
        store.setProfileAppsConsent(true, host)
        val original = requireNotNull(revision())
        assertTrue(Regex("[a-f0-9]{32}").matches(original))
        store.setProfileAppsConsent(true, host)
        assertEquals(original, revision())
        val rows = profileAppsPayload(emptyList())
        fun publish(revision: String, id: String) = store.publishProfileApps(host, revision) {
            core.link.sendFor(route, phoneAppsResponse("version", null, id, rows = { emptyList() },
                profiles = ProfileAppsInventory(revision, rows)))
        }
        otherStore.setProfileAppsConsent(false, host, requireNotNull(store.profileConsentId(host)))
        assertNull(revision())
        assertFalse(publish(original, "retired"))
        otherStore.setProfileAppsConsent(true, host)
        val fresh = requireNotNull(revision())
        assertNotEquals(original, fresh)
        assertFalse(publish(original, "retired"))
        assertTrue(socket.replies.isEmpty())
        assertTrue(publish(fresh, "current"))
        val reply = socket.replies.remove()
        assertEquals("current", reply.getString("requestId"))
        assertEquals(fresh, reply.getString("profileRevision"))
        assertEquals(0, reply.getJSONArray("profiles").length())
        val notif = msg(Proto.T.NOTIF, "user" to "other")
        val profileGrant = core.apps.captureNotificationProfile()
        assertTrue(core.apps.sendNotification(route.marker, notif, android.os.Process.myUserHandle(), "fixture.app", profileGrant) { true })
        val forwarded = socket.replies.remove()
        assertEquals("other", forwarded.getString("user"))
        assertFalse(forwarded.has("profile"))
        assertFalse(forwarded.has("profileRevision"))
        val replacement = Socket()
        setSocket(core.link, replacement)
        assertFalse(publish(fresh, "old-route"))
        assertTrue(replacement.replies.isEmpty())
    }

    @Test
    @Config(sdk = [35], shadows = [FixtureProfileGate::class, FixtureProfileEntries::class])
    fun notificationCannotAcquireAProfileGrantDuringItsRead() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        core.notifs.onMessage(Proto.T.NOTIF_POLICY, msg(Proto.T.NOTIF_POLICY, "accept" to true))
        core.store.setFlag("notifs.send", true)
        SystemClock.setCurrentTimeMillis(3_000) // past the initial notification dedupe window
        val uid = 1_010_001
        val poster = UserHandle.getUserHandleForUid(uid)
        shadowOf(requireNotNull(core.ctx.getSystemService(UserManager::class.java))).setSerialNumberForUser(poster, 12)
        val grant = Class.forName(Apps::class.java.name + "\$ProfileGrant").declaredConstructors.single()
            .apply { isAccessible = true }
        fun publishGrant(): String {
            core.store.putHost(host)
            core.store.setProfileAppsConsent(true, host)
            val revision = requireNotNull(core.store.profileConsent(host))
            core.apps.write("profileGrant", grant.newInstance(core.link.currentTrustedRoute(), revision,
                mapOf("12" to "managed")))
            return revision
        }
        fun post(id: Int, onRead: () -> Unit = {}): JSONObject {
            val title = "Fixture $id"
            val pkg = "fixture.app$id"
            var titleRead = false
            val notification = Notification().apply {
                extras.putCharSequence(Notification.EXTRA_TITLE, object : CharSequence by title {
                    override fun toString(): String {
                        titleRead = true
                        onRead()
                        return title
                    }
                })
            }
            @Suppress("DEPRECATION")
            val sbn = StatusBarNotification(pkg, pkg, id, null, uid, 0, 0, notification, poster, id.toLong())
            core.notifs.posted(sbn)
            assertTrue("Read the title of fixture $id", titleRead)
            return checkNotNull(socket.replies.singleOrNull { it.optString("t") == Proto.T.NOTIF }) {
                "Expected one notification for fixture $id, got ${socket.replies.map { it.optString("t") }}"
            }.also { socket.replies.clear() }
        }

        val original = publishGrant()
        val stable = post(1)
        assertEquals("12", stable.getString("profile"))
        assertEquals(original, stable.getString("profileRevision"))
        val changed = post(2) {
            core.store.setProfileAppsConsent(false, host, requireNotNull(core.store.profileConsentId(host)))
            assertNotEquals(original, publishGrant())
        }
        core.apps.write("profileGrant", null)
        val first = post(3) { publishGrant() }
        assertEquals(listOf("other", "other"), listOf(changed, first).map { it.getString("user") })
        assertEquals("Profile metadata after replacement and first publication", listOf(false to false, false to false),
            listOf(changed, first).map { it.has("profile") to it.has("profileRevision") })
    }

    @Test fun postedInventoryStaysOnTheAuthenticatedSocketAndEchoesItsRequestId() = withCore { core ->
        val link = core.link
        val old = Socket()
        val current = Socket()
        connect(link, old)
        val staleId = "11111111-1111-4111-8111-111111111111"
        val liveId = "22222222-2222-4222-8222-222222222222"
        core.onMessage(request(staleId), link.currentTrustedRoute(), old)
        setSocket(link, current)
        core.onMessage(request(liveId), link.currentTrustedRoute(), current)
        shadowOf(Looper.getMainLooper()).idle()

        val reply = requireNotNull(current.replies.poll(5, TimeUnit.SECONDS))
        assertEquals(Proto.T.PHONE_APPS, reply.getString("t"))
        assertEquals(liveId, reply.getString("requestId"))
        assertNotNull(reply.optJSONArray("apps"))
        assertTrue(old.replies.isEmpty())
        assertTrue(current.replies.isEmpty())
        fun logs() = ShadowLog.getLogsForTag("PhoneApps").map { it.msg }
        assertTrue(logs().any { "reason=stale-route requestId=$staleId" in it })
        val bytes = reply.toString().toByteArray(Charsets.UTF_8).size
        val queued = "requestId=$liveId bytes=$bytes queued=true"
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
        while (System.nanoTime() < deadline && logs().none { queued in it }) Thread.sleep(5)
        assertTrue(logs().any { queued in it })
    }

    @Test
    @Config(shadows = [InventoryPackageManager::class])
    fun labelAbortStaysAbortedEvenWhenTheSameBluetoothSocketReturns() = withCore { core ->
        val link = core.link
        core.store.putHost(host)
        val promote = Link::class.java.getDeclaredMethod("promote", WebSocket::class.java, JSONObject::class.java)
            .apply { isAccessible = true }
        val fallBack = Link::class.java.getDeclaredMethod("fallBack").apply { isAccessible = true }
        val pm = Shadow.extract<InventoryPackageManager>(core.ctx.packageManager)
        val results = listOf(true, false).map { restore ->
            val bluetooth = Socket()
            val wifi = Socket()
            connect(link, bluetooth)
            setLinkField(link, "ble", true)
            val route = requireNotNull(link.currentTrustedRoute())
            val id = if (restore) "33333333-3333-4333-8333-333333333333" else "44444444-4444-4444-8444-444444444444"
            val labelDrop = "Inventory dropped reason=stale-route stage=labels requestId=$id"
            pm.catalog = {
                listOf(launcher("first") {
                    promote.invoke(link, wifi, JSONObject().put("resumed", true))
                    check(link.currentTrustedRoute()?.marker === wifi)
                }, launcher("second"))
            }

            val savedStream = ShadowLog.stream
            try {
                // Simulate Wi-Fi loss after the label gate rejects, before the send gate runs.
                ShadowLog.stream = object : PrintStream(OutputStream.nullOutputStream()) {
                    override fun println(line: String?) {
                        if (restore && line?.contains(labelDrop) == true) check(fallBack.invoke(link) == true)
                    }
                }
                core.onMessage(request(id), route, bluetooth)
                shadowOf(Looper.getMainLooper()).idle()
                core.bg.submit {}.get(5, TimeUnit.SECONDS)
            } finally {
                ShadowLog.stream = savedStream
            }

            assertEquals(inventoryLog(), restore, link.accepts(route))
            val drops = ShadowLog.getLogsForTag("PhoneApps").map { it.msg }.filter { it.startsWith("Inventory dropped") && id in it }
            val replies = (bluetooth.replies + wifi.replies).filter { it.optString("requestId") == id }
            Triple(replies, drops, labelDrop)
        }
        assertEquals("No response, including an empty catalog, after a label abort",
            listOf(emptyList<JSONObject>(), emptyList()), results.map { it.first })
        assertEquals("Each abort is logged at labels only", results.map { listOf(it.third) }, results.map { it.second })
    }

    @Test
    @Config(shadows = [InventoryPackageManager::class])
    fun catalogExceptionLogsAndAdvancesTheAlreadyQueuedRequest() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val brokenId = "55555555-5555-4555-8555-555555555555"
        val nextId = "66666666-6666-4666-8666-666666666666"
        val started = CountDownLatch(1)
        val fail = CountDownLatch(1)
        val first = AtomicBoolean(true)
        Shadow.extract<InventoryPackageManager>(core.ctx.packageManager).catalog = {
            if (first.getAndSet(false)) {
                started.countDown()
                check(fail.await(5, TimeUnit.SECONDS))
                throw IllegalStateException("private fixture catalog error")
            }
            listOf(launcher("healthy"))
        }

        try {
            core.onMessage(request(brokenId), route, socket)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(started.await(5, TimeUnit.SECONDS))
            core.onMessage(request(nextId), route, socket)
            shadowOf(Looper.getMainLooper()).idle()
        } finally {
            fail.countDown()
        }
        val reply = checkNotNull(socket.replies.poll(5, TimeUnit.SECONDS)) { inventoryLog() }
        assertEquals(nextId, reply.getString("requestId"))
        assertEquals(1, reply.getJSONArray("apps").length())
        assertTrue(socket.replies.isEmpty())
        val error = ShadowLog.getLogsForTag("PhoneApps").single { it.msg == "Inventory error stage=catalog requestId=$brokenId" }
        assertEquals("IllegalStateException", error.throwable.message)
    }

    @Test
    @Config(shadows = [InventoryPackageManager::class])
    fun resourceAndLiteralLabelsProduceAStableCatalog() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        val resource = launcher("resource").apply {
            nonLocalizedLabel = null
            labelRes = 0x7f010001
        }
        val literal = launcher("literal")
        val pm = Shadow.extract<InventoryPackageManager>(core.ctx.packageManager)

        fun inventory(id: String, catalog: List<ResolveInfo>): String {
            pm.catalog = { catalog }
            core.onMessage(request(id), route, socket)
            shadowOf(Looper.getMainLooper()).idle()
            val reply = checkNotNull(socket.replies.poll(5, TimeUnit.SECONDS)) { inventoryLog() }
            assertEquals(Proto.T.PHONE_APPS, reply.getString("t"))
            assertEquals(id, reply.getString("requestId"))
            val apps = reply.getJSONArray("apps")
            val labels = (0 until apps.length()).map { apps.getJSONObject(it) }
                .associate { it.getString("id") to it.getString("name") }
            assertEquals(2, apps.length())
            assertEquals(mapOf("fixture.resource" to "resource", "fixture.literal" to "literal"), labels)
            return reply.getString("version")
        }

        val version = inventory("77777777-7777-4777-8777-777777777777", listOf(resource, literal))
        assertTrue(version.matches(Regex("[0-9a-f]{64}")))
        assertEquals(version, inventory("88888888-8888-4888-8888-888888888888", listOf(literal, resource)))
    }

    @Test
    fun profileConsentBelongsToOneSavedMacPairAndRotates() = withCore { core ->
        val store = core.store
        assertNull(store.profileConsent(host))
        assertFalse(store.setProfileAppsConsent(true, null))
        assertFalse(store.setProfileAppsConsent(true, host.copy(fp = "")))
        assertFalse("a never-saved Mac grants nothing", store.setProfileAppsConsent(true, host))
        store.putHost(host)
        assertTrue(store.setProfileAppsConsent(true, host))
        val first = requireNotNull(store.profileConsent(host))
        val consent = requireNotNull(store.profileConsentId(host))
        assertFalse(store.setProfileAppsConsent(true, host))
        assertEquals(first, store.profileConsent(host))
        assertNull(store.profileConsent(host.copy(fp = "other")))
        assertNull(store.profileConsent(host.copy(id = "other")))
        assertNull(store.rotateProfileAppsConsent(host.copy(fp = "other")))
        // The catalog revision rotates for the same consent, so the switch's Off still works.
        val fresh = requireNotNull(store.rotateProfileAppsConsent(host))
        assertNotEquals(first, fresh)
        assertEquals(fresh, store.profileConsent(host))
        assertEquals(consent, store.profileConsentId(host))
        assertFalse("a stale catalog revision is not a consent identity", store.setProfileAppsConsent(false, host, first))
        assertTrue(store.setProfileAppsConsent(false, host, consent))
        assertNull(store.profileConsent(host))
        // A fresh grant is a new consent: an Off drawn for the previous one keeps it.
        assertTrue(store.setProfileAppsConsent(true, host))
        val replacement = requireNotNull(store.profileConsentId(host))
        assertNotEquals(consent, replacement)
        assertFalse(store.setProfileAppsConsent(false, host, consent))
        assertEquals(replacement, store.profileConsentId(host))
        assertTrue(store.setProfileAppsConsent(false, host, replacement))
        // Re-pairing the same id and fingerprint with a fresh token inherits nothing.
        assertTrue(store.setProfileAppsConsent(true, host))
        store.putHost(host.copy(token = "fresh-token"))
        assertNull(store.profileConsent(host))
        assertNull(store.profileConsent(host.copy(token = "fresh-token")))
        store.putHost(host)
        store.forgetHost(host.id)
        assertNull(store.profileConsent(host))
    }

    @Test
    @Config(sdk = [35])
    fun retiringAProfileCatalogRotatesItAndRefusesAStaleGrant() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.store.putHost(host)
        assertTrue(core.store.setProfileAppsConsent(true, host))
        val revision = requireNotNull(core.store.profileConsent(host))
        val grant = Apps.ProfileGrant(route, revision, emptyMap())
        core.apps.write("profileGrant", grant)
        assertFalse(core.apps.retireProfileCatalog(Apps.ProfileGrant(route, "0".repeat(32), emptyMap()), "fixture-stale"))
        assertEquals(revision, core.store.profileConsent(host))
        assertTrue(core.apps.retireProfileCatalog(grant, "fixture"))
        val fresh = requireNotNull(core.store.profileConsent(host))
        assertNotEquals(revision, fresh)
        assertNull(core.apps.read("profileGrant"))
        core.bg.submit {}.get(5, TimeUnit.SECONDS)
        val info = socket.await(Proto.T.PHONE_INFO)
        assertEquals(fresh, info.getString("profileRevision"))

        // A rotation for the same consent is a replacement revision: the old publication cannot
        // retire it, even though its grant object is still the one named in the check.
        val grant2 = Apps.ProfileGrant(route, fresh, emptyMap())
        core.apps.write("profileGrant", grant2)
        val rotated = requireNotNull(core.store.rotateProfileAppsConsent(host))
        assertFalse(core.apps.retireProfileCatalog(grant2, "fixture-rotated"))
        assertEquals(rotated, core.store.profileConsent(host))
        assertNotNull(core.apps.read("profileGrant"))
    }

    @Test
    @Config(sdk = [35], shadows = [FixtureProfileEntries::class])
    fun profileCatalogNeedsTheNumericMarkerConsentAndRevision() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        val route = requireNotNull(core.link.currentTrustedRoute())
        assertFalse(core.store.setProfileAppsConsent(true, null))
        core.store.putHost(host)
        assertTrue(core.store.setProfileAppsConsent(true, host))
        val revision = requireNotNull(core.store.profileConsent(host))
        fun ask(id: String, edit: JSONObject.() -> Unit = {}) {
            val request = msg(Proto.T.PHONE_APPS_LIST, "requestId" to id, "compact" to true, "profiles" to true,
                "profileRevision" to revision, "profileWindows" to 1).apply(edit)
            core.onMessage(request, route, socket)
            shadowOf(Looper.getMainLooper()).idle()
        }
        fun reply(): JSONObject = socket.await(Proto.T.PHONE_APPS)
        ask("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa") { put("profileWindows", "1") }
        assertFalse(reply().has("profiles"))
        ask("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb") { remove("profileWindows") }
        assertFalse(reply().has("profiles"))
        ask("cccccccc-cccc-4ccc-8ccc-cccccccccccc") { put("profileRevision", "0".repeat(32)) }
        assertFalse(reply().has("profiles"))
        ask("dddddddd-dddd-4ddd-8ddd-dddddddddddd")
        val unfiltered = reply()
        assertEquals("locked", unfiltered.getJSONArray("profiles").getJSONObject(0).getString("state"))
        assertFalse(unfiltered.getJSONArray("profiles").getJSONObject(0).has("apps"))
        ask("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee") {
            put("profileAccess", JSONArray().put(JSONObject().put("key", "12").put("kind", "managed")))
        }
        val accepted = reply()
        assertEquals(revision, accepted.getString("profileRevision"))
        assertEquals("ready", accepted.getJSONArray("profiles").getJSONObject(0).getString("state"))
        assertEquals(3, accepted.getJSONArray("profiles").getJSONObject(0).getJSONArray("apps").length())
    }

    @Test
    fun aDisplayedSwitchCannotGrantAfterTheConnectionChanges() = withCore { core ->
        val link = core.link
        val store = core.store
        val socket = Socket()
        connect(link, socket)
        store.putHost(host)
        val shownHost = requireNotNull(link.host)
        val shownRoute = requireNotNull(link.currentTrustedRoute())
        assertNull(store.profileConsent(shownHost))

        // Mac B takes over while the switch drawn for A is still on screen.
        setLinkField(link, "host", host.copy(id = "mac-b", fp = "fp-b", token = "token-b"))
        setSocket(link, Socket())
        core.apps.setProfileConsent(true, shownHost, shownRoute, null)

        assertNull(store.profileConsent(shownHost))
        assertNull(store.profileConsent(host.copy(id = "mac-b", fp = "fp-b", token = "token-b")))
    }

    @Test
    fun aToBToAReturnsOnTheSameSocketWithANewTenure() = withCore { core ->
        val link = core.link
        val store = core.store
        val socket = Socket()
        connect(link, socket)
        store.putHost(host)
        val shownHost = requireNotNull(link.host)
        val shownRoute = requireNotNull(link.currentTrustedRoute())
        // A -> B -> A ends on the same socket and pair, but its tenure changed each time.
        setLinkField(link, "host", host.copy(id = "mac-b", fp = "fp-b", token = "token-b"))
        setSocket(link, Socket())
        setLinkField(link, "host", shownHost)
        setSocket(link, socket)
        assertEquals(shownRoute.marker, link.currentTrustedRoute()?.marker)
        assertNotSame(shownRoute.revision, link.currentTrustedRoute()?.revision)
        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        assertNull(store.profileConsent(shownHost))
        // The current tenure still grants.
        core.apps.setProfileConsent(true, shownHost, link.currentTrustedRoute(), null)
        assertNotNull(store.profileConsent(shownHost))
    }

    @Test
    fun aRotationKeepsOffWorkingAndADisconnectedGrantStaysRevocable() = withCore { core ->
        val link = core.link
        val store = core.store
        connect(link, Socket())
        store.putHost(host)
        val shownHost = requireNotNull(link.host)
        val shownRoute = requireNotNull(link.currentTrustedRoute())
        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        val consent = requireNotNull(store.profileConsentId(shownHost))
        // A package change rotates the catalog revision under the same consent.
        val rotated = requireNotNull(store.rotateProfileAppsConsent(shownHost))
        core.apps.setProfileConsent(false, shownHost, shownRoute, consent)
        assertNull("the rotated grant is still the displayed consent", store.profileConsent(shownHost))

        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        val replacement = requireNotNull(store.profileConsentId(shownHost))
        // An Off drawn for the earlier consent cannot remove the replacement.
        core.apps.setProfileConsent(false, shownHost, shownRoute, consent)
        assertEquals(replacement, store.profileConsentId(shownHost))

        // A cancelled pairing leaves no displayed host. The saved grant still has an owner, so the
        // person can turn it off, while a new grant needs the live route.
        setLinkField(link, "host", null)
        setLinkField(link, "state", "idle")
        val owner = requireNotNull(store.profileGrantHost())
        assertEquals(shownHost.id, owner.id)
        core.apps.setProfileConsent(true, owner, null, null)
        assertNotNull(store.profileConsent(owner))
        core.apps.setProfileConsent(false, owner, null, replacement)
        assertNull(store.profileConsent(owner))
        assertNull(store.profileGrantHost())
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun aLateGrantAfterForgetAndRepairDoesNotInherit() = withCore { core ->
        val link = core.link
        val store = core.store
        connect(link, Socket())
        store.putHost(host)
        val shownHost = requireNotNull(link.host)
        val shownRoute = requireNotNull(link.currentTrustedRoute())
        store.forgetHost(shownHost.id)
        val repaired = shownHost.copy(token = "fresh-token")
        store.putHost(repaired)

        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        assertNull(store.profileConsent(shownHost))
        assertNull(store.profileConsent(repaired))
        assertFalse("the store refuses a late write for a forgotten pair", store.setProfileAppsConsent(true, shownHost))
    }

    @Test
    @Config(sdk = [35], shadows = [FixtureProfileEntries::class, InventoryPackageManager::class])
    fun anEventBeforePublicationCannotLeaveReadyRows() = withCore { core ->
        FixtureProfileEntries.paused = false
        try {
            val socket = Socket()
            connect(core.link, socket)
            core.store.putHost(host)
            assertTrue(core.store.setProfileAppsConsent(true, host))
            val revision = requireNotNull(core.store.profileConsent(host))
            val route = requireNotNull(core.link.currentTrustedRoute())
            val event = Apps::class.java.getDeclaredMethod("profileEvent", String::class.java)
                .apply { isAccessible = true }
            // The pause event lands while personal labels are prepared, before the profile sample.
            Shadow.extract<InventoryPackageManager>(core.ctx.packageManager).catalog = {
                listOf(launcher("first") {
                    FixtureProfileEntries.paused = true
                    event.invoke(core.apps, "packages-unavailable")
                })
            }
            val request = msg(Proto.T.PHONE_APPS_LIST,
                "requestId" to "99999999-9999-4999-8999-999999999999", "compact" to true, "profiles" to true,
                "profileRevision" to revision, "profileWindows" to 1,
                "profileAccess" to JSONArray().put(JSONObject().put("key", "12").put("kind", "managed")))
            core.onMessage(request, route, socket)
            shadowOf(Looper.getMainLooper()).idle()
            val reply = socket.await(Proto.T.PHONE_APPS)
            val profile = reply.getJSONArray("profiles").getJSONObject(0)
            assertEquals("locked", profile.getString("state"))
            assertFalse(profile.has("apps"))
        } finally {
            FixtureProfileEntries.paused = false
        }
    }

    @Test
    fun aTerminalSocketCannotApproveAGrant() = withCore { core ->
        val socket = Socket()
        connect(core.link, socket)
        core.store.putHost(host)
        val shownHost = requireNotNull(core.link.host)
        val shownRoute = requireNotNull(core.link.currentTrustedRoute())
        setLinkField(core.link, "closingOwner", socket)
        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        assertNull("a terminal socket owns no grant", core.store.profileConsent(shownHost))
        setLinkField(core.link, "closingOwner", null)
        core.apps.setProfileConsent(true, shownHost, shownRoute, null)
        assertNotNull(core.store.profileConsent(shownHost))
    }

    private val host = Host("mac", "Mac", "mac", "192.0.2.1", 4321, "fp", "token", 0)
    private fun request(id: String) = msg(Proto.T.PHONE_APPS_LIST, "requestId" to id, "compact" to true)
    private fun inventoryLog() = ShadowLog.getLogsForTag("PhoneApps")
        .joinToString("\n") { "${it.msg} ${it.throwable?.stackTraceToString().orEmpty()}" }

    private fun launcher(id: String, onLabel: () -> Unit = {}): ResolveInfo = object : ResolveInfo() {
        override fun loadLabel(pm: PackageManager): CharSequence {
            onLabel()
            return id
        }
    }.apply {
        nonLocalizedLabel = id
        activityInfo = ActivityInfo().apply {
            packageName = "fixture.$id"
            name = "Launcher"
            applicationInfo = ApplicationInfo()
        }
    }

    private fun connect(link: Link, socket: Socket) {
        setLinkField(link, "host", host)
        setLinkField(link, "state", "connected")
        setSocket(link, socket)
    }

    private fun setLinkField(link: Link, name: String, value: Any?) =
        Link::class.java.getDeclaredField(name).apply { isAccessible = true }.set(link, value)

    private fun setSocket(link: Link, socket: Socket) {
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(link, socket)
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        (core.bg as ScheduledThreadPoolExecutor).corePoolSize = 1
        try {
            block(core)
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            val exec = Link::class.java.getDeclaredField("exec").apply { isAccessible = true }
            (exec.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
