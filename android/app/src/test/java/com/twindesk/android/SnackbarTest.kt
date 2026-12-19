// TwinDesk — GPL-3.0, see LICENSE.
// Issue #272: in-app feedback while TwinDesk is in front is a Material 3 Snackbar from the shell's
// one host, not a Toast. The regression guarded here is a helper that falls back to a Toast, or
// one that needs a host to be present.
package com.twindesk.android

import android.os.Looper
import android.view.View
import java.time.Duration
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class SnackbarTest {
    @Test
    fun theHelperShowsASnackbarInTheHostAndNoToast() {
        var retried = 0
        withContent({
            val host = remember { SnackbarHostState() }
            CompositionLocalProvider(LocalSnackbarHostState provides host) {
                Box {
                    SnackbarHost(host)
                    val snack = rememberSnack()
                    TextButton(onClick = { snack.show("No computer found nearby", "Retry") { retried++ } }) { Text("Link") }
                }
            }
        }) { now ->
            click(now(), "Link")
            val after = now()
            assertTrue("the message is in the host: ${texts(after)}", texts(after).contains("No computer found nearby"))
            assertEquals("the action has not run yet", 0, retried)
            click(after, "Retry")
            now()
            assertEquals("the action runs when clicked", 1, retried)
            assertEquals("no Toast is shown", 0, ShadowToast.shownToastCount())
        }
    }

    @Test
    fun withoutAHostTheHelperDropsTheMessageInsteadOfFallingBackToAToast() {
        withContent({
            val snack = rememberSnack()
            TextButton(onClick = { snack.show("No host here") }) { Text("Link") }
        }) { now ->
            click(now(), "Link")
            val after = now()
            assertFalse("nothing is shown: ${texts(after)}", texts(after).contains("No host here"))
            assertEquals("no Toast fallback", 0, ShadowToast.shownToastCount())
        }
    }

    private fun texts(nodes: List<SemanticsNode>): List<String> = nodes.flatMap { node ->
        if (node.config.contains(SemanticsProperties.Text)) node.config[SemanticsProperties.Text].map { it.text } else emptyList()
    }

    private fun click(nodes: List<SemanticsNode>, text: String) {
        val node = nodes.firstOrNull { texts(listOf(it)).contains(text) && it.config.contains(SemanticsActions.OnClick) }
            ?: error("no clickable \"$text\" in ${nodes.map { texts(listOf(it)) to it.config.contains(SemanticsActions.OnClick) }}")
        node.config[SemanticsActions.OnClick].action?.invoke()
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

    private fun withContent(content: @Composable () -> Unit, check: (now: () -> List<SemanticsNode>) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply { setContent { content() } }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            layout(compose)
            // A snackbar arrives through a coroutine and an animation, so every read idles the
            // looper and lays the view out again before it collects the semantics.
            val now = {
                repeat(5) {
                    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(300))
                    layout(compose)
                }
                nodes((compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode)
            }
            try {
                check(now)
            } finally {
                // Let anything the test opened settle before the next test's composition.
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            }
        }
    }

    private fun layout(compose: ComposeView) {
        compose.measure(
            View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
        )
        compose.layout(0, 0, 800, 1000)
    }
}
