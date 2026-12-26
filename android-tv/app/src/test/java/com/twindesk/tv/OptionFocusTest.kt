// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w960dp-h540dp-land-television-mdpi",
    shadows = [OptionFocusTest.OfflineTv::class], instrumentedPackages = ["com.twindesk.tv"])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OptionFocusTest {
    // Keep the real settings, watchers and redraw, without starting discovery or the phone server.
    @Implements(Tv::class)
    class OfflineTv {
        @Implementation fun shown(on: Boolean) {}
    }

    @Test fun burstsOfChangesRedrawTheCurrentPage() {
        Robolectric.buildActivity(MainActivity::class.java).setup().use { controller ->
            val tv = Tv.get(controller.get())
            val main = shadowOf(Looper.getMainLooper())
            main.idle()
            var draws = 0
            val count: () -> Unit = { draws++ }
            tv.watch(count)
            try {
                allocations("20 bursts of 8 changes with MainActivity") {
                    draws = 0
                    repeat(20) {
                        repeat(8) { tv.changed() }
                        main.idle()
                    }
                }
                println("redraws=$draws")
                assertTrue(draws >= 20)
            } finally { tv.unwatch(count) }
        }
    }

    @Test fun changeDuringRedrawStillQueuesTheNextRedraw() {
        val tv = Tv.get(org.robolectric.RuntimeEnvironment.getApplication())
        var draws = 0
        val watcher: () -> Unit = { if (++draws == 1) tv.changed() }
        tv.watch(watcher)
        try {
            repeat(8) { tv.changed() }
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(2, draws)
        } finally { tv.unwatch(watcher) }
    }

    @Test
    fun changingAnOptionKeepsOneCopyOfThePageAndFocusOnTheChoice() {
        Robolectric.buildActivity(MainActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val root = activity.window.decorView
            fun button(tag: String) = root.findViewWithTag<View>(tag)
            fun press(code: Int) {
                activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
                activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
                shadowOf(Looper.getMainLooper()).idle()
            }
            val general = button("tab:general")
            assertTrue(general.requestFocusFromTouch())
            press(KeyEvent.KEYCODE_DPAD_CENTER)
            val off = "Connect when this app opens:off"
            val body = button(off).parent.parent as ViewGroup
            val count = body.childCount
            assertFalse(button(off).isActivated)
            assertTrue(button(off).requestFocus())
            press(KeyEvent.KEYCODE_DPAD_CENTER)
            assertTrue("General stays selected", general.isActivated)
            assertEquals("one page", count, body.childCount)
            assertTrue(button(off).isActivated)
            assertEquals(button(off), root.findFocus())
        }
    }
}
