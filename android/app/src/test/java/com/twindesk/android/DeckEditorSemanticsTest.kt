// TwinDesk — GPL-3.0, see LICENSE.
// Issue #269: every control in the Deck editor reaches 48 × 48 dp for the touch and carries a
// spoken name for TalkBack, including the icon-only ones in the tile editor.
package com.twindesk.android

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class DeckEditorSemanticsTest {
    @OptIn(InternalComposeUiApi::class)
    @Test fun deckEditorControlsAreBigEnoughAndNamed() {
        val core = core(RuntimeEnvironment.getApplication())
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject("""
            {"platform":"mac","layout":{"swipe":{"pages":true,"spaces":true},
             "spaces":[
              {"id":"s1","name":"First","pages":[{"id":"p1","name":"Page one","cols":4,"rows":4,"tiles":[
                 {"id":"t1","x":0,"y":0,"w":1,"h":1,"label":"Saved fixture tile","color":"#0a84ff","action":{"k":"none"}},
                 {"id":"t2","x":1,"y":0,"w":1,"h":1,"label":"Mixer","color":"#30b94d","action":{"k":"none"}}]}]},
              {"id":"s2","name":"Second","pages":[{"id":"p2","name":"Page two","cols":2,"rows":2,"tiles":[]}]}
             ]}}
        """))
        shadowOf(Looper.getMainLooper()).idle()

        withOwnRecomposer { frame ->
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val compose = ComposeView(activity).apply {
                    setContent { Theme { Column(Modifier.fillMaxSize()) { DeckEditor(core, core.deck) } } }
                }
                activity.setContentView(compose)
                fun layout() {
                    frame(16)
                    compose.measure(
                        View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
                    )
                    compose.layout(0, 0, 800, 1000)
                    roots(compose).forEach { it.measureAndLayoutForTest() }
                    frame(16)
                }
                repeat(3) { layout() }

                val findings = mutableListOf<String>()
                val controls = nodes(compose)
                findings += check("Deck editor", controls)

                val tile = controls.first { hasText(it, "Saved fixture tile") && it.config.getOrNull(SemanticsActions.OnClick) != null }
                assertTrue("the tile opens its editor", tile.config[SemanticsActions.OnClick].action?.invoke() == true)
                for (attempt in 1..5) {
                    frame(40)
                    if (ShadowDialog.getLatestDialog()?.isShowing == true) break
                }
                val dialog = checkNotNull(ShadowDialog.getLatestDialog()) { "the tile editor did not open" }
                assertTrue("the tile editor is showing", dialog.isShowing)
                val editor = checkNotNull(dialog.window).decorView
                repeat(3) {
                    editor.forceLayout()
                    editor.measure(
                        View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
                    )
                    editor.layout(0, 0, 800, 1000)
                    frame(16)
                }
                val editorNodes = nodes(editor)
                assertTrue("the tile editor has controls", editorNodes.any { it.config.contains(SemanticsActions.OnClick) })
                findings += check("Tile editor", editorNodes)
                assertTrue("controls TalkBack cannot use:\n" + findings.joinToString("\n"), findings.isEmpty())
            }
        }
    }

    // A control is judged as TalkBack gets it: it must have a spoken name and, when it is drawn
    // in view, at least 48 × 48 dp of touch area. A node scrolled out of view has empty bounds.
    private fun check(where: String, nodes: List<SemanticsNode>): List<String> {
        val out = mutableListOf<String>()
        for (node in nodes) {
            val cfg = node.config
            @Suppress("DEPRECATION")
            if (cfg.getOrNull(SemanticsProperties.InvisibleToUser) != null) continue
            val clickable = cfg.contains(SemanticsActions.OnClick)
            val toggleable = cfg.contains(SemanticsProperties.ToggleableState)
            val expandable = cfg.contains(SemanticsActions.Expand) || cfg.contains(SemanticsActions.Collapse)
            val role = cfg.getOrNull(SemanticsProperties.Role)
            if (!clickable && !toggleable && role != Role.Tab && !expandable) continue
            val name = (cfg.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
                cfg.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }).joinToString(" ")
            val label = name.ifBlank { "<no name>" }
            if (name.none { it.isLetterOrDigit() }) out += "[name] $where: $label has no spoken name"
            val bounds = node.touchBoundsInRoot
            if (bounds.width > 0f && bounds.height > 0f && (bounds.width < 48f || bounds.height < 48f))
                out += "[size] $where: $label is ${bounds.width.toInt()}x${bounds.height.toInt()} dp, under 48dp"
        }
        return out
    }

    private fun roots(view: View): Sequence<ViewRootForTest> = sequence {
        if (view is ViewRootForTest) yield(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) yieldAll(roots(view.getChildAt(index)))
    }

    private fun nodes(view: View): List<SemanticsNode> =
        roots(view).flatMap { descendants(it.semanticsOwner.rootSemanticsNode) }.toList()

    private fun descendants(node: SemanticsNode): Sequence<SemanticsNode> =
        sequenceOf(node) + node.children.asSequence().flatMap(::descendants)

    private fun hasText(node: SemanticsNode, text: String) =
        node.config.getOrNull(SemanticsProperties.Text)?.any { it.text == text } == true ||
            node.config.getOrNull(SemanticsProperties.ContentDescription)?.contains(text) == true
}
