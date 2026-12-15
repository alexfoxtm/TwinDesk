// TwinDesk — GPL-3.0, see LICENSE.
// The Mac viewer's overlay bar is a surface, not a hole: only its buttons act on the Mac's picture.
// A touch on the bar's own chrome (its padding, the host's name) stops at the bar, and a button on
// it still runs its action, even when the finger moves a pixel before lifting.
package com.twindesk.android

import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import java.time.Duration
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi")
class MacViewerToolbarTest {
    // The Galaxy Z Fold cover, 360 dp, with the picture under the bar.
    @OptIn(InternalComposeUiApi::class)
    @Test fun aTouchOnTheBarsChromeNeverReachesThePicture() {
        val frames = BroadcastFrameClock()
        val main = shadowOf(Looper.getMainLooper())
        val factory = WindowRecomposerFactory { it.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames) }
        WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val info = ReflectionHelpers.getField<Any>(activity.window.decorView, "mAttachInfo")
                ReflectionHelpers.setField(info, "mWindowVisibility", View.VISIBLE)
                val view = ComposeView(activity)
                var presses = 0
                var closes = 0
                view.setContent {
                    Box(Modifier.fillMaxSize()) {
                        // The Mac's picture under the bar.
                        Box(Modifier.fillMaxSize().clickable { presses++ })
                        MacViewerToolbar(
                            title = "Mac", detail = "Wi-Fi", menu = "", onMenu = {},
                            canDisplay = false, canScale = true, scale = "fill",
                            canResolution = false, resolution = "0", onResolution = {}, onScale = {},
                            dockReady = false, onDock = {}, modes = emptyList(), mode = "",
                            displays = emptyList(), displayId = "", spaces = false,
                            onRow = setOf(ViewerQuickTools.GROUP_SCALE, ViewerQuickTools.GROUP_SPACES),
                            onMode = {}, onDisplay = {}, onSpace = {},
                            keyboard = false, onKeyboard = {}, touchpad = true, onTouchpad = {},
                            moreEntries = emptyList(), onStop = null, onClose = { closes++ },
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
                // One finger: down, an optional move, up. The move shares the down's downTime, as a
                // real gesture's does.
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
                fun find(node: SemanticsNode, label: String): SemanticsNode? {
                    if (node.config.getOrNull(SemanticsProperties.ContentDescription)?.contains(label) == true) return node
                    for (child in node.children) find(child, label)?.let { return it }
                    return null
                }
                repeat(6) { frame() }
                press(3f, 39f) // the bar's own padding, clear of the rounded corner
                assertEquals("a touch on the bar's padding reached the picture", 0, presses)
                press(20f, 28f) // the host's name
                assertEquals("a touch on the host's name reached the picture", 0, presses)
                press(180f, 400f) // the picture, below the bar
                assertEquals("a touch below the bar must still act", 1, presses)
                // And a button on the bar is not swallowed: Close runs its action, also when the
                // finger moves 1 px, still inside the button, before lifting. Compose checks the
                // Final pass for a consumed move and cancels the tap; the bar must leave it alone.
                val close: Rect = assertNotNullAndGet(find(root.semanticsOwner.rootSemanticsNode, "Close")?.boundsInRoot)
                press(close.center.x, close.center.y, move = close.center.x + 1f to close.center.y)
                assertEquals("Close must still act after a 1 px move inside it", 1, closes)
            }
        }
    }

    private fun <T> assertNotNullAndGet(value: T?): T {
        assertNotNull(value)
        return value!!
    }
}
