package com.twindesk.android

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import android.net.wifi.p2p.WifiP2pInfo
import android.net.wifi.p2p.WifiP2pManager
import android.os.Looper
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Field
import java.lang.reflect.Proxy
import java.util.ArrayDeque
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

// Wi-Fi Direct group loss (Netlink.kt): the phone's P2P connection broadcast ends the watch and
// returns the netlink to idle, so a still-needed link takes the same ask path as a first need
// instead of staying "hosting"/"joined" with no group under it.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class NetlinkGroupLostTest {
    private val context get() = RuntimeEnvironment.getApplication()

    // watch() registers a not-exported receiver: install would grant the app's own signature
    // permission, and a Config.NONE test manifest has none.
    @Before fun grantReceiverPermission() {
        val app = context.applicationContext as Application
        shadowOf(app).grantPermissions(app.packageName + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
    }

    private fun connectionChanged(groupFormed: Boolean) = Intent(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION)
        .putExtra(WifiP2pManager.EXTRA_WIFI_P2P_INFO, WifiP2pInfo().apply { this.groupFormed = groupFormed })

    // The broadcast is delivered on the main looper: run it before checking what the receiver did.
    private fun broadcast(groupFormed: Boolean) {
        context.sendBroadcast(connectionChanged(groupFormed))
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test fun lostGroupRestartsAStillNeededLink() {
        val core = core()
        val original = core.read("bg") as ScheduledExecutorService
        val (exec, tasks) = queueExec()
        setFinal(core, "bg", exec)
        try {
            shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_WIFI_DIRECT, true)
            shadowOf(context.applicationContext as Application).grantPermissions(Manifest.permission.NEARBY_WIFI_DEVICES)
            core.link.write("state", "connected")
            core.link.write("ble", true)
            core.net.write("state", "hosting")
            core.net.write("peerCaps", JSONObject().put("host", true).put("join", true))
            core.net.need("files", 60_000)
            tasks.removeFirst().run() // the fresh need's ensure: the group is up, so it returns
            assertTrue("a link already up starts nothing", tasks.isEmpty())

            core.net.direct.watch()
            broadcast(groupFormed = false)

            assertEquals("idle", core.net.state)
            assertEquals("one restart is queued", 1, tasks.size)
            tasks.removeFirst().run()
            assertEquals("asking", core.net.state)
        } finally {
            setFinal(core, "bg", original)
            original.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    @Test fun formedGroupReportsNothing() {
        val direct = Direct(context)
        var lost = 0
        direct.onLost = { lost++ }
        direct.watch()
        broadcast(groupFormed = true)
        assertEquals(0, lost)
        broadcast(groupFormed = false)
        assertEquals(1, lost)
    }

    @Test fun oneReportPerGroupAndNoneAfterStop() {
        val direct = Direct(context)
        var lost = 0
        direct.onLost = { lost++ }
        direct.watch()
        broadcast(groupFormed = false)
        broadcast(groupFormed = false)
        assertEquals(1, lost)
        direct.watch()
        direct.unwatch()
        broadcast(groupFormed = false)
        assertEquals(1, lost)
    }

    @Test fun lostGroupWithNothingNeededStopsWithoutRestart() {
        val core = core()
        val original = core.read("bg") as ScheduledExecutorService
        val (exec, tasks) = queueExec()
        setFinal(core, "bg", exec)
        try {
            core.net.write("state", "joined")
            core.net.direct.watch()
            broadcast(groupFormed = false)
            assertEquals("idle", core.net.state)
            assertTrue("nothing to restart", tasks.isEmpty())
        } finally {
            setFinal(core, "bg", original)
            original.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun queueExec(): Pair<ScheduledExecutorService, ArrayDeque<Runnable>> {
        val tasks = ArrayDeque<Runnable>()
        val exec = Proxy.newProxyInstance(
            ScheduledExecutorService::class.java.classLoader,
            arrayOf(ScheduledExecutorService::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "execute" -> { tasks.addLast(args[0] as Runnable); null }
                "schedule", "scheduleAtFixedRate", "scheduleWithFixedDelay" -> TestFuture()
                "submit" -> TestFuture(completed = true)
                "shutdownNow" -> emptyList<Runnable>()
                "shutdown" -> null
                "isShutdown", "isTerminated" -> false
                "awaitTermination" -> true
                "toString" -> "core-queue"
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> proxy === args?.get(0)
                else -> error("unexpected executor call ${method.name}")
            }
        } as ScheduledExecutorService
        return exec to tasks
    }

    private fun setFinal(target: Any, name: String, value: Any?) {
        val field = target.javaClass.getDeclaredField(name)
        field.isAccessible = true
        try {
            field.set(target, value)
        } catch (_: IllegalAccessException) {
            val unsafeClass = Class.forName("sun.misc.Unsafe")
            val unsafe = unsafeClass.getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
            val offset = unsafeClass.getMethod("objectFieldOffset", Field::class.java).invoke(unsafe, field) as Long
            unsafeClass.getMethod("putObject", Any::class.java, java.lang.Long.TYPE, Any::class.java)
                .invoke(unsafe, target, offset, value)
        }
    }

    private class TestFuture(private val completed: Boolean = false) : ScheduledFuture<Any> {
        private var cancelled = false
        override fun cancel(mayInterruptIfRunning: Boolean): Boolean {
            if (isDone) return false
            cancelled = true
            return true
        }
        override fun isCancelled() = cancelled
        override fun isDone() = completed || cancelled
        override fun get(): Any? = null
        override fun get(timeout: Long, unit: TimeUnit): Any? = null
        override fun getDelay(unit: TimeUnit) = 0L
        override fun compareTo(other: java.util.concurrent.Delayed) = 0
    }
}
