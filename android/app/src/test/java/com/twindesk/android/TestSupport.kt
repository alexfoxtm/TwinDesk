package com.twindesk.android

import android.app.Application
import android.content.Context
import android.os.Looper
import android.os.SystemClock
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsPropertyKey
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.Dispatchers
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

// A semantics property only when the node has it: SemanticsConfiguration.get throws otherwise.
internal fun <T> SemanticsNode.prop(key: SemanticsPropertyKey<T>): T? = if (config.contains(key)) config[key] else null

// AndroidUiDispatcher.Main is shared by the whole sandbox and stays stuck once Robolectric
// clears the looper under a pending dispatch. A test that recomposes owns its own instead. The
// activity is built and destroyed inside the block, so the recomposer is cancelled here too.
@OptIn(InternalComposeUiApi::class)
internal fun withOwnRecomposer(block: (frame: (Long) -> Unit) -> Unit) {
    val frames = BroadcastFrameClock()
    val main = shadowOf(Looper.getMainLooper())
    val factory = WindowRecomposerFactory {
        it.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
    }
    WindowRecomposerPolicy.withFactory(factory) {
        block { ms ->
            Snapshot.sendApplyNotifications()
            main.idleFor(Duration.ofMillis(ms))
            frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
            main.idle()
        }
    }
}

// Construct Core without starting its network listeners, background services or receivers.
internal fun core(context: Context = RuntimeEnvironment.getApplication()): Core {
    // PhoneInfo registers a not-exported receiver. Before API 33 ContextCompat emulates that with
    // the app's own signature permission: the merged manifest declares it, but a Config.NONE test
    // manifest has none, so grant what install would.
    val app = context.applicationContext as Application
    shadowOf(app).grantPermissions(app.packageName + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
    return Core::class.java.getDeclaredConstructor(Context::class.java)
        .apply { isAccessible = true }.newInstance(context)
}

internal fun Any.read(name: String) = javaClass.getDeclaredField(name).apply { isAccessible = true }.get(this)

internal fun Any.write(name: String, value: Any?) {
    javaClass.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
}

internal class RecordingSocket : WebSocket {
    val frames = CopyOnWriteArrayList<String>()
    override fun request() = Request.Builder().url("wss://127.0.0.1").build()
    override fun queueSize() = 0L
    override fun send(text: String) = frames.add(text)
    override fun send(bytes: ByteString) = false
    override fun close(code: Int, reason: String?) = true
    override fun cancel() {}
}

// A phone at a real address: Socket() alone has none, and the pairing failures are per address.
internal fun peerSocket(address: String = "192.0.2.7") = PeerServer.Ws(object : java.net.Socket() {
    override fun getInetAddress(): java.net.InetAddress = java.net.InetAddress.getByName(address)
}, java.io.ByteArrayOutputStream())

// What a phone-to-phone socket has queued: its text frames (unmasked, final), oldest first.
internal fun PeerServer.Ws.sentMessages(): List<org.json.JSONObject> =
    (read("q") as Iterable<*>).map { it as ByteArray }.filter { it.size > 1 && it[0].toInt() and 0x0f == 1 }.map { f ->
        val head = when (f[1].toInt() and 0x7f) { 126 -> 4; 127 -> 10; else -> 2 }
        org.json.JSONObject(String(f, head, f.size - head))
    }
