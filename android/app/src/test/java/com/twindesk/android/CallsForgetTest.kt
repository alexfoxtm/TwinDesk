// TwinDesk — GPL-3.0, see LICENSE.
// Issue #271: Calls › Forget asks first. The row only opens the confirmation, and the Bluetooth
// pairing is forgotten from the dialog's destructive action alone; Cancel keeps it. The
// regression guarded here is a Forget row that forgets on its first tap again.
package com.twindesk.android

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import java.time.Duration
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class CallsForgetTest {
    @Test
    fun forgetAsksBeforeItForgets() {
        var forgotten = 0
        withNodes({ CallsForgetRow("Mac-Studio") { forgotten++ } }) { rows ->
            assertEquals("nothing is forgotten at first", 0, forgotten)
            click(rows, "Forget")
            assertEquals("the row's Forget only asks", 0, forgotten)
            assertTrue("the confirmation is shown", dialogNodes().any { texts(it).contains("Forget") })
            click(dialogNodes(), "Cancel")
            assertEquals("Cancel keeps the pairing", 0, forgotten)
            click(rows, "Forget")
            click(dialogNodes(), "Forget")
            assertEquals("the dialog's Forget forgets, once", 1, forgotten)
        }
    }

    private fun texts(node: SemanticsNode): List<String> =
        if (node.config.contains(SemanticsProperties.Text)) node.config[SemanticsProperties.Text].map { it.text } else emptyList()

    // The one node with this text that also has a click action.
    private fun click(nodes: List<SemanticsNode>, text: String) {
        val node = nodes.first { texts(it).contains(text) && it.config.contains(SemanticsActions.OnClick) }
        node.config[SemanticsActions.OnClick].action?.invoke()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
    }

    // The dialog is its own window: its Compose content is read from the dialog's decor view.
    private fun dialogNodes(): List<SemanticsNode> {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        val dialog = checkNotNull(ShadowDialog.getLatestDialog()) { "no dialog is shown" }
        val decor = checkNotNull(dialog.window).decorView
        repeat(2) {
            shadowOf(Looper.getMainLooper()).idle()
            decor.forceLayout()
            decor.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            decor.layout(0, 0, 800, 1000)
        }
        val root = checkNotNull(rootForTest(decor)) { "the dialog has no Compose root" }
        return nodes(root.semanticsOwner.rootSemanticsNode)
    }

    private fun rootForTest(view: View): ViewRootForTest? {
        if (view is ViewRootForTest) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) rootForTest(view.getChildAt(i))?.let { return it }
        return null
    }

    private fun nodes(root: SemanticsNode): List<SemanticsNode> {
        val out = mutableListOf<SemanticsNode>()
        fun collect(node: SemanticsNode) {
            out += node
            node.children.forEach(::collect)
        }
        collect(root)
        return out
    }

    private fun withNodes(content: @Composable () -> Unit, check: (List<SemanticsNode>) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply { setContent { content() } }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 800, 1000)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            try {
                check(nodes(root))
            } finally {
                // Dismiss anything the test opened before the next test's composition.
                compose.disposeComposition()
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            }
        }
    }
}
