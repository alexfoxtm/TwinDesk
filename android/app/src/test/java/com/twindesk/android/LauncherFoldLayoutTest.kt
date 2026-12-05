// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.WindowRecomposerFactory
import androidx.compose.ui.platform.WindowRecomposerPolicy
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowInfoTrackerDecorator
import androidx.window.layout.WindowLayoutInfo
import java.time.Duration
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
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
@Config(sdk = [35], shadows = [TestEnvironmentShadow::class], qualifiers = "sw750dp-w900dp-h750dp-land-mdpi")
class LauncherFoldLayoutTest {
    private val frames = BroadcastFrameClock()

    @OptIn(InternalComposeUiApi::class)
    @Test fun launcherKeepsDeckDraftAndBackHistoryFromTabletopToBookToFlat() {
        val context = RuntimeEnvironment.getApplication()
        val core = core(context)
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        Core::class.java.getDeclaredField("started").apply { isAccessible = true }.set(core, true)
        Link::class.java.getDeclaredField("host").apply { isAccessible = true }
            .set(core.link, Host("fixture-mac", "Fixture Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0))
        Link::class.java.getDeclaredField("state").apply { isAccessible = true }.set(core.link, "connected")
        core.store.setFlag("adb.noAsk", true)
        SetupCheck.skip(context, core)
        core.deck.onMessage(Proto.T.DECK_OFFER, JSONObject())
        core.deck.onMessage(Proto.T.DECK_LAYOUT, JSONObject("""
            {"platform":"mac","layout":{"spaces":[{"id":"s","pages":[{"id":"p","name":"Fixture",
            "cols":2,"rows":2,"tiles":[{"id":"t","x":0,"y":0,"w":1,"h":1,
            "label":"Saved fixture tile","color":"#0a84ff","action":{"k":"none"}}]}]}]}}
        """))
        val poses = MutableStateFlow(pose(book = false))
        WindowInfoTracker.overrideDecorator(object : WindowInfoTrackerDecorator {
            override fun decorate(tracker: WindowInfoTracker) = object : WindowInfoTracker by tracker {
                override fun windowLayoutInfo(activity: Activity) = poses
            }
        })
        instance.set(null, core)
        try {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setClass(context, MainActivity::class.java)
            // A test-owned frame clock keeps recomposition independent of other Compose fixtures.
            val factory = WindowRecomposerFactory { view ->
                view.createLifecycleAwareWindowRecomposer(Dispatchers.Main.immediate + frames)
            }
            WindowRecomposerPolicy.withFactory(factory) {
                Robolectric.buildActivity(MainActivity::class.java, intent).setup().use { controller ->
                    val launcher = controller.get()
                    val content = launcher.window.decorView
                    settle(content)
                    click(content, "More")
                    settle(content)
                    click(content, "Deck")
                    settle(content)
                    val scroll = nodes(content).first { it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null }
                    assertTrue(scroll.config[SemanticsActions.ScrollBy].action!!.invoke(0f, 800f))
                    settle(content)
                    click(content, "Saved fixture tile")
                    settle(content)
                    val editor = checkNotNull(ShadowDialog.getLatestDialog()).window!!.decorView
                    settle(content, editor)
                    fun label(root: View) = nodes(root).single {
                        it.config.getOrNull(SemanticsProperties.EditableText)?.text in
                            listOf("Saved fixture tile", "Unsaved fixture draft")
                    }
                    assertTrue(label(editor).config[SemanticsActions.SetText].action!!.invoke(AnnotatedString("Unsaved fixture draft")))
                    settle(content, editor)
                    assertEquals("Unsaved fixture draft", label(editor).config[SemanticsProperties.EditableText].text)

                    val book = Configuration(launcher.resources.configuration).apply {
                        orientation = Configuration.ORIENTATION_PORTRAIT
                        screenWidthDp = 720
                        screenHeightDp = 900
                        smallestScreenWidthDp = 720
                    }
                    controller.configurationChange(book)
                    poses.value = pose(book = true)
                    settle(controller.get().window.decorView, editor)

                    assertSame("The launcher's rotation must keep its Deck composition", launcher, controller.get())
                    assertEquals(Configuration.ORIENTATION_PORTRAIT, launcher.resources.configuration.orientation)
                    val dialog = checkNotNull(ShadowDialog.getLatestDialog())
                    assertTrue(dialog.isShowing)
                    val currentEditor = dialog.window!!.decorView
                    assertSame(editor, currentEditor)
                    assertEquals("Unsaved fixture draft", label(currentEditor).config[SemanticsProperties.EditableText].text)
                    poses.value = WindowLayoutInfo(emptyList())
                    settle(content, currentEditor)
                    assertEquals("Unsaved fixture draft", label(currentEditor).config[SemanticsProperties.EditableText].text)
                    click(currentEditor, "Cancel")
                    settle(content)
                    launcher.onBackPressedDispatcher.onBackPressed()
                    settle(content)
                    assertTrue("Back on the flat inner window must keep the launcher open", !launcher.isFinishing)
                    assertTrue(nodes(content).any { hasText(it, "Deck") && it.config.getOrNull(SemanticsActions.OnClick) != null })
                    assertTrue(nodes(content).none { hasText(it, "Open Deck") })
                }
            }
        } finally {
            WindowInfoTracker.reset()
            instance.set(null, null)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
        }
    }

    private fun pose(book: Boolean) = WindowLayoutInfo(listOf(object : FoldingFeature {
        override val bounds = if (book) Rect(350, 0, 370, 900) else Rect(0, 362, 900, 382)
        override val orientation = if (book) FoldingFeature.Orientation.VERTICAL else FoldingFeature.Orientation.HORIZONTAL
        override val state = FoldingFeature.State.HALF_OPENED
        override val isSeparating = true
        override val occlusionType = FoldingFeature.OcclusionType.FULL
    }))

    private fun settle(vararg windows: View) {
        val main = shadowOf(Looper.getMainLooper())
        repeat(5) {
            Snapshot.sendApplyNotifications()
            main.idleFor(Duration.ofMillis(40))
            frames.sendFrame(SystemClock.uptimeMillis() * 1_000_000L)
            main.idle()
            for (window in windows) roots(window).forEach { it.measureAndLayoutForTest() }
        }
    }

    private fun roots(view: View): Sequence<ViewRootForTest> = sequence {
        if (view is ViewRootForTest) yield(view)
        if (view is ViewGroup) for (index in 0 until view.childCount) yieldAll(roots(view.getChildAt(index)))
    }

    private fun nodes(view: View) = roots(view).flatMap { descendants(it.semanticsOwner.rootSemanticsNode) }

    private fun descendants(node: SemanticsNode): Sequence<SemanticsNode> =
        sequenceOf(node) + node.children.asSequence().flatMap(::descendants)

    private fun hasText(node: SemanticsNode, text: String) =
        node.config.getOrNull(SemanticsProperties.Text)?.any { it.text == text } == true ||
            node.config.getOrNull(SemanticsProperties.ContentDescription)?.contains(text) == true

    private fun click(view: View, text: String) {
        val action = nodes(view).filter { hasText(it, text) }
            .mapNotNull { it.config.getOrNull(SemanticsActions.OnClick)?.action }
            .firstOrNull()
        assertTrue("Click target missing or rejected: $text. Semantic text: " +
            nodes(view).mapNotNull { it.config.getOrNull(SemanticsProperties.Text) }.toList(), action?.invoke() == true)
    }
}
