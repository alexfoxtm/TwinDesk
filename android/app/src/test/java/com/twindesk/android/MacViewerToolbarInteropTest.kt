// TwinDesk — GPL-3.0, see LICENSE.
// The Mac's picture in the viewer is a native view (the WebView) inside an AndroidView, under the
// Compose bar. Compose hands an interop view its down in the Initial pass before the bar's Main pass
// can take it, so "the bar shields the picture" means the gesture is cancelled there: the native
// view never sees the up that would click it. A touch outside the bar must still click it.
package com.twindesk.android

import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.viewinterop.AndroidView
import java.time.Duration
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi")
class MacViewerToolbarInteropTest {
    // Records what a native interop view under the bar receives.
    private class RecordingView(context: Context) : View(context) {
        val actions = mutableListOf<Int>()
        val ups = mutableListOf<Pair<Float, Float>>()

        override fun onTouchEvent(event: MotionEvent): Boolean {
            actions += event.actionMasked
            if (event.actionMasked == MotionEvent.ACTION_UP) ups += event.x to event.y
            return true
        }
    }

    // The Galaxy Z Fold cover, 360 dp, with the native picture under the bar.
    @OptIn(InternalComposeUiApi::class)
    @Test fun theBarCancelsATouchBeforeTheNativePictureClicks() {
        val frames = BroadcastFrameClock()
        val main = shadowOf(Looper.getMainLooper())
        val factory = WindowRecomposerFactory { it.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames) }
        WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val info = ReflectionHelpers.getField<Any>(activity.window.decorView, "mAttachInfo")
                ReflectionHelpers.setField(info, "mWindowVisibility", View.VISIBLE)
                lateinit var picture: RecordingView
                val view = ComposeView(activity)
                view.setContent {
                    Box(Modifier.fillMaxSize()) {
                        // The Mac's picture under the bar, as the viewer embeds the WebView.
                        AndroidView(
                            factory = { context -> RecordingView(context).also { picture = it } },
                            modifier = Modifier.fillMaxSize(),
                        )
                        MacViewerToolbar(
                            title = "Mac", detail = "Wi-Fi", menu = "", onMenu = {},
                            canDisplay = false, canScale = true, scale = "fill",
                            canResolution = false, resolution = "0", onResolution = {}, onScale = {},
                            dockReady = false, onDock = {}, modes = emptyList(), mode = "",
                            displays = emptyList(), displayId = "", spaces = false,
                            onRow = setOf(ViewerQuickTools.GROUP_SCALE, ViewerQuickTools.GROUP_SPACES),
                            onMode = {}, onDisplay = {}, onSpace = {},
                            keyboard = false, onKeyboard = {}, touchpad = true, onTouchpad = {},
                            moreEntries = emptyList(), onStop = null, onClose = {},
                        )
                    }
                }
                activity.setContentView(view)
                controller.visible()
                controller.windowFocusChanged(true)
                val root = view.getChildAt(0) as ViewRootForTest
                fun frame() {
                    main.idleFor(Duration.ofMillis(16))
                    frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
                    main.idle()
                    view.measure(View.MeasureSpec.makeMeasureSpec(360, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY))
                    view.layout(0, 0, 360, 800)
                    root.measureAndLayoutForTest()
                    // The bar's pointer handler starts on attach; let it reach its await before a touch.
                    main.idle()
                }
                // One finger: down, an optional move, up. The move shares the down's downTime.
                fun press(x: Float, y: Float, move: Pair<Float, Float>? = null) {
                    val down = SystemClock.uptimeMillis()
                    val events = buildList {
                        add(MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, y, 0))
                        if (move != null) {
                            add(MotionEvent.obtain(down, down + 16, MotionEvent.ACTION_MOVE, move.first, move.second, 0))
                        }
                        add(MotionEvent.obtain(down, down + 32, MotionEvent.ACTION_UP,
                            move?.first ?: x, move?.second ?: y, 0))
                    }
                    for (event in events) {
                        view.dispatchTouchEvent(event)
                        event.recycle()
                    }
                    main.idle()
                }
                repeat(6) { frame() }
                press(3f, 39f) // the bar's own padding, clear of the rounded corner
                assertEquals("a touch on the bar's padding reached the picture", emptyList<Int>(), picture.actions)
                press(20f, 28f) // the host's name
                assertEquals("a touch on the host's name reached the picture", emptyList<Int>(), picture.actions)
                press(180f, 400f) // the picture, below the bar
                assertEquals("a touch below the bar must still reach the picture",
                    listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP), picture.actions)
                assertEquals("the picture's click lands where the finger lifted", 180f to 400f, picture.ups.single())
            }
        }
    }
}
