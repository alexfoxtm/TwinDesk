// TwinDesk — GPL-3.0, see LICENSE.
// File transfer actions on a Galaxy Z Fold cover (360 dp) with the largest font: every action of a
// transfer row must stay inside the screen and keep its whole label, not be squeezed or run off the
// right edge where it cannot be read or reached.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text widths, as on the device
class FileTransferActionsLayoutTest {
    // The Files page: 24 dp each side (MainActivity Page), then MacRow's own 20 dp each side in a
    // card. The Fold cover is 360 dp wide and the largest font scale is 2.
    private val longName = "Vacation photos and videos from the whole trip, final final copy (1).zip"

    @Test
    fun aTransferAskingForItsPinKeepsSendAndCancelWhole() {
        var naturalCancel = 0f
        withNodes(content = { Box(Modifier.width(312.dp)) { LocalSendButton("Cancel") {} } }) { nodes, _ ->
            naturalCancel = buttons(nodes).single { it.first == "Cancel" }.second.width
        }
        val core = core()
        @Suppress("UNCHECKED_CAST")
        val history = core.localSend.read("history") as MutableList<LsTransfer>
        history.add(
            LsTransfer(
                id = "t1", incoming = false, peer = "Pixel", ip = "192.168.1.20",
                names = listOf(longName), files = 1, total = 1234567, done = 123, state = "running",
            ),
        )
        @Suppress("UNCHECKED_CAST")
        val again = core.localSend.read("again") as MutableMap<String, Any?>
        again["t1"] = null // asksPin: only its key is read

        withNodes(content = { LocalSendCards(core, 0) }, check = { nodes, width ->
            assertButtonsInside(nodes, width, "Send", "Cancel")
            val cancel = buttons(nodes).single { it.first == "Cancel" }.second
            assertTrue(
                "Cancel is squeezed to ${cancel.width} dp; its label needs $naturalCancel dp, so it is clipped",
                cancel.width >= naturalCancel - 0.5f,
            )
        })
    }

    private fun buttons(nodes: List<SemanticsNode>): List<Pair<String, Rect>> {
        val buttons = nodes.filter { it.config.getOrNull(SemanticsProperties.Role) == Role.Button }
        assertTrue("no buttons were laid out", buttons.isNotEmpty())
        return buttons.mapNotNull { b ->
            val text = b.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }
                ?: b.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ")
            text?.let { it to b.boundsInRoot }
        }
    }

    private fun assertButtonsInside(nodes: List<SemanticsNode>, width: Int, vararg labels: String) {
        val found = buttons(nodes)
        for (label in labels) {
            val rect = found.firstOrNull { it.first == label }?.second
            assertTrue("no $label button in ${found.map { it.first }}", rect != null)
            assertTrue("$label starts left of the screen: $rect", rect!!.left >= -0.5f)
            assertTrue("$label runs off the right edge: $rect, screen width $width", rect.right <= width + 0.5f)
        }
    }

    private fun withNodes(
        width: Int = 360,
        height: Int = 1600,
        fontScale: Float = 2f,
        content: @Composable () -> Unit,
        check: (List<SemanticsNode>, Int) -> Unit,
    ) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply {
                setContent {
                    CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                        Column(Modifier.fillMaxSize().padding(horizontal = 24.dp)) { content() }
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, width, height)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val nodes = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                nodes += node
                node.children.forEach(::collect)
            }
            collect(root)
            check(nodes, width)
        }
    }
}
