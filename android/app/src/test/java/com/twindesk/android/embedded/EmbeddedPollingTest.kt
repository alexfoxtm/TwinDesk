// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android.embedded

import android.content.Intent
import android.net.ConnectivityManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import com.twindesk.android.core
import com.twindesk.android.read
import com.twindesk.android.write
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowNetwork
import java.util.concurrent.ExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

@Implements(value = NativeNode::class, isInAndroidSdk = false)
class PollingNode {
    companion object {
        var polls = 0
        var state = "running"
        @JvmStatic @Implementation fun load() {}
        @JvmStatic @Implementation fun call(request: String): String {
            if (JSONObject(request).getString("op") != "status") return """{"ok":false}"""
            polls++
            return """{"ok":true,"state":"$state","selfID":"nABC","peers":[{"id":"nMAC","online":true}]}"""
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, shadows = [PollingNode::class])
class EmbeddedPollingTest {
    private class Clock : ScheduledThreadPoolExecutor(1) {
        private val handler = Handler(Looper.getMainLooper())
        override fun execute(command: Runnable) { handler.post(command) }
        override fun schedule(command: Runnable, delay: Long, unit: TimeUnit): ScheduledFuture<*> {
            // The looper controls time. Use the executor's future only for cancellation.
            val future = super.schedule({}, 1, TimeUnit.DAYS)
            handler.postDelayed({ if (!future.isCancelled) command.run() }, unit.toMillis(delay))
            return future
        }
    }

    @Test fun steadyAndTransitionalPolling() {
        val app = RuntimeEnvironment.getApplication()
        val power = shadowOf(app.getSystemService(PowerManager::class.java)!!)
        power.setIsInteractive(false)
        val core = core(app)
        val network = core.embeddedNetwork
        val clock = Clock()
        (network.read("worker") as ExecutorService).shutdownNow()
        network.write("worker", clock)
        network.write("started", true) // Start at a loaded engine, without JNI or real network listeners.
        val looper = shadowOf(Looper.getMainLooper())
        fun immediate(action: () -> Unit) {
            val before = PollingNode.polls
            action()
            looper.idle()
            assertEquals(before + 1, PollingNode.polls)
        }
        try {
            core.javaClass.getDeclaredMethod("registerScreenReceiver").apply { isAccessible = true }.invoke(core)
            immediate { network.start(false) }
            PollingNode.polls = 0
            looper.idleFor(10, TimeUnit.MINUTES)
            println("steady screen-off polls in 10 min=${PollingNode.polls}")
            assertEquals(10, PollingNode.polls)
            immediate {
                power.setIsInteractive(true)
                app.sendBroadcast(Intent(Intent.ACTION_SCREEN_ON))
            }
            PollingNode.polls = 0
            looper.idleFor(10, TimeUnit.MINUTES)
            println("steady screen-on polls in 10 min=${PollingNode.polls}")
            assertEquals(40, PollingNode.polls)

            immediate { core.discovery.onNetworkChange!!.invoke() }
            val callback = network.read("routeWatch") as ConnectivityManager.NetworkCallback
            val route = ShadowNetwork.newInstance(7)
            immediate { callback.onLost(route) }
            immediate { callback.onAvailable(route) }
            immediate { network.dial("nMAC") }
            immediate { repeat(5) { network.wakePoll() } }
            for (state in listOf("starting", "needsLogin", "needsApproval", "error")) {
                PollingNode.state = state
                immediate { network.wakePoll() }
                assertEquals(state, network.status.state)
                val before = PollingNode.polls
                looper.idleFor(6, TimeUnit.SECONDS)
                assertEquals(before + 3, PollingNode.polls)
            }
            val stopped = PollingNode.polls
            network.wakePoll()
            network.stop(false)
            looper.idleFor(2, TimeUnit.MINUTES)
            assertEquals(stopped, PollingNode.polls)
            assertEquals(null, network.read("routeWatch"))
        } finally {
            clock.shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
        }
    }
}
