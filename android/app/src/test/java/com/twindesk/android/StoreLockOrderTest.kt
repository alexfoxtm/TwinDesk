// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Store's lock order: the store monitor first, widgetPairLock second. A v3.3.4-168 list has no
// lifetime ids, so reading it backfills under the store lock. One thread keeps reading that list
// through widgetPair while another writes a saved pair: holding widgetPairLock while reading
// hosts() deadlocks them.
package com.twindesk.android

import android.content.Context
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class StoreLockOrderTest {
    @Test fun normalHostReadsDoNotWaitForTheStoreMonitor() {
        val store = Store(RuntimeEnvironment.getApplication())
        store.putHost(Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0))
        // stopEmbedded holds Store while the network thread reads routes, cold or cached.
        val reads = FutureTask { List(2) { store.hosts().single().id } }
        synchronized(store) {
            Thread(reads, "route-read").start()
            assertEquals(listOf("mac", "mac"), reads.get(5, TimeUnit.SECONDS))
        }
    }

    @Test fun aWidgetReadAndASavedPairWriteDoNotDeadlock() {
        val app = RuntimeEnvironment.getApplication()
        val prefs = app.getSharedPreferences("twindesk", Context.MODE_PRIVATE)
        val released = Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0)
        val noLifetime = JSONArray().put(released.json()).toString()
        prefs.edit().putString("hosts", noLifetime).putString("widget.pair.mac", "rev").commit()
        val store = Store(app)
        val done = CountDownLatch(2)
        val rounds = 20_000
        val widget = Thread({
            repeat(rounds) { store.widgetPair("mac", "rev") }
            done.countDown()
        }, "widget-read").apply { isDaemon = true }
        val pair = Thread({
            repeat(rounds) { i ->
                // A record without a lifetime, as the released app left it, so the read backfills.
                prefs.edit().putString("hosts", noLifetime).commit()
                store.putHost(Host("mac", "Mac", "mac", "192.0.2.2", 47800, "fp", "token-$i", 0))
            }
            done.countDown()
        }, "pair-write").apply { isDaemon = true }

        widget.start()
        pair.start()

        assertTrue("widgetPair and putHost deadlocked", done.await(120, TimeUnit.SECONDS))
    }
}
