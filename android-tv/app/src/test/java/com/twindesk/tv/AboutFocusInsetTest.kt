// TwinDesk — GPL-3.0, see LICENSE.
// The About page has no buttons, so the scroller itself takes focus and draws the 2 dp white
// outline (page_focus.xml). Symmetric 12 dp padding and matching negative margins keep the outline
// clear of text on both start and end in LTR and RTL without shifting content or clipping.
package com.twindesk.tv

import android.graphics.Rect
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ScrollView
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [35],
    qualifiers = "w960dp-h540dp-land-television-mdpi",
    shadows = [OptionFocusTest.OfflineTv::class],
    instrumentedPackages = ["com.twindesk.tv"],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AboutFocusInsetTest {
    @Test
    fun aboutFocusOutlineClearsTextInLtr() {
        assertAboutFocusInset(View.LAYOUT_DIRECTION_LTR)
    }

    @Test
    @Config(qualifiers = "he-rIL-ldrtl-w960dp-h540dp-land-television-mdpi")
    fun aboutFocusOutlineClearsTextInRtl() {
        assertAboutFocusInset(View.LAYOUT_DIRECTION_RTL)
    }

    private fun assertAboutFocusInset(expectedDirection: Int) {
        Robolectric.buildActivity(MainActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val root = activity.window.decorView
            assertEquals("activity layoutDirection", expectedDirection, activity.resources.configuration.layoutDirection)

            val aboutTab = root.findViewWithTag<View>("tab:about")
            assertTrue("focus About tab", aboutTab.requestFocusFromTouch())
            activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_CENTER))
            activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER))
            shadowOf(Looper.getMainLooper()).idle()

            assertTrue("About tab is active", aboutTab.isActivated)
            val focused = root.findFocus()
            assertTrue("About scroller holds focus, got $focused", focused is ScrollView)
            val scroller = focused as ScrollView
            assertEquals("scroller layoutDirection", expectedDirection, scroller.layoutDirection)

            val inset = activity.px(Space.s12)
            assertTrue("12dp inset in px must be positive", inset > 0)
            assertEquals("scroller left padding", inset, scroller.paddingLeft)
            assertEquals("scroller top padding", inset, scroller.paddingTop)
            assertEquals("scroller right padding", inset, scroller.paddingRight)
            assertEquals("scroller bottom padding", inset, scroller.paddingBottom)
            assertTrue("scroller clips scrolled content inside padding", scroller.clipToPadding)

            val frame = scroller.parent as FrameLayout
            val page = frame.parent as ViewGroup
            val body = scroller.getChildAt(0) as ViewGroup

            val scrollerRect = boundsInWindow(scroller)
            val frameRect = boundsInWindow(frame)
            val pageRect = boundsInWindow(page)
            val bodyRect = boundsInWindow(body)

            assertTrue("scroller laid out with size", scrollerRect.width() > 0 && scrollerRect.height() > 0)
            assertEquals("scroller left expands by inset", frameRect.left - inset, scrollerRect.left)
            assertEquals("scroller top expands by inset", frameRect.top - inset, scrollerRect.top)
            assertEquals("scroller right expands by inset", frameRect.right + inset, scrollerRect.right)
            assertEquals("scroller bottom expands by inset", frameRect.bottom + inset, scrollerRect.bottom)

            assertTrue("scroller left stays inside page (no clip)", scrollerRect.left >= pageRect.left)
            assertTrue("scroller top stays inside page (no clip)", scrollerRect.top >= pageRect.top)
            assertTrue("scroller right stays inside page (no clip)", scrollerRect.right <= pageRect.right)
            assertTrue("scroller bottom stays inside page (no clip)", scrollerRect.bottom <= pageRect.bottom)

            assertEquals("body left aligns with frame", frameRect.left, bodyRect.left)
            assertEquals("body right aligns with frame", frameRect.right, bodyRect.right)
            assertEquals("body top aligns with frame", frameRect.top, bodyRect.top)

            val labels = ArrayList<TextView>()
            fun walk(v: View) {
                if (v is TextView) labels.add(v)
                if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
            }
            walk(body)
            assertTrue("About body renders text", labels.any { it.text == "TwinDesk TV" })
            for (label in labels) {
                val r = boundsInWindow(label)
                assertTrue("'${label.text}' left ($r) clears focus stroke ($scrollerRect)", r.left >= scrollerRect.left + inset)
                assertTrue("'${label.text}' right ($r) clears focus stroke ($scrollerRect)", r.right <= scrollerRect.right - inset)
                assertTrue("'${label.text}' top ($r) clears focus stroke ($scrollerRect)", r.top >= scrollerRect.top + inset)
            }
        }
    }

    private fun boundsInWindow(view: View): Rect {
        val loc = IntArray(2)
        view.getLocationInWindow(loc)
        return Rect(loc[0], loc[1], loc[0] + view.width, loc[1] + view.height)
    }
}
