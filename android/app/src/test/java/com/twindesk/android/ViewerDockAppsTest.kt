// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps strip: the wire's bounds and strictness (pure), and through a real Link, the exact
// request it sends, the rows it keeps, one activation, and what a refusal, a replacement or a
// late answer does not do.
package com.twindesk.android

import android.graphics.Bitmap
import android.os.Looper
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ViewerDockAppsTest {

    private class Socket : WebSocket {
        val frames = CopyOnWriteArrayList<JSONObject>()
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String): Boolean { frames.add(JSONObject(text)); return true }
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    private val mac = Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0)

    private fun connect(core: Core, socket: Socket): Link.TrustedRoute {
        core.link.write("host", mac)
        core.link.write("state", "connected")
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java)
            .apply { isAccessible = true }.invoke(core.link, socket)
        return requireNotNull(core.link.currentTrustedRoute())
    }

    private fun replaceSocket(core: Core, socket: Socket) {
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java)
            .apply { isAccessible = true }.invoke(core.link, socket)
    }

    private fun state(dockApps: Any = 1, on: Boolean = true): JSONObject {
        val display = JSONObject().put("id", "1").put("name", "Built-in").put("primary", true)
            .put("current", 0).put("count", 2).put("spaces", JSONArray(listOf("10", "11")))
        val desktops = JSONObject().put("rev", 7).put("viewing", "1").put("viewGen", 3).put("capture", 5)
            .put("displays", JSONArray(listOf(display)))
        return msg("screen.state", "on" to on, "remote" to true, "input" to true, "dockApps" to dockApps, "desktops" to desktops)
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    // A connected Mac viewer that is sharing, has a decoded rtc capture and a viewed display.
    private fun withViewer(dockApps: Int = 1, block: (Core, Socket, Link.TrustedRoute, WebHost) -> Unit) {
        val core = core()
        val viewer = WebHost(RuntimeEnvironment.getApplication(), "viewer.html", core)
        val socket = Socket()
        try {
            val route = connect(core, socket)
            core.screen.attach(viewer, 640, 480)
            idle()
            core.onMessage(state(dockApps), route, socket)
            idle()
            core.screen.onOffer(msg("rtc.offer", "session" to 5), route)
            val generation = core.screen.read("videoGeneration") as Int
            core.screen.videoState(viewer, generation, 5, true, 640, 480)
            idle()
            block(core, socket, route, viewer)
        } finally {
            core.screen.detach(viewer)
            viewer.destroy()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            val exec = Link::class.java.getDeclaredField("exec").apply { isAccessible = true }
            (exec.get(core.link) as ExecutorService).shutdownNow()
        }
    }

    private fun frames(socket: Socket, type: String) = socket.frames.filter { it.optString("t") == type }

    private fun row(handle: String = UUID.randomUUID().toString(), name: String = "App", icon: String = "",
                    running: Any = true, front: Any = false): JSONObject =
        JSONObject().put("handle", handle).put("name", name).put("icon", icon).put("running", running).put("front", front)

    private fun listing(vararg rows: JSONObject, snapshot: String = UUID.randomUUID().toString(),
                        request: String = UUID.randomUUID().toString(), session: Int = 5, viewGen: Long = 3,
                        ok: Boolean = true): JSONObject =
        msg("screen.apps.result", "request" to request, "session" to session, "viewGen" to viewGen, "ok" to ok,
            "snapshot" to snapshot, "apps" to JSONArray(rows.toList()))

    private fun refusal(request: String, session: Int = 5, viewGen: Long = 3): JSONObject =
        msg("screen.apps.result", "request" to request, "session" to session, "viewGen" to viewGen, "ok" to false)

    private fun png(w: Int, h: Int, pad: Int = 0): ByteArray {
        val b = ByteArray(24 + pad)
        b[0] = 0x89.toByte(); b[1] = 0x50; b[2] = 0x4e; b[3] = 0x47
        b[4] = 0x0d; b[5] = 0x0a; b[6] = 0x1a; b[7] = 0x0a
        b[11] = 13
        b[12] = 'I'.code.toByte(); b[13] = 'H'.code.toByte(); b[14] = 'D'.code.toByte(); b[15] = 'R'.code.toByte()
        for (i in 0..3) b[16 + i] = (w ushr (24 - 8 * i)).toByte()
        for (i in 0..3) b[20 + i] = (h ushr (24 - 8 * i)).toByte()
        return b
    }

    private fun icon(w: Int = 16, h: Int = 16, pad: Int = 0): String =
        "data:image/png;base64," + Base64.getEncoder().encodeToString(png(w, h, pad))

    // ---- the wire, pure ----

    @Test fun listingKeepsOnlyExactUniqueBoundedRows() {
        val good = UUID.randomUUID().toString()
        val claimed = UUID.randomUUID().toString()
        val m = listing(
            row(handle = good, name = "Safari", front = true),
            row(handle = good, name = "Duplicate"),
            row(handle = claimed, name = "One"),
            row(handle = claimed, name = "Malformed twin", running = "true"),
            row(name = "Front but quit", running = false, front = true),
            row(name = ""),
            row(name = "x".repeat(81)),
            row(name = "String running", running = "true"),
            row(name = "Bad handle", handle = "not-a-uuid"),
            row(name = "Extra").put("pid", 12),
            row(name = "Notes", running = true),
            row(name = "Finder", front = true),
        )
        val parsed = requireNotNull(DockAppsWire.parseListing(m))
        // Both rows of a repeated handle are ambiguous, so neither is listed: a malformed
        // twin still claims the handle before its other fields are filtered.
        assertEquals(listOf("Notes", "Finder"), parsed.rows.map { it.name })
        assertEquals(listOf(false, true), parsed.rows.map { it.front })
    }

    @Test fun malformedResultIsNoResult() {
        assertNull(DockAppsWire.parseListing(listing(row()).put("snapshot", "not-a-uuid")))
        assertNull(DockAppsWire.parseListing(listing(row()).put("apps", "nope")))
        assertNull(DockAppsWire.parseListing(listing().also { it.remove("apps") }))
        // An envelope with a field the agreement does not name is not a result.
        assertNull(DockAppsWire.parseListing(listing(row()).put("pid", 12)))
        // Twelve rows is the bound; an over-count array is malformed, not a prefix.
        val twelve = (1..12).map { row(name = "App $it") }.toTypedArray()
        assertEquals(12, requireNotNull(DockAppsWire.parseListing(listing(*twelve))).rows.size)
        val thirteen = (1..13).map { row(name = "App $it") }.toTypedArray()
        assertNull(DockAppsWire.parseListing(listing(*thirteen)))
    }

    @Test fun aBadIconBecomesAnInitial() {
        val m = listing(
            row(name = "No prefix", icon = "image/png;base64,AAAA"),
            row(name = "Too big", icon = icon(pad = 40_000)),
            row(name = "Not base64", icon = "data:image/png;base64,!!!notbase64!!!"),
            row(name = "Too wide", icon = icon(w = 129)),
            row(name = "Zero tall", icon = icon(h = 0)),
            row(name = "Good", icon = icon(w = 128, h = 128)),
        )
        val parsed = requireNotNull(DockAppsWire.parseListing(m))
        assertEquals(6, parsed.rows.size)
        assertTrue(parsed.rows.dropLast(1).all { it.icon == null })
        assertNotNull(parsed.rows.last().icon)
    }

    @Test fun theWholeResponseIsBoundedAndExcessIconsAreCleared() {
        val rows = (1..12).map { row(name = "App $it", icon = icon(pad = 24_526)) }.toTypedArray()
        val parsed = requireNotNull(DockAppsWire.parseListing(listing(*rows)))
        assertEquals(12, parsed.rows.size)
        assertNotNull(parsed.rows.first().icon)
        assertNull(parsed.rows.last().icon)
    }

    @Test fun requestShapesCarryOnlyTheAgreedFieldsAndStrictNumbers() {
        val request = UUID.randomUUID().toString()
        val snapshot = UUID.randomUUID().toString()
        val handle = UUID.randomUUID().toString()
        val ask = DockAppsWire.request(request, 5, 3)
        assertEquals(setOf("t", "request", "session", "viewGen"), ask.keys().asSequence().toSet())
        assertEquals(Proto.T.SCREEN_APPS, ask.getString("t"))
        val act = DockAppsWire.activate(request, 5, 3, snapshot, handle)
        assertEquals(setOf("t", "request", "session", "viewGen", "snapshot", "handle"), act.keys().asSequence().toSet())
        assertEquals(Proto.T.SCREEN_APP_ACTIVATE, act.getString("t"))

        val m = JSONObject().put("n", 5)
        assertEquals(5L, DockAppsWire.intField(m, "n", 1, 0xffffffffL))
        assertEquals(null, DockAppsWire.intField(JSONObject().put("n", "5"), "n", 1, 0xffffffffL))
        assertEquals(null, DockAppsWire.intField(JSONObject().put("n", 5.5), "n", 1, 0xffffffffL))
        assertEquals(null, DockAppsWire.intField(JSONObject().put("n", 0), "n", 1, 0xffffffffL))
        assertEquals(null, DockAppsWire.intField(JSONObject().put("n", 0x100000000L), "n", 1, 0xffffffffL))
        assertEquals(0xffffffffL, DockAppsWire.intField(JSONObject().put("n", 0xffffffffL), "n", 1, 0xffffffffL))
    }

    @Test fun pngSizeIsOnlyAWholeSmallPicture() {
        assertEquals(1 to 1, DockAppsWire.pngSize(png(1, 1)))
        assertEquals(128 to 128, DockAppsWire.pngSize(png(128, 128)))
        assertNull(DockAppsWire.pngSize(png(0, 10)))
        assertNull(DockAppsWire.pngSize(png(10, 129)))
        assertNull(DockAppsWire.pngSize(png(10, 10).also { it[1] = 0.toByte() }))
        assertNull(DockAppsWire.pngSize(ByteArray(10)))
    }

    // ---- through a real route ----

    @Test fun openListsOnTheBoundCaptureAndViewAndOneTapActivatesOnce() = withViewer { core, socket, route, viewer ->
        val policy = socket.frames.last { it.optString("t") == "screen.policy" }
        assertEquals(1, policy.optInt("dockApps"))
        val apps = core.screen.dockApps
        apps.show()

        val ask = frames(socket, Proto.T.SCREEN_APPS).single()
        assertEquals(setOf("t", "request", "session", "viewGen"), ask.keys().asSequence().toSet())
        assertTrue(DockAppsWire.isUuid(ask.getString("request")))
        assertEquals(5, ask.getInt("session"))
        assertEquals(3L, ask.getLong("viewGen"))

        // Redraws before the reply must leave the first request pending.
        val generation = core.screen.read("videoGeneration") as Int
        core.screen.videoState(viewer, generation, 5, true, 640, 480)
        core.onMessage(state(), route, socket)
        idle()
        assertSame(ask, frames(socket, Proto.T.SCREEN_APPS).single())

        val snapshot = UUID.randomUUID().toString()
        val safari = UUID.randomUUID().toString()
        val notes = UUID.randomUUID().toString()
        core.onMessage(listing(
            row(handle = safari, name = "Safari", running = true, front = true),
            row(handle = notes, name = "Notes", running = true, front = false),
            snapshot = snapshot, request = ask.getString("request"),
        ), route, socket)
        idle()
        assertEquals(listOf("Safari", "Notes"), apps.rows.map { it.name })
        assertTrue(apps.rows[0].front && apps.rows[0].running)
        assertFalse(apps.rows[1].front)
        val before = apps.rows[0]
        val original = apps.rows
        core.onMessage(state(), route, socket)
        core.screen.videoState(viewer, generation, 5, true, 640, 480)
        core.onChange()
        apps.show()
        idle()
        assertSame(original, apps.rows)
        assertSame(ask, frames(socket, Proto.T.SCREEN_APPS).single())

        // A hold pauses the Mac's input: the old rows retire and a held Mac takes no tap.
        core.onMessage(state().put("spaceHold", "overview"), route, socket)
        idle()
        assertTrue("a hold retires the rows", apps.rows.isEmpty())
        assertFalse("a held Mac takes no tap", apps.activate(before))
        // Releasing asks again: the pre-hold snapshot is not reused.
        core.onMessage(state(), route, socket)
        idle()
        val again = frames(socket, Proto.T.SCREEN_APPS).last()
        assertNotEquals(ask.getString("request"), again.getString("request"))
        core.onMessage(listing(
            row(handle = safari, name = "Safari", running = true, front = true),
            row(handle = notes, name = "Notes", running = true, front = false),
            snapshot = snapshot, request = again.getString("request"),
        ), route, socket)
        idle()

        val picked = apps.rows[0]
        // Legacy viewer input still follows the alternate. Apps keeps the primary decision.
        val alternate = Socket()
        core.link.write("alt", alternate)
        core.onMessage(msg("stream.input", "on" to false), null, alternate)
        idle()
        assertFalse(core.screen.inputOn)
        assertSame(picked, apps.rows.first())
        assertTrue(apps.activate(picked))
        val tap = frames(socket, Proto.T.SCREEN_APP_ACTIVATE).single()
        assertEquals(setOf("t", "request", "session", "viewGen", "snapshot", "handle"), tap.keys().asSequence().toSet())
        assertTrue(DockAppsWire.isUuid(tap.getString("request")))
        assertEquals(5, tap.getInt("session"))
        assertEquals(3L, tap.getLong("viewGen"))
        assertEquals(snapshot, tap.getString("snapshot"))
        assertEquals(safari, tap.getString("handle"))
        assertTrue("the strip hides after a submitted pick", apps.rows.isEmpty())

        // Its acknowledgement changes nothing: no retry, no follow-up.
        val framesBefore = socket.frames.size
        core.onMessage(msg("screen.app.activate.result", "request" to tap.getString("request"),
            "session" to 5, "viewGen" to 3, "ok" to true), route, socket)
        idle()
        assertEquals(framesBefore, socket.frames.size)
        assertFalse("a hidden row cannot be picked again", apps.activate(picked))
    }

    @Test fun refusalReplacementAndLateAnswerCarryNoAuthorityForward() = withViewer(dockApps = 0) { core, socket, route, viewer ->
        val apps = core.screen.dockApps
        assertFalse(apps.available)
        apps.show()
        assertTrue(frames(socket, Proto.T.SCREEN_APPS).isEmpty())

        // dockApps is exactly the number 1: no other number is support.
        core.onMessage(state(dockApps = 2), route, socket)
        idle()
        assertFalse("dockApps 2 is not support", apps.available)
        core.onMessage(state(dockApps = 1.5), route, socket)
        idle()
        assertFalse("dockApps 1.5 is not support", apps.available)
        assertTrue(frames(socket, Proto.T.SCREEN_APPS).isEmpty())

        // The open intent survives: support arriving later lists without another show().
        core.onMessage(state(dockApps = 1), route, socket)
        idle()
        assertTrue(apps.available)
        assertEquals(1, frames(socket, Proto.T.SCREEN_APPS).size)
        apps.show() // idempotent while open
        val ask = frames(socket, Proto.T.SCREEN_APPS).single()

        core.onMessage(refusal(ask.getString("request")), route, socket)
        idle()
        assertTrue(apps.rows.isEmpty())
        assertFalse("nothing listed is nothing to pick", apps.activate(ViewerDockApp("Safari", null, true, true)))

        // A late answer for the refused request is dropped.
        core.onMessage(listing(row(name = "Late"), request = ask.getString("request")), route, socket)
        idle()
        assertTrue(apps.rows.isEmpty())

        // A primary withdrawal survives both an alternate and an inconsistent ingress.
        val alternate = Socket()
        core.link.write("alt", alternate)
        core.onMessage(msg("stream.input", "on" to false), route, socket)
        idle()
        apps.show()
        val granted = msg("stream.input", "on" to true)
        core.onMessage(granted, null, alternate)
        core.onMessage(granted, route, alternate)
        core.onMessage(granted, null, socket)
        core.onMessage(state(), route, socket)
        idle()
        assertTrue(core.screen.inputOn)
        assertFalse(apps.available)
        assertEquals(1, frames(socket, Proto.T.SCREEN_APPS).size)
        core.onMessage(granted, route, socket)
        idle()
        assertTrue(apps.available)
        assertEquals(2, frames(socket, Proto.T.SCREEN_APPS).size)

        // A replacement socket ends the old tenure: its answer cannot list into the new one.
        apps.show()
        val second = frames(socket, Proto.T.SCREEN_APPS).last()
        val replacement = Socket()
        replaceSocket(core, replacement)
        core.onMessage(listing(row(name = "Old socket"), request = second.getString("request")), route, socket)
        idle()
        assertTrue(apps.rows.isEmpty())
        assertTrue(frames(replacement, Proto.T.SCREEN_APPS).isEmpty())

        // Back on the original socket is still a new tenure (A-B-A): the old answer stays dead
        // and nothing lists on the returned tenure until a newly accepted viewer and frame.
        replaceSocket(core, socket)
        val listed = frames(socket, Proto.T.SCREEN_APPS).size
        apps.onState()
        idle()
        assertEquals("a returned socket lists nothing on its own", listed, frames(socket, Proto.T.SCREEN_APPS).size)
        core.onMessage(listing(row(name = "Old socket"), request = second.getString("request")), route, socket)
        idle()
        assertTrue(apps.rows.isEmpty())

        // A genuine readmission through the viewer's policy path, with a fresh picture, lists.
        readmit(core, viewer, socket)
        apps.onState()
        idle()
        val third = frames(socket, Proto.T.SCREEN_APPS).last()
        assertNotEquals(second.getString("request"), third.getString("request"))
        core.onMessage(listing(row(name = "Fresh"), request = third.getString("request")), requireNotNull(core.link.currentTrustedRoute()), socket)
        idle()
        assertEquals(listOf("Fresh"), apps.rows.map { it.name })
        val fresh = requireNotNull(core.link.currentTrustedRoute())
        val oldRow = apps.rows.single()
        core.onMessage(msg("stream.input", "on" to false), fresh, socket)
        idle()
        assertTrue(apps.rows.isEmpty())
        assertFalse(apps.activate(oldRow))
        // Exercise the two queues independently. Link parses after A returned, while
        // Core can also receive a message already stamped with A's previous revision.
        val onText = Link::class.java.getDeclaredMethod("onText", String::class.java, WebSocket::class.java,
            Long::class.javaPrimitiveType, Long::class.javaPrimitiveType, Any::class.java).apply { isAccessible = true }
        onText.invoke(core.link, granted.toString(), socket, android.os.SystemClock.elapsedRealtime(),
            System.currentTimeMillis(), route.revision)
        core.onMessage(granted, route, socket)
        idle()
        assertFalse(apps.available)
        assertSame(third, frames(socket, Proto.T.SCREEN_APPS).last())
        onText.invoke(core.link, granted.toString(), socket, android.os.SystemClock.elapsedRealtime(),
            System.currentTimeMillis(), fresh.revision)
        idle()
        assertTrue(apps.available)
        assertEquals(listed + 2, frames(socket, Proto.T.SCREEN_APPS).size)
        core.onMessage(state().put("input", false), fresh, socket)
        idle()
        assertFalse(apps.available)

        // Neither a queued grant from the retired viewer nor one delivered during
        // detach may supply missing input to a new policy on this very same socket.
        core.onMessage(granted, fresh, socket)
        core.screen.detach(viewer)
        core.onMessage(granted, fresh, socket)
        core.screen.attach(viewer, 640, 480)
        core.onMessage(state().apply { remove("input") }, fresh, socket)
        idle()
        assertFalse(apps.available)
        core.onMessage(granted, fresh, socket)
        idle()
        assertTrue(apps.available)
        apps.hide()
    }

    // A newly accepted viewer and a fresh picture on the current tenure: the only way back
    // after a socket returns. Nothing is created here that the viewer's own path does not.
    private fun readmit(core: Core, viewer: WebHost, socket: Socket) {
        val route = requireNotNull(core.link.currentTrustedRoute())
        core.screen.attach(viewer, 640, 480)
        idle()
        core.onMessage(state(), route, socket)
        idle()
        core.screen.onOffer(msg("rtc.offer", "session" to 5), route)
        val generation = core.screen.read("videoGeneration") as Int
        core.screen.videoState(viewer, generation, 5, true, 640, 480)
        idle()
    }

    @Test fun iconDecodeIsBoundToTheListingThatAskedForIt() = withViewer { core, socket, route, viewer ->
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val finished = CountDownLatch(1)
        val apps = ViewerDockApps(core, core.screen,
            decode = { started.countDown(); release.await(8, TimeUnit.SECONDS); finished.countDown(); Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888) },
            worker = core.bg,
            clock = { 1_000L })
        apps.show()
        val ask = frames(socket, Proto.T.SCREEN_APPS).single()
        apps.onResult(Proto.T.SCREEN_APPS_RESULT, listing(row(name = "Safari", icon = icon()), request = ask.getString("request")), route)
        assertTrue("the real executor is decoding", started.await(8, TimeUnit.SECONDS))
        assertTrue("still decoding", apps.rows.isEmpty())

        // The route is replaced while the real worker decodes: the completion must publish nothing.
        val replacement = Socket()
        replaceSocket(core, replacement)
        release.countDown()
        assertTrue(finished.await(8, TimeUnit.SECONDS))
        idle()
        assertTrue("a decode finishing on a retired route publishes nothing", apps.rows.isEmpty())

        // A decode that finishes while the listing is still current does publish its row,
        // after the returned socket is readmitted through the viewer's own policy path.
        replaceSocket(core, socket)
        apps.hide()
        readmit(core, viewer, socket)
        val current = ViewerDockApps(core, core.screen,
            decode = { Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888) },
            worker = Executor { it.run() },
            clock = { 1_000L })
        current.show()
        val again = frames(socket, Proto.T.SCREEN_APPS).last()
        current.onResult(Proto.T.SCREEN_APPS_RESULT, listing(row(name = "Safari", icon = icon()), request = again.getString("request")), requireNotNull(core.link.currentTrustedRoute()))
        idle()
        assertEquals(1, current.rows.size)
        assertNotNull(current.rows[0].icon)
        current.hide()

        // A decode that finishes after the snapshot's life publishes nothing: the deadline
        // comes from the reply's receipt and the request, not from when the icons are ready.
        var now = 1_000L
        val lateStarted = CountDownLatch(1)
        val lateRelease = CountDownLatch(1)
        val lateFinished = CountDownLatch(1)
        val late = ViewerDockApps(core, core.screen,
            decode = { lateStarted.countDown(); lateRelease.await(8, TimeUnit.SECONDS); lateFinished.countDown(); Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888) },
            worker = core.bg,
            clock = { now })
        late.show()
        idle()
        val lateAsk = frames(socket, Proto.T.SCREEN_APPS).last()
        late.onResult(Proto.T.SCREEN_APPS_RESULT, listing(row(name = "Departed", icon = icon()), request = lateAsk.getString("request")), requireNotNull(core.link.currentTrustedRoute()))
        assertTrue("the real executor is decoding", lateStarted.await(8, TimeUnit.SECONDS))
        now += ViewerDockApps.LIST_LIFE_MS + 1
        lateRelease.countDown()
        assertTrue(lateFinished.await(8, TimeUnit.SECONDS))
        idle()
        assertTrue("a decode finishing past the snapshot's life publishes nothing", late.rows.none { it.name == "Departed" })
        late.hide()
    }

    @Test fun playbackRecoveryAndExpiryRetireRows() = withViewer { core, socket, route, viewer ->
        val apps = core.screen.dockApps
        apps.show()
        idle()
        val ask = frames(socket, Proto.T.SCREEN_APPS).single()
        core.onMessage(listing(row(name = "Safari"), request = ask.getString("request")), route, socket)
        idle()
        assertEquals(1, apps.rows.size)

        // A picture interruption retires the rows; playing again lists afresh on the new frame.
        val generation = core.screen.read("videoGeneration") as Int
        core.screen.videoState(viewer, generation, 5, false, 640, 480)
        idle()
        assertTrue("a stopped picture retires the rows", apps.rows.isEmpty())
        core.screen.videoState(viewer, generation, 5, true, 640, 480)
        idle()
        val again = frames(socket, Proto.T.SCREEN_APPS).last()
        assertNotEquals(ask.getString("request"), again.getString("request"))
        apps.hide()

        // A reply consumed after the five-second request deadline is late even when its
        // timeout callback has not run: it lists nothing and starts no retry.
        var lateNow = 1_000L
        val timed = ViewerDockApps(core, core.screen,
            decode = { Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888) },
            worker = Executor { it.run() },
            clock = { lateNow })
        timed.show()
        idle()
        val timedAsk = frames(socket, Proto.T.SCREEN_APPS).last()
        lateNow += ViewerDockApps.LIST_TIMEOUT_MS + 1
        timed.onResult(Proto.T.SCREEN_APPS_RESULT, listing(row(name = "Late"), request = timedAsk.getString("request")), route)
        idle()
        assertTrue("a reply after the request deadline lists nothing", timed.rows.isEmpty())
        timed.hide()

        // Expiry retires the old actionable rows before any new snapshot can arrive.
        var now = 1_000L
        val expiring = ViewerDockApps(core, core.screen,
            decode = { Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888) },
            worker = core.bg,
            clock = { now })
        expiring.show()
        idle()
        val request = frames(socket, Proto.T.SCREEN_APPS).last()
        expiring.onResult(Proto.T.SCREEN_APPS_RESULT, listing(row(name = "Old"), request = request.getString("request")), route)
        idle()
        val old = expiring.rows.single()
        now += ViewerDockApps.LIST_LIFE_MS + 1
        idleFor(Duration.ofMillis(ViewerDockApps.LIST_LIFE_MS))
        assertTrue("an expired snapshot retires its rows", expiring.rows.isEmpty())
        assertFalse("an expired row cannot be picked", expiring.activate(old))
        expiring.hide()
    }

    private fun idleFor(duration: Duration) = shadowOf(Looper.getMainLooper()).idleFor(duration)
}
