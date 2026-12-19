// TwinDesk — GPL-3.0, see LICENSE.
// Issue #290: page and group titles are headings, so TalkBack can move by heading.
package com.twindesk.android

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class PageHeadingsTest {
    @OptIn(InternalComposeUiApi::class)
    @Test fun pageAndGroupTitlesAreHeadings() {
        // The empty group carries an action, so its title row is still drawn: an unconditional
        // heading() there would add an empty heading node.
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply {
                setContent {
                    Theme {
                        Column(Modifier.fillMaxSize()) {
                            PageHead("Connection", "", master = true, onMaster = {})
                            SettingsGroup("Network") { SettingsRow("Wi-Fi", first = true) {} }
                            SettingsGroup("", action = { Text("Clear") }) { SettingsRow("Other", first = true) {} }
                        }
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            val main = shadowOf(Looper.getMainLooper())
            main.idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 800, 1000)
            roots(compose).forEach { it.measureAndLayoutForTest() }
            main.idle()

            val nodes = nodes(compose)
            val headings = nodes.filter { it.config.contains(SemanticsProperties.Heading) }
            for (title in listOf("Connection", "Network")) {
                assertTrue(
                    "'$title' is not a heading: " + headings.map { text(it) },
                    headings.any { text(it) == title },
                )
            }
            assertEquals("heading nodes: " + headings.map { text(it) }, 2, headings.size)
            val switch = nodes.first { it.config.contains(SemanticsProperties.ToggleableState) }
            assertEquals(
                "Connection",
                switch.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" "),
            )
        }
    }

    private fun roots(view: View): Sequence<ViewRootForTest> = sequence {
        if (view is ViewRootForTest) yield(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) yieldAll(roots(view.getChildAt(index)))
    }

    private fun nodes(view: View): List<SemanticsNode> =
        roots(view).flatMap { descendants(it.semanticsOwner.rootSemanticsNode) }.toList()

    private fun descendants(node: SemanticsNode): Sequence<SemanticsNode> =
        sequenceOf(node) + node.children.asSequence().flatMap(::descendants)

    private fun text(node: SemanticsNode) =
        node.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()
}
