// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Build
import java.net.InetAddress
import java.net.Socket
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

internal fun SSLSocket.preferHybridTlsGroups(sdk: Int = Build.VERSION.SDK_INT) {
    if (sdk < 37) return

    val current = runCatching { sslParameters }.getOrNull() ?: return
    // A provider may return this same object on every read. Keep the old groups
    // before the write, or a rejected update puts the new list back.
    val savedGroups = current.namedGroups?.copyOf()
    try {
        current.namedGroups = arrayOf("X25519MLKEM768", "X25519", "secp256r1")
    } catch (_: RuntimeException) {
        current.namedGroups = savedGroups
        return
    }
    try {
        sslParameters = current
    } catch (_: RuntimeException) {
        current.namedGroups = savedGroups
        runCatching { sslParameters = current }
    }
}

internal fun SSLSocketFactory.withHybridTlsGroups(): SSLSocketFactory =
    if (Build.VERSION.SDK_INT < 37) this else HybridTlsSocketFactory(this)

private class HybridTlsSocketFactory(private val delegate: SSLSocketFactory) : SSLSocketFactory() {
    private fun configure(socket: Socket): Socket = socket.also { (it as SSLSocket).preferHybridTlsGroups() }

    override fun getDefaultCipherSuites() = delegate.defaultCipherSuites
    override fun getSupportedCipherSuites() = delegate.supportedCipherSuites
    override fun createSocket() = configure(delegate.createSocket())
    override fun createSocket(socket: Socket, host: String, port: Int, autoClose: Boolean) =
        configure(delegate.createSocket(socket, host, port, autoClose))
    override fun createSocket(host: String, port: Int) = configure(delegate.createSocket(host, port))
    override fun createSocket(host: String, port: Int, local: InetAddress, localPort: Int) =
        configure(delegate.createSocket(host, port, local, localPort))
    override fun createSocket(host: InetAddress, port: Int) = configure(delegate.createSocket(host, port))
    override fun createSocket(host: InetAddress, port: Int, local: InetAddress, localPort: Int) =
        configure(delegate.createSocket(host, port, local, localPort))
}
