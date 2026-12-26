// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.EOFException
import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Test

class PeerScreenTest {
    @Test fun shorterFramesUseOnlyTheNewVideoAndPcmBytes() {
        val frames = PeerVideoBuffer()
        val input = DataInputStream(ByteArrayInputStream(byteArrayOf(1, 2, 3, 4, 5, 6, 7)))
        val first = frames.read(input, 4)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), first)
        val next = frames.read(input, 2)
        assertSame(first, next)
        assertArrayEquals(byteArrayOf(5, 6), next.copyOf(2))
        assertEquals(7, input.read())

        val pcm = ByteArray(4)
        val decoded = ByteBuffer.allocateDirect(6).put(byteArrayOf(0, 1, 2, 3, 4, 5))
        assertEquals(4, readPeerPcm(decoded, 1, 5, pcm))
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), pcm)
        val length = readPeerPcm(decoded, 4, 2, pcm)
        assertArrayEquals(byteArrayOf(4, 5), pcm.copyOf(length))
    }

    @Test fun truncatedVideoNeverReturnsBytesFromThePreviousFrame() {
        val frames = PeerVideoBuffer()
        val input = DataInputStream(ByteArrayInputStream(byteArrayOf(1, 2, 3, 4, 5)))
        frames.read(input, 4)
        assertThrows(EOFException::class.java) { frames.read(input, 2) }
    }
}
