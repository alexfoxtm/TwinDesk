// TwinDesk — GPL-3.0, see LICENSE.
// Every control on every main page, as TalkBack gets it: the merged semantics tree of the real
// App shell is walked for each page, and each clickable (or toggleable, tab, expandable) node must
// have a spoken name (text or content description that is not a bare glyph), the role and state
// its kind needs, and a touch target of at least 48dp. At font scale 2.0 the text of a control
// must not be cut off. The list of what it found before the fixes is in receipt.md.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, qualifiers = "w360dp-h800dp-mdpi", shadows = [ShadowEnvironmentManager::class])
class PageSemanticsTest {
    @Test fun everyControlOnEveryMainPageIsNamedRoledStatefulAndBigEnough() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            val findings = mutableListOf<String>()
            for (tab in Tab.entries) for (connected in listOf(false, true)) {
                if (!connected && tab in setOf(Tab.Overview, Tab.Deck)) continue
                findings += page(core, tab, connected)
            }
            findings += page(core, Tab.Overview, connected = true, click = "Edit")
            assertTrue("controls TalkBack cannot use:\n" + findings.joinToString("\n"), findings.isEmpty())
        }
    }

    // The same pages with the largest system text: a control's own words must not be cut off.
    @Test fun everyControlKeepsItsTextAtFontScaleTwo() {
        withCore { core ->
            SetupCheck.skip(core.ctx, core)
            val findings = mutableListOf<String>()
            for (tab in Tab.entries) for (connected in listOf(false, true)) {
                if (!connected && tab in setOf(Tab.Overview, Tab.Deck)) continue
                findings += page(core, tab, connected, fontScale = 2f)
            }
            findings += page(core, Tab.Overview, connected = true, fontScale = 2f, click = "Edit")
            assertTrue("text cut off at font scale 2.0:\n" + findings.joinToString("\n"), findings.isEmpty())
        }
    }

    private fun page(core: Core, tab: Tab, connected: Boolean, fontScale: Float = 1f, click: String? = null): List<String> {
        if (connected) {
            core.link.write("host", Host("fixture", "Fixture Mac", "mac", "192.0.2.1", 47800, "fixture-pin", "fixture-token", 0))
            core.link.write("state", "connected")
            @Suppress("UNCHECKED_CAST")
            (core.deck.read("offered\$delegate") as androidx.compose.runtime.MutableState<Boolean>).value = true
        } else {
            core.link.write("host", null)
            core.link.write("state", "idle")
        }
        val findings = mutableListOf<String>()
        withApp(core, tab.name, fontScale, click) { nodes ->
            for (node in nodes) findings += check(tab.name, node, fontScale)
            findings += overlaps(tab.name, nodes)
        }
        return findings
    }

    // Two controls whose touch areas mostly cover each other: neither is inside the other, so a
    // tap at the shared edge is ambiguous. A button inside a clickable row is nested, not this,
    // and the few pixels Material's segmented buttons share are not a whole target.
    private fun overlaps(page: String, nodes: List<SemanticsNode>): List<String> {
        val controls = nodes.filter { n ->
            n.config.contains(SemanticsActions.OnClick) &&
                !n.config.contains(SemanticsProperties.InvisibleToUser) &&
                n.touchBoundsInRoot.width > 0f && n.touchBoundsInRoot.height > 0f
        }
        val out = mutableListOf<String>()
        for (i in controls.indices) for (j in i + 1 until controls.size) {
            val a = controls[i].touchBoundsInRoot
            val b = controls[j].touchBoundsInRoot
            if (!a.overlaps(b) || contains(a, b) || contains(b, a)) continue
            val shared = (minOf(a.right, b.right) - maxOf(a.left, b.left)) * (minOf(a.bottom, b.bottom) - maxOf(a.top, b.top))
            if (shared < 0.25f * minOf(a.width * a.height, b.width * b.height)) continue
            out += "[overlap] $page: ${name(controls[i])} and ${name(controls[j])} overlap"
        }
        return out
    }

    private fun contains(a: androidx.compose.ui.geometry.Rect, b: androidx.compose.ui.geometry.Rect) =
        a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= b.bottom

    private fun name(node: SemanticsNode): String {
        val cfg = node.config
        return ((cfg.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
            cfg.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }).joinToString(" ")).ifBlank { "<no name>" }
    }

    private fun check(page: String, node: SemanticsNode, fontScale: Float): List<String> {
        val cfg = node.config
        val role = cfg.getOrNull(SemanticsProperties.Role)
        val clickable = cfg.contains(SemanticsActions.OnClick)
        val toggleable = cfg.contains(SemanticsProperties.ToggleableState)
        val expandable = cfg.contains(SemanticsActions.Expand) || cfg.contains(SemanticsActions.Collapse)
        val textField = cfg.contains(SemanticsProperties.EditableText) || cfg.contains(SemanticsActions.SetText)
        // The framework's own "not a stop for a screen reader" mark (Modifier.invisibleToUser).
        if (cfg.contains(SemanticsProperties.InvisibleToUser)) return emptyList()
        if (!clickable && !toggleable && role != Role.Tab && !expandable) return emptyList()
        val descs = cfg.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
        val texts = cfg.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        val name = (descs + texts).joinToString(" ")
        val where = "$page: ${name.ifBlank { "<no name>" }} (role=$role)"
        val out = mutableListOf<String>()
        if (name.none { it.isLetterOrDigit() }) out += "[name] $where has no spoken name"
        if (toggleable && role !in setOf(Role.Switch, Role.Checkbox, Role.RadioButton)) out += "[role] $where is a toggle without a switch role"
        if (clickable && role == null && !toggleable && !textField) out += "[role] $where is clickable without a role"
        if (role == Role.Tab && !cfg.contains(SemanticsProperties.Selected)) out += "[role] $where is a tab without its selected state"
        if (expandable && role == null) out += "[role] $where expands without a role"
        // A node scrolled out of view has empty clipped touch bounds: it is not judged here.
        val bounds = node.touchBoundsInRoot
        if (bounds.width > 0f && bounds.height > 0f && (bounds.width < 48 || bounds.height < 48))
            out += "[size] $where is ${bounds.width.toInt()}x${bounds.height.toInt()}dp, under 48dp"
        if (fontScale > 1f && clickable) {
            val action = cfg.getOrNull(SemanticsActions.GetTextLayoutResult)?.action
            if (action != null) {
                val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
                action.invoke(results)
                // Robolectric's stand-in font has no real glyph widths, so a width overflow says
                // nothing; a height overflow does: the line does not fit the box it was given.
                for (r in results) if (r.didOverflowHeight) out += "[clip] $where cuts off \"${r.layoutInput.text}\" at font scale $fontScale (${r.size.height} of ${r.layoutInput.constraints.maxHeight}px, ${r.lineCount} lines)"
            }
        }
        return out
    }

    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    private fun withApp(core: Core, tab: String, fontScale: Float, click: String? = null, check: (List<SemanticsNode>) -> Unit) {
        MainActivity.openTab.value = tab
        val frames = androidx.compose.runtime.BroadcastFrameClock()
        val main = shadowOf(Looper.getMainLooper())
        val factory = androidx.compose.ui.platform.WindowRecomposerFactory {
            it.createLifecycleAwareWindowRecomposer(kotlinx.coroutines.Dispatchers.Main.immediate + frames)
        }
        androidx.compose.ui.platform.WindowRecomposerPolicy.withFactory(factory) {
            Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
                val activity = controller.get()
                val compose = ComposeView(activity).apply {
                    setContent {
                        val density = LocalDensity.current
                        CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                            Theme { App(core, 0, mutableStateOf(0)) }
                        }
                    }
                }
                activity.setContentView(compose)
                controller.visible()
                compose.createComposition()
                val root = compose.getChildAt(0) as ViewRootForTest
                fun frame() {
                    androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
                    main.idleFor(java.time.Duration.ofMillis(16))
                    frames.sendFrame(android.os.SystemClock.uptimeMillis() * 1_000_000L)
                    main.idle()
                    compose.measure(
                        View.MeasureSpec.makeMeasureSpec(360, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.EXACTLY),
                    )
                    compose.layout(0, 0, 360, 6000)
                    root.measureAndLayoutForTest()
                }
                fun nodes(): List<SemanticsNode> {
                    val all = mutableListOf<SemanticsNode>()
                    fun collect(node: SemanticsNode) {
                        all += node
                        node.children.forEach(::collect)
                    }
                    collect(root.semanticsOwner.rootSemanticsNode)
                    return all
                }
                frame()
                if (click != null) {
                    // Open a page's own editor: what it shows only then is checked too. Try each node
                    // with that text, fresh after every try, until the editor it opens shows Done.
                    var opened = false
                    val tried = mutableSetOf<Int>()
                    while (!opened) {
                        val candidate = nodes().firstOrNull { n ->
                            n.id !in tried &&
                                n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == click } == true &&
                                n.config.contains(SemanticsActions.OnClick)
                        } ?: break
                        tried += candidate.id
                        candidate.config.get(SemanticsActions.OnClick).action?.invoke()
                        frame()
                        opened = nodes().any { n -> n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == "Done" } == true }
                    }
                    assertTrue("the $click editor did not open", opened)
                }
                check(nodes())
            }
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        instance.set(null, core)
        try {
            block(core)
        } finally {
            instance.set(null, null)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }
}
