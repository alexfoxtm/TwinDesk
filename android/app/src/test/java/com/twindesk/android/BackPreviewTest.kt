// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The predictive back preview: progress maps to a scale and slide, Remove animations maps to no
// preview, and one gesture closes exactly once only when it completes.
package com.twindesk.android

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

class BackPreviewTest {
    @Test
    fun progressFromZeroToOneGoesFromIdentityToTheEnd() {
        assertEquals(BackPreview.Identity, backPreview(0f, animationsEnabled = true))
        assertEquals(BackPreview(BACK_PREVIEW_END_SCALE, 1f), backPreview(1f, animationsEnabled = true))
    }

    @Test
    fun progressIsClampedToTheGesture() {
        assertEquals(BackPreview.Identity, backPreview(-0.5f, animationsEnabled = true))
        assertEquals(backPreview(1f, animationsEnabled = true), backPreview(2f, animationsEnabled = true))
    }

    @Test
    fun removeAnimationsHasNoPreview() {
        for (p in listOf(0.25f, 0.5f, 1f)) {
            assertEquals("at $p", BackPreview.Identity, backPreview(p, animationsEnabled = false))
        }
    }

    @Test
    fun aCompletedGestureClosesExactlyOnce() = runTest {
        var closes = 0
        val seen = mutableListOf<BackPreview>()
        driveBackPreview(flowOf(0.25f, 0.5f, 1f), animationsEnabled = true, onPreview = { seen += it }, onClose = { closes++ })
        assertEquals(1, closes)
        assertEquals(listOf(0.25f, 0.5f, 1f).map { backPreview(it, true) }, seen.dropLast(1))
        // The driver restores the overlay after closing, so one that is not removed yet never
        // stays mid-preview.
        assertEquals(BackPreview.Identity, seen.last())
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun aCancelledGestureClosesNothingAndRestoresTheOverlay() = runTest {
        var closes = 0
        val seen = mutableListOf<BackPreview>()
        val job = launch(UnconfinedTestDispatcher(testScheduler)) {
            driveBackPreview(flow { emit(0.6f); awaitCancellation() }, animationsEnabled = true, onPreview = { seen += it }, onClose = { closes++ })
        }
        job.cancelAndJoin()
        assertEquals(0, closes)
        assertEquals(backPreview(0.6f, true), seen.first())
        assertEquals(BackPreview.Identity, seen.last())
    }

    @Test
    fun removeAnimationsStillClosesOnCompletion() = runTest {
        var closes = 0
        val seen = mutableListOf<BackPreview>()
        driveBackPreview(flowOf(0.5f), animationsEnabled = false, onPreview = { seen += it }, onClose = { closes++ })
        assertEquals(1, closes)
        assertEquals(listOf(BackPreview.Identity), seen.dropLast(1))
    }
}
