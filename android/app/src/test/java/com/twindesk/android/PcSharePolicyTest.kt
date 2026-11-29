// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Context
import android.provider.DocumentsContract.Document
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.FileNotFoundException
import java.util.concurrent.ExecutorService

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PcSharePolicyTest {
    private class Socket : WebSocket {
        override fun request() = Request.Builder().url("wss://127.0.0.1").build()
        override fun queueSize() = 0L
        override fun send(text: String) = true
        override fun send(bytes: ByteString) = false
        override fun close(code: Int, reason: String?) = true
        override fun cancel() {}
    }

    private val host = Host("mac-a", "Mac", "mac", "192.0.2.1", 4321, "fp-a", "token", 0)
    private fun offer(virtual: Boolean? = null) = JSONObject()
        .put("t", Proto.T.SHARE_HOST).put("on", true).put("port", 8443)
        .put("token", "a".repeat(32)).put("name", "Shared folders")
        .apply { if (virtual != null) put("virtual", virtual) }

    @Test fun virtualRootKeepsMountsFixedAndLegacyFoldersWritable() = withCore { core ->
        val route = connect(core, Socket())
        core.share.onMessage(Proto.T.SHARE_HOST, offer(), route, false)
        val legacy = requireNotNull(core.share.pc)
        assertFalse(legacy.virtualRoot)
        assertNotNull(legacy.route)
        assertEquals(Document.FLAG_DIR_SUPPORTS_CREATE,
            PcShareProvider.documentFlags(legacy.virtualRoot, "/", true))
        core.share.onMessage(Proto.T.SHARE_HOST, offer(true), route, false)
        val share = requireNotNull(core.share.pc)
        assertTrue(share.virtualRoot)
        assertEquals(0, PcShareProvider.documentFlags(share.virtualRoot, "/", true))
        assertEquals(Document.FLAG_DIR_SUPPORTS_CREATE,
            PcShareProvider.documentFlags(share.virtualRoot, "/Photos", true))
        val child = PcShareProvider.documentFlags(share.virtualRoot, "/Photos/picture.jpg", false)
        assertEquals(Document.FLAG_SUPPORTS_WRITE or Document.FLAG_SUPPORTS_DELETE or Document.FLAG_SUPPORTS_RENAME, child)
        PcShareProvider.requireWritablePath(share.virtualRoot, "/Photos/picture.jpg")
        core.share.onMessage(Proto.T.SHARE_HOST, offer(true), route, false)
        assertSame(share, core.share.pc)
    }

    @Test fun virtualMountMutationsAndRetiredDirectOffersAreRefused() = withCore { core ->
        val oldRoute = connect(core, Socket())
        core.share.onMessage(Proto.T.SHARE_HOST, offer(true), oldRoute, false)
        for (id in listOf("/", "/Photos")) {
            assertThrows(FileNotFoundException::class.java) {
                PcShareProvider.requireWritablePath(true, id)
            }
        }
        val currentRoute = connect(core, Socket())
        core.share.linkChanged()
        assertNull(core.share.pc)
        core.share.onMessage(Proto.T.SHARE_HOST, offer(true).put("token", "b".repeat(32)), currentRoute, false)
        val current = requireNotNull(core.share.pc)
        core.share.onMessage(Proto.T.SHARE_HOST, offer().put("on", false), oldRoute, false)
        core.share.onMessage(Proto.T.SHARE_HOST, offer(), oldRoute, false)
        assertSame(current, core.share.pc)
        assertTrue(current.virtualRoot)
        assertEquals("b".repeat(32), current.token)
    }

    private fun connect(core: Core, socket: Socket): Link.TrustedRoute {
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }.set(core.link, host)
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }.invoke(core.link, socket)
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
        return requireNotNull(core.link.currentTrustedRoute())
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = Core::class.java.getDeclaredConstructor(Context::class.java)
            .apply { isAccessible = true }.newInstance(RuntimeEnvironment.getApplication())
        try { block(core) } finally {
            core.share.onClosed()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
        }
    }
}
