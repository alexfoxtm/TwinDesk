package com.twindesk.android

import android.content.Context
import java.util.concurrent.CopyOnWriteArrayList
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.robolectric.RuntimeEnvironment

// Construct Core without starting its network listeners, background services or receivers.
internal fun core(context: Context = RuntimeEnvironment.getApplication()): Core =
    Core::class.java.getDeclaredConstructor(Context::class.java)
        .apply { isAccessible = true }.newInstance(context)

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
