package com.twindesk.android

import android.app.Application
import android.content.Context
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsPropertyKey
import java.util.concurrent.CopyOnWriteArrayList
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

// A semantics property only when the node has it: SemanticsConfiguration.get throws otherwise.
internal fun <T> SemanticsNode.prop(key: SemanticsPropertyKey<T>): T? = if (config.contains(key)) config[key] else null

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
