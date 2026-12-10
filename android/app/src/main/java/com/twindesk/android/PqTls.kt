// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.net.InetAddress
import java.net.Socket
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

// The key-exchange groups TwinDesk offers on Android. X25519MLKEM768 is the post-quantum hybrid
// (ML-KEM-768 with X25519) that Conscrypt speaks, so a connection resists a quantum computer that
// later decrypts it. The classical curves follow it: a peer that cannot do the hybrid picks one of
// them and connects exactly as before.
//
// No Android class is imported: LocalSendCore.kt is compiled and run on a plain JVM as well
// (shared/test/localsend-android.js), and the group list is reached by reflection.
object PqTls {
    const val HYBRID = "X25519MLKEM768"
    // The JSSE names for the classical curves: Conscrypt's setNamedGroups does not take OpenSSL's
    // "P-256"/"P-384" spellings. The hybrid and X25519 keep their names.
    private val GROUPS = arrayOf(HYBRID, "X25519", "secp256r1", "secp384r1")

    // SSLParameters.setNamedGroups arrived in Android API 37. On an older platform the method is
    // absent and this does nothing: Conscrypt's default list stands, which has X25519 and already
    // offers the hybrid on a device whose Conscrypt module has it.
    fun prefer(socket: SSLSocket) {
        try {
            val p = socket.sslParameters
            p.javaClass.getMethod("setNamedGroups", Array<String>::class.java).invoke(p, GROUPS)
            socket.sslParameters = p
        } catch (_: Exception) {
            // No group list on this platform: its default stands.
        }
    }

    // An SSLSocketFactory whose sockets are given the groups above (OkHttp and HttpsURLConnection
    // take one).
    fun factory(base: SSLSocketFactory): SSLSocketFactory = object : SSLSocketFactory() {
        override fun getDefaultCipherSuites(): Array<String> = base.defaultCipherSuites
        override fun getSupportedCipherSuites(): Array<String> = base.supportedCipherSuites
        override fun createSocket() = grouped(base.createSocket())
        override fun createSocket(s: Socket, host: String, port: Int, autoClose: Boolean) = grouped(base.createSocket(s, host, port, autoClose))
        override fun createSocket(host: String, port: Int) = grouped(base.createSocket(host, port))
        override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int) = grouped(base.createSocket(host, port, localHost, localPort))
        override fun createSocket(host: InetAddress, port: Int) = grouped(base.createSocket(host, port))
        override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int) = grouped(base.createSocket(address, port, localAddress, localPort))
        private fun grouped(socket: Socket): Socket {
            (socket as? SSLSocket)?.let { prefer(it) }
            return socket
        }
    }
}
