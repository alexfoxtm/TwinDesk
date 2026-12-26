// TwinDesk — GPL-3.0, see LICENSE.
// The compact rule of DESIGN.md (section 5) on a 360 dp phone: a row's controls stay beside its text at
// the normal text size and go under it at the largest one, when a word of the text would no longer fit.
// Two buttons take two lines and keep their labels, and a pill of two choices becomes a list.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w360dp-h800dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text widths, as on the device
class LargeTextRowsTest {
    // Reuse the window within one test, with a fresh composition for each measurement.
    private val controller by lazy { Robolectric.buildActivity(ComponentActivity::class.java).setup() }

    @After fun closeWindow() = controller.close()

    private class Line(val box: Rect, val layout: TextLayoutResult) {
        // A line left out, or an ellipsis. Not the width: that differs by a rounded pixel in a centred label.
        val cut get() = layout.didOverflowHeight || (0 until layout.lineCount).any { layout.isLineEllipsized(it) }
    }

    @Test
    fun aButtonGoesUnderTheTextItWouldSqueeze() {
        val rows: List<@Composable () -> Unit> = listOf(
            { SettingsRow("Verbindungsdiagnose", first = true) { Button(onClick = {}) { Text("Anzeigen", maxLines = 1) } } },
            { MacRow("Verbindungsdiagnose", first = true) { Button(onClick = {}) { Text("Anzeigen", maxLines = 1) } } },
        )
        for (row in rows) {
            texts(1f, row) { t -> assertTrue("beside at the normal size", t("Anzeigen").box.left > t("Verbindungsdiagnose").box.right && t("Anzeigen").box.top < t("Verbindungsdiagnose").box.bottom) }
            texts(2f, row) { t ->
                assertTrue("under at the largest size", t("Anzeigen").box.top >= t("Verbindungsdiagnose").box.bottom)
                assertEquals("the word is whole", 1, t("Verbindungsdiagnose").layout.lineCount)
            }
        }
    }

    @Test
    fun twoButtonsTakeTwoLinesAndKeepTheirLabels() {
        val row: @Composable () -> Unit = { MacRow("Kabelloses Debugging", first = true) { for (b in listOf("Einschalten", "Anleitung")) Button(onClick = {}) { Text(b, maxLines = 1) } } }
        texts(1f, row) { t -> assertEquals("on one line at the normal size", t("Einschalten").box.top, t("Anleitung").box.top, 0.5f) }
        texts(2f, row) { t ->
            assertTrue(t("Anleitung").box.top >= t("Einschalten").box.bottom)
            for (b in listOf("Einschalten", "Anleitung")) assertTrue("$b is cut", !t(b).cut)
        }
    }

    @Test
    fun twoChoicesBecomeAListBeforeAWordBreaks() {
        val block = "Список заблокированных"
        val allow = "Список разрешённых"
        val pill: @Composable () -> Unit = { Choice(listOf("block" to block, "allow" to allow), "block") {} }
        texts(1f, pill) { t -> assertTrue("beside at the normal size", t(allow).box.left >= t(block).box.right) }
        for (scale in listOf(1.3f, 2f)) texts(scale, pill) { t ->
            assertTrue("one under the other at $scale", t(allow).box.top >= t(block).box.bottom)
            for (label in listOf(block, allow)) {
                val l = t(label).layout
                for (i in 1 until l.lineCount) assertEquals("$label breaks inside a word at $scale", ' ', label[l.getLineStart(i) - 1])
            }
        }
    }

    // Hebrew: the text starts on the right and the button is on the left, beside it or under it.
    @Test
    fun aRowIsMirroredInARightToLeftLanguage() {
        val row: @Composable () -> Unit = {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                MacRow("Verbindungsdiagnose", first = true) { Button(onClick = {}) { Text("Anzeigen", maxLines = 1) } }
            }
        }
        texts(1f, row) { t -> assertTrue("beside", t("Anzeigen").box.right < t("Verbindungsdiagnose").box.left) }
        texts(2f, row) { t ->
            assertTrue("under", t("Anzeigen").box.top >= t("Verbindungsdiagnose").box.bottom)
            assertTrue("at the end, on the left", t("Anzeigen").box.center.x < t("Verbindungsdiagnose").box.center.x)
        }
    }

    // The Fold's inner screen: the Nearby card is half of a two-column page beside the sidebar.
    @Test
    fun twoButtonsLeaveTheComputersNameWholeInATwoColumnPage() {
        texts(1f, { SettingsRow("Mac-Studio", "Paired · Nearby", first = true) { for (b in listOf("Forget", "Take over")) Button(onClick = {}) { Text(b, maxLines = 1) } } }, width = 312) { t ->
            assertEquals(1, t("Mac-Studio").layout.lineCount)
            assertTrue(t("Take over").box.top >= t("Paired · Nearby").box.bottom)
            assertEquals("the buttons are side by side", t("Forget").box.top, t("Take over").box.top, 0.5f)
        }
    }

    @Test
    fun aShortcutShowsItsWholeNameInATwoColumnPage() {
        val core = core()
        try {
            core.link.write("host", Host("mac-a", "Mac-Studio", "mac", "192.0.2.1", 47800, "pin", "token", 0))
            core.link.write("state", "connected")
            for (width in listOf(312, 360)) texts(1f, { Theme { TilesCard(core) } }, width) { t ->
                val names = listOf("Its screen", "Voice typing", "Touchpad", "Send files")
                for (name in names) assertTrue("$name is cut at $width", !t(name).cut)
            }
        } finally {
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    @Test
    fun germanVoiceTypingShortcutHyphenatesCleanlyWithoutClipping() {
        val app = RuntimeEnvironment.getApplication()
        val store = Store(app)
        val core = core()
        try {
            store.setPrefsString("language", "de")
            I18n.init(app, store)
            assertEquals("de", I18n.lang)
            val label = tr("Voice typing")
            assertEquals("Spracheingabe", label)
            core.link.write("host", Host("mac-a", "Mac-Studio", "mac", "192.0.2.1", 47800, "pin", "token", 0))
            core.link.write("state", "connected")
            for (width in listOf(312, 360)) texts(1f, { Theme { TilesCard(core) } }, width) { t ->
                val line = t(label)
                assertEquals("$label uses Hyphens.Auto at $width", Hyphens.Auto, line.layout.layoutInput.style.hyphens)
                assertEquals("$label uses German locale at $width", LocaleList("de"), line.layout.layoutInput.style.localeList)
                assertTrue("$label is cut or ellipsized at $width", !line.cut)
                assertEquals("$label wraps onto 2 lines at $width", 2, line.layout.lineCount)
                for (i in 0 until line.layout.lineCount) {
                    assertTrue("$label line $i overflows horizontally at $width",
                        line.layout.getLineLeft(i) >= -0.5f && line.layout.getLineRight(i) <= line.layout.size.width + 0.5f)
                }
                assertTrue("$label overflows page bounds at $width: ${line.box}", line.box.left >= 0f && line.box.right <= width * 2f + 0.5f)
            }
        } finally {
            store.setPrefsString("language", "en")
            I18n.init(app, store)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as java.util.concurrent.ExecutorService).shutdownNow()
        }
    }

    private fun texts(fontScale: Float, content: @Composable () -> Unit, width: Int = 360, check: ((String) -> Line) -> Unit) {
        val activity = controller.get()
        val compose = ComposeView(activity)
        try {
            compose.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) { content() }
                }
            }
            activity.setContentView(compose)
            shadowOf(Looper.getMainLooper()).idle()
            val density = activity.resources.displayMetrics.density // 2: at 1 the glyph widths round to whole dp
            val w = (width * density).toInt()
            val h = (1200 * density).toInt()
            compose.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
            compose.layout(0, 0, w, h)
            shadowOf(Looper.getMainLooper()).idle()
            val found = mutableMapOf<String, Line>()
            fun walk(node: SemanticsNode) {
                val layouts = mutableListOf<TextLayoutResult>()
                node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
                for (l in layouts) found[l.layoutInput.text.text] = Line(node.boundsInRoot, l)
                node.children.forEach(::walk)
            }
            walk((compose.getChildAt(0) as ViewRootForTest).semanticsOwner.unmergedRootSemanticsNode)
            check { found.getValue(it) }
        } finally {
            compose.disposeComposition()
        }
    }
}
