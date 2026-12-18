// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.pm.ActivityInfo
import android.content.res.Configuration
import androidx.activity.ComponentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private data class FoldRow(val os: String?, val shown: Int, val foldedTo: Int, val expected: Int)
private data class AutoRow(val os: String?, val locked: Int, val expected: Int?)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class ViewerOrientationTest {
    private val portrait = Configuration.ORIENTATION_PORTRAIT
    private val landscape = Configuration.ORIENTATION_LANDSCAPE

    @Test
    fun macCanBePortraitAndOtherComputersStayLandscape() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, ViewerOrientation.requested("mac", true))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ViewerOrientation.requested("windows", true))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ViewerOrientation.requested("linux", true))
        assertNull(ViewerOrientation.requested(null, true))
        assertNull(ViewerOrientation.requested("", true))
    }

    @Test
    fun lockWinsAcrossHostChangeAndLifecycle() {
        val open = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        val landscape = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        val locked = ViewerOrientation.apply(open, "mac", auto = false)
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, locked)
        // The connected computer changes, and a later Core update runs the same rule again.
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, ViewerOrientation.apply(locked, "windows", false))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, ViewerOrientation.apply(locked, "linux", false))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, ViewerOrientation.apply(locked, null, false))
        // Auto on again follows the computer that is connected now.
        assertEquals(landscape, ViewerOrientation.apply(locked, "windows", true))
        assertEquals(open, ViewerOrientation.apply(landscape, "mac", true))
        // No computer yet: auto on does not throw away a lock or a landscape hold.
        assertEquals(locked, ViewerOrientation.apply(locked, null, true))
        assertEquals(landscape, ViewerOrientation.apply(landscape, "", true))
    }

    // The Galaxy Fold table: folding and unfolding changes the display's own rotation between the
    // cover and the inner screen. A picture saved when the person turned Auto-rotate off is kept:
    // the host (Mac, PC or none) and the rotation the fold left behind never replace it.
    @Test
    fun aSavedLockKeepsItsPictureAcrossAFold() {
        val rows = listOf(
            FoldRow("mac", portrait, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT),
            FoldRow("mac", landscape, ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE),
            FoldRow("windows", portrait, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT),
            FoldRow("linux", landscape, ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE),
            FoldRow(null, portrait, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT),
            FoldRow("", landscape, ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE),
        )
        for (row in rows) {
            assertEquals("lock on ${row.os} at ${row.shown}", row.expected, ViewerOrientation.requested(row.os, auto = false, locked = row.shown))
            assertEquals("fold on ${row.os} at ${row.shown}", row.expected, ViewerOrientation.apply(row.foldedTo, row.os, auto = false, locked = row.shown))
        }
        // Nothing saved yet (a viewer locked before the picture was remembered): the old sentinel.
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, ViewerOrientation.lock(Configuration.ORIENTATION_UNDEFINED))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, ViewerOrientation.requested("mac", auto = false, locked = 0))
    }

    // Auto on is the old rule; a saved picture is not consulted while it is on.
    @Test
    fun autoOnStillFollowsTheComputer() {
        val rows = listOf(
            AutoRow("mac", portrait, ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED),
            AutoRow("mac", landscape, ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED),
            AutoRow("windows", portrait, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE),
            AutoRow("linux", landscape, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE),
            AutoRow(null, portrait, null),
            AutoRow("", landscape, null),
        )
        for (row in rows) assertEquals("auto on ${row.os}", row.expected, ViewerOrientation.requested(row.os, auto = true, locked = row.locked))
    }

    // The inner screen (smallest width 600 dp and up) keeps whatever shape it has: an automatic
    // hold is dropped there, the cover screen keeps it.
    @Test
    fun anAutomaticHoldIsDroppedOnTheInnerScreen() {
        val wants = listOf(
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE,
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT,
            ActivityInfo.SCREEN_ORIENTATION_FULL_USER,
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
        )
        for (want in wants) {
            assertEquals("sw 599", want, OrientationPolicy.forWindow(want, 599))
            assertEquals("sw 600", ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, OrientationPolicy.forWindow(want, 600))
            assertEquals("sw 840", ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, OrientationPolicy.forWindow(want, 840))
        }
    }

    // Auto off is the person's own choice, so it is passed through unchanged on the inner screen.
    @Test
    fun aPersonsLockIsKeptOnTheInnerScreen() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val a = controller.get()
            for (want in listOf(ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT, ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE)) {
                OrientationPolicy.user(a, want)
                assertEquals(want, a.requestedOrientation)
            }
        }
    }
}
