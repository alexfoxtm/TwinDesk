// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.media.MediaCodec
import android.media.projection.MediaProjection
import android.os.Looper
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow

// The phone that shares its sound answers every peer.sound.want with a peer.sound.state. The phone
// that listens must answer a state only once, or the two messages go round for as long as it plays.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PeerSoundStateTest {
    @Test fun theSameStateIsAskedForOnce() = withPeer { core, ws ->
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        val ask = wants(ws).single()
        assertTrue(ask.getBoolean("on"))
        assertEquals("the ask carries this phone's own port", PeerScreen.audioPlayer!!.udpPort, ask.getInt("udpPort"))

        // A capture that began again has a port and token of its own, and needs our key again.
        PeerScreen.onSoundState(core.peer, state(4001, 8))
        PeerScreen.onSoundState(core.peer, state(4001, 8))
        assertEquals(2, wants(ws).size)
    }

    @Test fun playSoundOffNeitherAsksNorPlays() = withPeer { core, ws ->
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        assertNotNull(PeerScreen.audioPlayer)
        core.peer.setScreenSound(false)
        val before = wants(ws).size
        assertFalse("switching it off says so", wants(ws).last().getBoolean("on"))

        PeerScreen.onSoundState(core.peer, state(4000, 7)) // was on its way
        PeerScreen.onSoundState(core.peer, state(4001, 8))
        assertNull("the player came back with Play sound off", PeerScreen.audioPlayer)
        assertEquals("asked again with Play sound off", before, wants(ws).size)
    }

    @Test fun aStopOrTheEndOfTheSessionAsksAgain() = withPeer { core, ws ->
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        PeerScreen.onSoundState(core.peer, state(4000, 7, on = false))
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        assertEquals("the sound stopped and started", 2, wants(ws).size)

        PeerScreen.stopAll(core.peer) // what the end of a session runs
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(PeerScreen.audioPlayer)
        PeerScreen.onSoundState(core.peer, state(4000, 7))
        assertEquals("a new session", 3, wants(ws).size)
    }

    // The window that shows the screen keeps the player through a pause of the sound.
    @Test fun aStopWithTheViewerOpenAsksAgain() = withPeer { core, ws ->
        PeerScreen.viewer = Shadow.newInstanceOf(PeerViewActivity::class.java)
        try {
            PeerScreen.onSoundState(core.peer, state(4000, 7))
            PeerScreen.onSoundState(core.peer, state(0, 0, on = false))
            assertNotNull(PeerScreen.audioPlayer)
            PeerScreen.onSoundState(core.peer, state(4000, 7))
            assertEquals(2, wants(ws).size)
        } finally { PeerScreen.viewer = null }
    }

    // The message arrives on the socket's thread, while the switches and the service use main: the
    // capture changes only there, so two of them cannot both start the recorder.
    @Test fun aWantUpdatesTheCaptureOnMain() = withPeer { core, _ ->
        val service = Robolectric.buildService(PeerCaptureService::class.java).create().get()
        service.write("peer", core.peer)
        service.write("projection", Shadow.newInstanceOf(MediaProjection::class.java))
        PeerScreen.capture = service
        try {
            val socket = Thread { PeerScreen.onSoundWant(core.peer, JSONObject().put("on", true)) }
            socket.start()
            socket.join(5_000)
            // No pairing started this service, so its update() is seen as a stop.
            assertFalse("the capture changed on the socket's thread", shadowOf(service).isStoppedBySelf)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("the capture was never updated", shadowOf(service).isStoppedBySelf)
        } finally { PeerScreen.capture = null }
    }

    // An older app on the listening phone answers every state with a want. The capture is updated, and
    // its state sent, once for one want, or the two messages go round on main for as long as it plays.
    @Test fun theSameWantUpdatesTheCaptureOnce() = withCapture { core, ws, service ->
        want(core, 5000, 7)
        assertEquals("the first want is answered", 1, states(ws).size)
        want(core, 5000, 7)
        want(core, 5000, 7)
        assertEquals("the same want was answered again", 1, states(ws).size)

        want(core, 5001, 7)
        want(core, 5001, 8)
        want(core, 5001, 8, key = 2)
        assertEquals("a new port, token or key is a new want", 4, states(ws).size)

        // Switched off there and on again: the same want is a new one.
        PeerScreen.screenActive = true // the service goes on for the screen
        service.write("codec", Shadow.newInstanceOf(MediaCodec::class.java))
        service.write("capturingAudio", true)
        want(core, 5001, 8, key = 2, on = false)
        assertFalse(service.capturingAudio)
        service.write("capturingAudio", true)
        val before = states(ws).size
        want(core, 5001, 8, key = 2)
        assertEquals("a want after a stop was not answered", before + 1, states(ws).size)
    }

    // The sound stopped on this phone, not by a want: the next one, though the same, is answered.
    @Test fun theSameWantAfterTheSoundEndedHereUpdatesTheCapture() = withCapture { core, ws, service ->
        PeerScreen.screenActive = true
        service.write("codec", Shadow.newInstanceOf(MediaCodec::class.java))
        want(core, 5000, 7)
        core.peer.setShareSound(false)
        assertFalse(service.capturingAudio)
        core.store.setFlag("peer.share.sound", true)
        service.write("capturingAudio", true)
        val before = states(ws).size
        want(core, 5000, 7)
        assertEquals(before + 1, states(ws).size)
    }

    private fun want(core: Core, port: Int, token: Long, key: Int = 1, on: Boolean = true) {
        val udpKey = android.util.Base64.encodeToString(ByteArray(16) { key.toByte() }, android.util.Base64.NO_WRAP)
        PeerScreen.onSoundWant(core.peer, JSONObject().put("on", on).put("udpPort", port).put("udpToken", token).put("udpKey", udpKey))
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun states(ws: PeerServer.Ws) = ws.sentMessages().filter { it.optString("t") == Proto.T.PEER_SOUND_STATE }

    // A capture of this pairing that already plays its sound (Robolectric has no playback capture to start).
    private fun withCapture(test: (Core, PeerServer.Ws, PeerCaptureService) -> Unit) = withPeer { core, ws ->
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.RECORD_AUDIO)
        core.store.setPrefsString("peerGuests", JSONObject().put("phone",
            JSONObject().put("tokenHash", "h").put("name", "Phone").put("at", 0)).toString())
        val service = Robolectric.buildService(PeerCaptureService::class.java).create().get()
        service.write("peer", core.peer)
        service.write("projection", Shadow.newInstanceOf(MediaProjection::class.java))
        service.write("startedFor", CaptureGrant("phone", core.peer.pairingProof()))
        service.write("capturingAudio", true)
        PeerScreen.capture = service
        try { test(core, ws, service) } finally {
            PeerScreen.capture = null
            PeerScreen.screenActive = false
            PeerScreen.remoteWantsAudio = false
        }
    }

    private fun state(port: Int, token: Long, on: Boolean = true) =
        JSONObject().put("on", on).put("error", "").put("udpPort", port).put("udpToken", token)

    private fun wants(ws: PeerServer.Ws) = ws.sentMessages().filter { it.optString("t") == Proto.T.PEER_SOUND_WANT }

    private fun withPeer(test: (Core, PeerServer.Ws) -> Unit) {
        val core = core(RuntimeEnvironment.getApplication())
        val ws = peerSocket()
        core.peer.write("hostWs", ws)
        core.peer.write("role", "host")
        core.peer.write("peerId", "phone")
        core.peer.write("peerName", "Phone")
        try { test(core, ws) } finally {
            PeerScreen.stopAll(core.peer)
            shadowOf(Looper.getMainLooper()).idle()
            PeerScreen.soundError = ""
            PeerScreen.remoteSoundOn = false
            core.timers.shutdownNow()
            core.bg.shutdownNow()
        }
    }
}
