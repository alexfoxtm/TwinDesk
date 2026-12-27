// TwinDesk — GPL-3.0, see LICENSE.
// Issue #268: the Appearance accent swatches and the Language rows are radio buttons for TalkBack,
// each with a spoken name, a selected state and a 48 dp touch area, inside a selectable group; the
// arrangement picker's step buttons also have a 48 dp touch area. The visible swatch circle and the
// drawn step circle may stay smaller.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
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
class GeneralSettingsSemanticsTest {
    @Test
    fun everyAccentSwatchIsANamedRadioButtonWithA48DpTouchArea() {
        withNodes({ Theme { AppearanceCard() } }) { nodes ->
            val radios = nodes.filter(::isRadio)
            assertEquals("System and each accent have one radio", 1 + Look.ACCENTS.size, radios.size)
            for (node in radios) checkRadio("swatch", node)
            assertEquals("exactly one accent is selected", 1, radios.count(::isSelected))
            assertTrue("the swatches form a selectable group", nodes.any { it.config.contains(SemanticsProperties.SelectableGroup) })
        }
    }

    @Test
    fun narrowAppearanceShowsEveryAccentWithoutHorizontalScrolling() {
        withNodes({ Theme { AppearanceCard() } }, width = 310) { nodes ->
            val radios = nodes.filter(::isRadio)
            assertEquals(1 + Look.ACCENTS.size, radios.size)
            for (radio in radios) {
                val bounds = radio.boundsInRoot
                assertTrue("clipped swatch at $bounds", bounds.width >= 48f && bounds.height >= 48f && bounds.right <= 310f)
            }
        }
    }

    @Test
    fun everyLanguageRowIsANamedRadioButtonWithA48DpTouchArea() {
        withCore { core ->
            withNodes({ Theme { LanguageCard(core) } }) { nodes ->
                val radios = nodes.filter(::isRadio)
                assertEquals("each language has one radio", I18n.LANGUAGES.size, radios.size)
                for (node in radios) checkRadio("language row", node)
                assertEquals("exactly one language is selected", 1, radios.count(::isSelected))
                assertTrue("the languages form a selectable group", nodes.any { it.config.contains(SemanticsProperties.SelectableGroup) })
            }
        }
    }

    @Test
    fun arrangementStepsHaveA48DpTouchArea() {
        withNodes({
            Column {
                Step("−", true) {}
                Step("+", false) {}
            }
        }) { nodes ->
            val steps = nodes.filter { it.config.contains(SemanticsActions.OnClick) }
            assertEquals("one node for each step", 2, steps.size)
            for (node in steps) {
                val bounds = node.touchBoundsInRoot
                assertTrue("a step is ${bounds.width}x${bounds.height}dp, under 48dp", bounds.width >= 48f && bounds.height >= 48f)
            }
        }
    }

    private fun isRadio(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.Role) == Role.RadioButton

    private fun isSelected(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.Selected) == true

    private fun checkRadio(kind: String, node: SemanticsNode) {
        val name = node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
            node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        assertTrue("$kind has no spoken name", name.any { text -> text.any { it.isLetterOrDigit() } })
        assertTrue("$kind has no selected state", node.config.contains(SemanticsProperties.Selected))
        val bounds = node.touchBoundsInRoot
        assertTrue("$kind is ${bounds.width}x${bounds.height}dp, under 48dp", bounds.width >= 48f && bounds.height >= 48f)
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        try {
            block(core)
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    private fun withNodes(content: @Composable () -> Unit, width: Int = 800, check: (List<SemanticsNode>) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply { setContent { content() } }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, width, 1000)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val nodes = mutableListOf<SemanticsNode>()
            fun collect(node: SemanticsNode) {
                nodes += node
                node.children.forEach(::collect)
            }
            collect(root)
            check(nodes)
        }
    }
}
