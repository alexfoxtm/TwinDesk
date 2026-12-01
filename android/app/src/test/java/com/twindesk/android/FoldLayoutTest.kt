// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Looper
import android.view.View
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.viewinterop.AndroidView
import java.time.Duration
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class FoldLayoutTest {
    @Test
    fun sameWebViewIsRemeasuredFromFlatToTabletopToBookAndCover() {
        val hinge = mutableStateOf<WindowHinge?>(null)
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val web = WebView(activity)
            val toolbar = View(activity)
            var mounts = 0
            var pictureBounds: IntRect? = null
            var toolbarBounds: IntRect? = null
            fun bounds(coordinates: LayoutCoordinates): IntRect {
                val position = coordinates.positionInRoot()
                val x = position.x.roundToInt()
                val y = position.y.roundToInt()
                return IntRect(x, y, x + coordinates.size.width, y + coordinates.size.height)
            }
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalWindowHinge provides hinge) {
                        FoldLayout(content = {
                            AndroidView({ mounts++; web }, Modifier.fillMaxSize().onGloballyPositioned { pictureBounds = bounds(it) })
                        }, controls = {
                            AndroidView({ toolbar }, Modifier.fillMaxSize().onGloballyPositioned { toolbarBounds = bounds(it) })
                        })
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val decor = activity.window.decorView
            shadowOf(Looper.getMainLooper()).idle()
            fun checkFold(value: WindowHinge?, width: Int, height: Int, picture: IntRect, controls: IntRect) {
                hinge.value = value
                Snapshot.sendApplyNotifications()
                repeat(3) {
                    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(40))
                    compose.getChildAt(0).forceLayout()
                    compose.forceLayout()
                    decor.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    decor.layout(0, 0, width, height)
                    compose.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
                    compose.layout(compose.left, compose.top, compose.left + width, compose.top + height)
                }
                assertEquals("number of WebView mounts", 1, mounts)
                assertEquals(picture, pictureBounds)
                assertEquals(controls, toolbarBounds)
            }
            val origin = IntArray(2)
            compose.getLocationInWindow(origin)
            fun local(rect: IntRect) = rect.translate(IntOffset(origin[0], origin[1]))
            val whole = IntRect(0, 0, 800, 1000)
            val horizontal = WindowHinge(local(IntRect(0, 481, 800, 496)), false, true, true, true)
            val vertical = WindowHinge(local(IntRect(390, 0, 390, 1000)), true, true, true, false)
            checkFold(horizontal.copy(halfOpen = false), 800, 1000, whole, whole)
            checkFold(horizontal, 800, 1000, IntRect(0, 0, 800, 481), IntRect(0, 496, 800, 1000))
            checkFold(vertical, 800, 1000, IntRect(390, 0, 800, 1000), IntRect(0, 0, 390, 1000))
            val cover = IntRect(0, 0, 360, 780)
            checkFold(null, 360, 780, cover, cover)
        }
    }

    @Test
    fun ignoresFeatureOutsideTheViewOrWithoutSeparation() {
        val band = WindowHinge(IntRect(0, 500, 800, 500), false, true, true, false)
        assertNull(band.panes(IntOffset(0, 501), 800, 500))
        assertNull(band.copy(separating = false).panes(IntOffset.Zero, 800, 1000))
    }
}
