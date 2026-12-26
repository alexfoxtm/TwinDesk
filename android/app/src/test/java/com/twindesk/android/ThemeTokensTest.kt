// TwinDesk — GPL-3.0, see LICENSE.
// The theme's colour pairs and type scale. The regression guarded here is white text on a light
// accent (green, orange, teal were about 2:1), and a page title or row text that ignores the
// Material 3 type scale.
package com.twindesk.android

import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import java.io.File
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class ThemeTokensTest {
    private fun settle() = shadowOf(android.os.Looper.getMainLooper()).idleFor(Duration.ofMillis(100))

    private fun withWindow(block: (ComponentActivity) -> Unit) {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { activity ->
            // The app's window setup, so the bar appearance starts where the phone's theme puts it.
            activity.get().enableEdgeToEdge()
            // Robolectric leaves the window GONE even after it has focus.
            val info = ReflectionHelpers.getField<Any>(activity.get().window.decorView, "mAttachInfo")
            ReflectionHelpers.setField(info, "mWindowVisibility", View.VISIBLE)
            block(activity.get())
        }
    }

    private fun withCompose(content: @Composable () -> Unit, check: () -> Unit) = withWindow { activity ->
        activity.setContent(content = content)
        settle()
        check()
    }

    private fun contrast(a: Color, b: Color): Double {
        val x = a.luminance().toDouble()
        val y = b.luminance().toDouble()
        return (maxOf(x, y) + 0.05) / (minOf(x, y) + 0.05)
    }

    // White on the light accents was about 2:1. onPrimary must come from the scheme, so every
    // selectable accent keeps body text readable in both themes, while the app's own drawing keeps
    // the accent the person picked.
    @Test fun schemePairsReadableAndPalAccentStaysThePickedAccent() = withWindow { activity ->
        try {
            for (theme in listOf("light", "dark")) {
                for (accent in Look.ACCENTS) {
                    val (s, p) = themeAt(activity, accent, theme)
                    val name = "$theme accent ${accent.toString(16)}"
                    val ratio = contrast(s.onPrimary, s.primary)
                    assertTrue("$name is $ratio:1", ratio >= 4.5)
                    val slot = contrast(p.text, p.accentSoft.compositeOver(p.card))
                    assertTrue("$name layout slot is $slot:1", slot >= 4.5)
                    assertEquals(name, Color(accent), p.accent)
                    assertNotEquals("$name is the scheme primary", s.primary, p.accent)
                }
            }
        } finally {
            Look.accent = 0L
            Look.theme = "system"
        }
    }

    // The scheme already passed the contrast check when these controls bypassed it.
    @Test fun filledButtonsAndLayoutPickerUseTheThemePair() {
        val src = File(appDir(), "src/main/java/com/twindesk/android")
        val fixedWhite = Regex("""buttonColors\(\s*containerColor\s*=\s*pal\.accent,\s*contentColor\s*=\s*Color\.White""")
        for (file in listOf("MainActivity.kt", "Setup.kt", "Guide.kt", "LocalSendUi.kt", "Deck.kt")) {
            assertTrue("$file forces white on the picked accent", !fixedWhite.containsMatchIn(File(src, file).readText()))
        }
        val picker = File(src, "Ui.kt").readText().substringAfter("fun LayoutPicker(")
        assertTrue(picker.contains(".background(MaterialTheme.colorScheme.primary)"))
        assertTrue(picker.contains("Text(me, color = MaterialTheme.colorScheme.onPrimary"))
        assertTrue(picker.contains("Text(other, color = pal.text"))
    }

    @Test fun messageMediaAndDeckFillsUseTheThemePair() {
        val src = File(appDir(), "src/main/java/com/twindesk/android")
        val deck = File(src, "Deck.kt").readText()
        fun checkPair(surface: String, code: String, fills: Int = 1, labels: Int = 1) {
            assertEquals("$surface fill", fills, code.split("MaterialTheme.colorScheme.primary").size - 1)
            assertEquals("$surface content", labels, code.split("MaterialTheme.colorScheme.onPrimary").size - 1)
            assertTrue("$surface forces white on the picked accent", "Color.White" !in code && "pal.accent" !in code)
        }
        checkPair("Outgoing SMS", File(src, "PeerUi.kt").readText().substringAfter("val out = m.optBoolean").substringBefore("val addrs ="), labels = 3)
        checkPair("Play/pause", File(src, "MediaPage.kt").readText().substringAfter("fun RoundButton(").substringBefore("fun ComputerVolume("))
        checkPair("Zone badge", deck.substringAfter("if (n >= 0) Box").substringBefore("else if (inFront)"))
        checkPair("Assist chip", deck.substringAfter("fun Chip(").substringBefore("fun Mini("))
        checkPair("Symbol picker", deck.substringAfter("val auto = icon.isEmpty()").substringBefore("OutlinedTextField("), fills = 2, labels = 2)
    }

    private fun themeAt(activity: ComponentActivity, accent: Long, theme: String): Pair<ColorScheme, Palette> {
        Look.load(RuntimeEnvironment.getApplication())
        Look.theme = theme
        Look.accent = accent
        var scheme: ColorScheme? = null
        var palette: Palette? = null
        val view = ComposeView(activity)
        view.setContent { Theme { scheme = MaterialTheme.colorScheme; palette = pal } }
        activity.setContentView(view)
        settle()
        view.disposeComposition()
        return scheme!! to palette!!
    }

    // The phone's setting (System) or an explicit choice decides the page, and the window's own
    // bars must follow the same choice: Dark picked on a light phone otherwise keeps dark status
    // and navigation icons, unreadable over the app's dark bar, and Light on a dark phone keeps
    // white ones over the light bar.
    @Test fun systemAndPickedThemesSetThePaletteAndTheWindowBars() {
        val cases = listOf(
            Triple("system", "notnight", false),
            Triple("system", "night", true),
            Triple("light", "night", false),
            Triple("dark", "notnight", true),
        )
        try {
            for ((theme, qualifiers, dark) in cases) {
                RuntimeEnvironment.setQualifiers(qualifiers)
                Look.load(RuntimeEnvironment.getApplication())
                Look.theme = theme
                var palette: Palette? = null
                var window: android.view.Window? = null
                var lightIcons: Boolean? = null
                withCompose({
                    Theme {
                        palette = pal
                        window = LocalActivity.current!!.window
                    }
                }) {
                    // Read after composition settles: the theme's side effect sets the bars.
                    lightIcons = WindowCompat.getInsetsController(window!!, window!!.decorView)
                        .isAppearanceLightStatusBars
                }
                val name = "$theme on a ${if (qualifiers == "night") "dark" else "light"} phone"
                assertEquals("$name palette", dark, palette!!.text.luminance() > 0.5f)
                assertEquals("$name status icons", !dark, lightIcons!!)
            }
        } finally {
            Look.theme = "system"
            RuntimeEnvironment.setQualifiers("notnight")
        }
    }

    // Typography was never provided, so every page drew the Material default scale.
    @Test fun theThemeProvidesTheAppTypeScale() {
        var type: Typography? = null
        withCompose({ Theme { type = MaterialTheme.typography } }) {}
        assertEquals(26.sp, type!!.headlineMedium.fontSize)
        assertEquals(15.sp, type.bodyLarge.fontSize)
        assertEquals(12.5.sp, type.bodyMedium.fontSize)
    }

    // DESIGN.md is the one source of the scale. A step added in only one of the two places would let
    // the app and the web page drift apart.
    @Test fun theKotlinTokensAreTheMaterialScaleInDesignMd() {
        val doc = File(appDir(), "../../DESIGN.md").readText()
        fun scale(kind: String) = Regex("(?m)^material\\.$kind((?: \\d+)+)$").find(doc)!!.groupValues[1].trim().split(' ').map { it.toFloat() }
        // Dp and TextUnit are value classes, so a token's field holds the bare number.
        fun tokens(holder: Any, read: (Any) -> Float) = holder.javaClass.declaredFields
            .filter { it.name.matches(Regex("[a-z]\\d+")) }
            .associate { it.isAccessible = true; it.name.drop(1).toFloat() to read(it.get(holder)!!) }
        val dp = { v: Any -> v as Float }
        val sp = { v: Any -> androidx.compose.ui.unit.TextUnit::class.java.getDeclaredMethod("getValue-impl", Long::class.java).invoke(null, v) as Float }
        for ((kind, found) in mapOf("space" to tokens(Space, dp), "radius" to tokens(Radius, dp), "font" to tokens(TypeSize, sp))) {
            assertEquals("$kind steps", scale(kind).filter { it != 999f }.sorted(), found.keys.sorted()) // 999 is CircleShape
            for ((name, value) in found) assertEquals("$kind $name", name, value)
        }
    }

    // A provided scale that the page title, row label and hint do not use would change nothing.
    @Test fun thePageTitleAndRowsUseTheThemeType() {
        val ui = File(appDir(), "src/main/java/com/twindesk/android/Ui.kt").readText()
        assertTrue(ui.contains("Text(title, style = MaterialTheme.typography.headlineMedium"))
        assertTrue(ui.contains("Text(label, color = pal.text, style = MaterialTheme.typography.bodyLarge"))
        assertTrue(ui.contains("Text(hint, color = pal.muted, style = MaterialTheme.typography.bodyMedium"))
    }

    // Views, dialogs and the splash followed the platform's 2014 Material theme.
    @Test fun theWindowThemeIsMaterial3DayNight() {
        val xml = File(appDir(), "src/main/res/values/themes.xml").readText()
        assertTrue(xml.contains("parent=\"Theme.Material3.DayNight.NoActionBar\""))
    }

    private fun appDir(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: "")
        repeat(8) {
            val current = dir ?: return@repeat
            if (File(current, "proguard-rules.pro").isFile && File(current, "build.gradle.kts").isFile) return current
            dir = current.parentFile
        }
        error("app module not found from ${System.getProperty("user.dir") ?: ""}")
    }
}
