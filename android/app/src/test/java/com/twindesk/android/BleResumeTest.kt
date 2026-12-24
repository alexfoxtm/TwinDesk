// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Context
import android.os.Looper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy
import java.util.ArrayDeque
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

// A computer paired only over Bluetooth or the cable is saved at 127.0.0.1. When its Bluetooth pipe
// does not open there is no address to dial, so no close follows to schedule the next try.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class BleResumeTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val h = Host("mac-ble", "Desk Mac", "mac", "127.0.0.1", 47800, "pin", "token", 0)

    @Before fun clearState() {
        context.getSharedPreferences("twindesk", Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("phone-return", Context.MODE_PRIVATE).edit().clear().commit()
        MainActivity.shown = false
    }

    @Test fun aPipeThatDoesNotOpenIsTriedAgainWhileTheWindowIsOpen() = withNear { core, bg ->
        drop(core)
        repeat(3) { n ->
            assertEquals("try ${n + 1} is scheduled", listOf(1500L), bg.delays())
            bg.runNext() // resume(): the dial goes to the queue
            assertEquals(listOf(0L), bg.delays())
            bg.runNext() // the pipe does not open
        }
        assertEquals("a resume in progress is not a failed Connect", "", core.link.message)

        core.write("resumeUntil", System.currentTimeMillis() - 1)
        while (bg.tasks.isNotEmpty()) bg.runNext()
        assertEquals("nothing left once the window closed", emptyList<Long>(), bg.delays())
    }

    // The window closes while the pipe is being opened (it takes up to 15 seconds).
    @Test fun theWindowClosingDuringATryEndsTheTries() = withNear { core, bg ->
        drop(core)
        bg.runNext()
        core.write("resumeUntil", System.currentTimeMillis() - 1)
        bg.runNext()
        assertEquals(emptyList<Long>(), bg.delays())
    }

    @Test fun disconnectDuringATryEndsTheTriesWithoutAMessage() = withNear { core, bg ->
        drop(core)
        bg.runNext()
        core.disconnect()
        while (bg.tasks.isNotEmpty()) bg.runNext()
        settle(core)
        assertEquals("", core.link.message)
    }

    // The same while the pipe is being opened, after the dial passed its check.
    @Test fun disconnectWhileThePipeOpensEndsTheTriesWithoutAMessage() = withNear { core, bg ->
        drop(core)
        bg.runNext() // resume(): the dial goes to the queue
        var opening = true
        val near = core.serve.found[h.id]!!
        core.serve.write("found", object : ConcurrentHashMap<String, Found>(mapOf(h.id to near)) {
            override fun get(key: String): Found? {
                if (opening) { opening = false; core.disconnect() }
                return super.get(key)
            }
        })
        bg.runNext()
        settle(core)
        assertFalse("the pipe was never asked for", opening)
        assertEquals("a cancelled resume is not a failed Connect", "", core.link.message)
        assertEquals("idle", core.link.state)
        assertFalse("a cancelled resume is tried again", 1500L in bg.delays())
        while (bg.tasks.isNotEmpty()) bg.runNext()
        settle(core)
        assertEquals("idle", core.link.state)
        assertEquals("", core.link.message)
    }

    @Test fun aConnectThatFindsNoPipeSaysSo() = withNear { core, bg ->
        core.connect(h)
        assertEquals("", core.link.message)
        while (bg.tasks.isNotEmpty()) bg.runNext()
        settle(core)
        assertTrue("Connect ended in silence: \"${core.link.message}\"", core.link.message.contains("Desk Mac"))
        assertEquals("idle", core.link.state)
    }

    // The link's own queue, then what it posted to main.
    private fun settle(core: Core) {
        (core.link.read("exec") as ScheduledExecutorService).submit {}.get(5, TimeUnit.SECONDS)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun drop(core: Core) {
        core.link.write("state", "idle")
        core.onClosed(h, null)
    }

    // The computer is near over Bluetooth, at an address no radio here can open.
    private fun withNear(test: (Core, Held) -> Unit) {
        val core = core(context)
        val bg = Held()
        core.bg.shutdownNow()
        core.write("bg", bg.exec)
        core.reconnectBg = true
        core.store.putHost(h)
        core.serve.found[h.id] = Found(h.id, h.name, h.os, "blp:00:11:22:33:44:55", 0, h.fp, System.currentTimeMillis(), false)
        try { test(core, bg) } finally {
            (core.link.read("exec") as ScheduledExecutorService).shutdownNow()
            core.timers.shutdownNow()
        }
    }

    // Core's queue, held for the test: each task with its delay in milliseconds.
    private class Held {
        val tasks = ArrayDeque<Pair<Long, Runnable>>()
        val exec = Proxy.newProxyInstance(ScheduledExecutorService::class.java.classLoader, arrayOf(ScheduledExecutorService::class.java)) { _, m, args ->
            when (m.name) {
                "execute" -> { tasks.addLast(0L to args[0] as Runnable); null }
                "schedule" -> { tasks.addLast((args[2] as TimeUnit).toMillis(args[1] as Long) to args[0] as Runnable); null }
                "shutdownNow" -> emptyList<Runnable>()
                else -> error("unexpected executor call ${m.name}")
            }
        } as ScheduledExecutorService
        fun delays() = tasks.map { it.first }
        fun runNext() = tasks.removeFirst().second.run()
    }
}
