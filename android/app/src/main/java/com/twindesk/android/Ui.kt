// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The building blocks of the app's window, drawn like TwinDesk on the Mac (mac/control.css):
// the same colours in light and dark, a sidebar of coloured icon tiles in groups, cards of rows
// (label and hint on the left, the control on the right), page headings with one main switch,
// the direction cards ("Mac → Tablet") and the layout picker.
package com.twindesk.android

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat

// ---- colours (mac/control.css :root) ----

data class Palette(
    val accent: Color, val accentSoft: Color, val content: Color, val sidebar: Color, val card: Color, val line: Color,
    val text: Color, val muted: Color, val faint: Color, val good: Color, val warn: Color, val bad: Color, val trackOff: Color, val hover: Color,
    val chip: Color = Color.Transparent, // inner containers and tonal buttons (the phone's look)
    val sheet: Color = Color.Transparent, // the phone: the big rounded container the pages sit in
    val edge: Color = Color(0x21000000), // Aurora hairline: text at 13%
    val panel: Color = Color.Transparent, // Aurora cards, sidebar and top bar
)

private val Light = Palette(
    accent = Color(0xFF0A84FF), accentSoft = Color(0x1F0A84FF), content = Color(0xFFF2F2F5), sidebar = Color(0xFFE8E8ED), card = Color.White,
    line = Color(0x14000000), text = Color(0xFF1D1D1F), muted = Color(0xFF6E6E73), faint = Color(0xFFA1A1A6),
    good = Color(0xFF30B94D), warn = Color(0xFFE8A10C), bad = Color(0xFFE5373A), trackOff = Color(0x1F000000), hover = Color(0x0D000000),
)
private val Dark = Palette(
    accent = Color(0xFF0A84FF), accentSoft = Color(0x380A84FF), content = Color(0xFF1E1E1F), sidebar = Color(0xFF2B2B2D), card = Color(0xFF2A2A2C),
    line = Color(0x12FFFFFF), text = Color(0xFFF5F5F7), muted = Color(0xFF98989D), faint = Color(0xFF6C6C70),
    good = Color(0xFF32D74B), warn = Color(0xFFFFB340), bad = Color(0xFFFF453A), trackOff = Color(0x29FFFFFF), hover = Color(0x0FFFFFFF),
)

val LocalPalette = staticCompositionLocalOf { Light }
val pal: Palette @Composable get() = LocalPalette.current

// The look (General › Appearance, as on the computers: shared/look.js): the theme (system, light,
// dark) and the accent colour, "" following the phone's own (Material You, Android 12+; else blue).
// A local preference, never synchronized.
// The Material 3 Expressive look, on the phone and the tablet alike (TwinDesk Web has it too): bigger
// soft cards without borders, a faint shadow, pill buttons. Off: the older Mac-like one.
object Modern { var on = true }

object Look {
    val THEMES = listOf("system", "light", "dark")
    // Each accent with the name TalkBack says for its swatch (the circle alone has no text).
    private val ACCENT_LIST = listOf(
        0xFF0A84FFL to "Blue", 0xFF5E5CE6L to "Indigo", 0xFFBF5AF2L to "Purple", 0xFFFF375FL to "Pink", 0xFFFF453AL to "Red",
        0xFFFF9F0AL to "Orange", 0xFF30D158L to "Green", 0xFF00C7BEL to "Teal", 0xFF8E8E93L to "Grey",
    )
    val ACCENTS = ACCENT_LIST.map { it.first }
    fun accentName(c: Long): String = if (c == 0L) "System" else ACCENT_LIST.firstOrNull { it.first == c }?.second ?: "Accent"
    const val FALLBACK = 0xFF0A84FF
    var theme by androidx.compose.runtime.mutableStateOf("system")
    var accent by androidx.compose.runtime.mutableStateOf(0L) // 0: the system's
    private var prefs: android.content.SharedPreferences? = null

    fun load(ctx: android.content.Context) {
        if (prefs != null) return
        val p = ctx.applicationContext.getSharedPreferences("look", android.content.Context.MODE_PRIVATE)
        prefs = p
        theme = p.getString("theme", "system").takeIf { it in THEMES } ?: "system"
        accent = p.getLong("accent", 0L)
    }
    fun pickTheme(v: String) { theme = if (v in THEMES) v else "system"; prefs?.edit()?.putString("theme", theme)?.apply() }
    fun pickAccent(v: Long) { accent = v; prefs?.edit()?.putLong("accent", v)?.apply() }

    // The phone's accent colour, for "System".
    fun system(ctx: android.content.Context, dark: Boolean): Color =
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            (if (dark) androidx.compose.material3.dynamicDarkColorScheme(ctx) else androidx.compose.material3.dynamicLightColorScheme(ctx)).primary
        } else Color(FALLBACK)
}

// ---- the scale: DESIGN.md, "material" (ThemeTokensTest compares the two) ----
// Pick a step by its job, not by its number (DESIGN.md, sections 3 and 7).

// Space between and inside parts. A size that is not a gap (an icon, a tile) is not a token.
internal object Space {
    val s2 = 2.dp   // a label and its hint
    val s4 = 4.dp   // an icon and its short label
    val s8 = 8.dp   // two controls side by side, a section title and its card
    val s12 = 12.dp // two cards in one section
    val s16 = 16.dp // the inset of a card or row, the page margin on a phone
    val s20 = 20.dp // a picture and the text beside it
    val s24 = 24.dp // two sections, the page margin in a wide window
    val s32 = 32.dp
    val s40 = 40.dp
    val s48 = 48.dp
    val s64 = 64.dp
}

// Corners. In a composable use MaterialTheme.shapes for 8, 12, 16 and 28 (small, medium, large,
// extraLarge), and CircleShape for a pill or a dot; these are for the other steps and for drawing.
internal object Radius {
    val r4 = 4.dp
    val r8 = 8.dp
    val r12 = 12.dp
    val r16 = 16.dp
    val r20 = 20.dp
    val r28 = 28.dp
    val r32 = 32.dp
    val r48 = 48.dp
}

// Type sizes, in sp, so the phone's own font size setting still applies. Read a role from
// MaterialTheme.typography first; use a size only where no role has it.
internal object TypeSize {
    val s11 = 11.sp
    val s12 = 12.sp
    val s14 = 14.sp
    val s15 = 15.sp
    val s16 = 16.sp
    val s22 = 22.sp
    val s24 = 24.sp
    val s26 = 26.sp
    val s28 = 28.sp
    val s32 = 32.sp
    val s36 = 36.sp
    val s45 = 45.sp
    val s57 = 57.sp
}

// The Material 3 type scale the app draws itself with: the page title, the row label and its hint.
// The other roles are Material's own. The hint's 12.5 is the one size that is not a step.
val TwinTypography = Typography(
    headlineMedium = TextStyle(fontWeight = FontWeight.Bold, fontSize = TypeSize.s26, lineHeight = 32.sp),
    bodyLarge = TextStyle(fontSize = TypeSize.s15, lineHeight = 20.sp),
    bodyMedium = TextStyle(fontSize = 12.5.sp, lineHeight = 16.sp),
)

// A Material 3 scheme generated from one accent seed: Android 11 and older, where the phone has
// no dynamic colour, and an accent picked in Appearance. Primary is a tone of the seed, and
// onPrimary is the ink that reads on it (dark on a light primary), never a fixed white.
internal fun seedScheme(seed: Color, dark: Boolean): ColorScheme {
    val hsv = FloatArray(3)
    android.graphics.Color.colorToHSV(seed.toArgb(), hsv)
    val hue = hsv[0]
    val sat = hsv[1]
    fun tone(value: Float, s: Float = sat) =
        Color(android.graphics.Color.HSVToColor(floatArrayOf(hue, s.coerceIn(0f, 1f), value.coerceIn(0f, 1f))))
    fun readable(bg: Color): Color = if (1.05 / (bg.luminance() + 0.05) >= 4.5) Color.White else Color(0xFF1B1B1F)
    val primary = if (dark) tone(0.92f, sat * 0.35f) else tone(0.45f)
    val onPrimary = readable(primary)
    return if (dark) darkColorScheme(
        primary = primary, onPrimary = onPrimary,
        primaryContainer = tone(0.45f, sat * 0.5f), onPrimaryContainer = tone(0.90f, sat * 0.3f),
        secondaryContainer = tone(0.35f, sat * 0.3f), onSecondaryContainer = tone(0.90f, sat * 0.2f),
        surface = Color(0xFF141218), onSurface = Color(0xFFE6E0E9), onSurfaceVariant = Color(0xFFCAC4D0),
        outline = Color(0xFF938F99), surfaceContainer = Color(0xFF211F26),
    ) else lightColorScheme(
        primary = primary, onPrimary = onPrimary,
        primaryContainer = tone(0.94f, sat * 0.3f), onPrimaryContainer = tone(0.35f, sat * 0.9f),
        secondaryContainer = tone(0.94f, sat * 0.2f), onSecondaryContainer = tone(0.30f),
        surface = Color(0xFFFFFBFE), onSurface = Color(0xFF1D1B20), onSurfaceVariant = Color(0xFF49454F),
        outline = Color(0xFF79747E), surfaceContainer = Color(0xFFF3EDF7),
    )
}

@Composable
fun Theme(content: @Composable () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    Look.load(ctx)
    val dark = when (Look.theme) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    // The window's own bars follow that same choice, not only the page. Dark picked on a light
    // phone would otherwise keep dark status and navigation icons over the app's dark bar, and
    // Light on a dark phone keeps white ones over the light bar. With System this is the phone's
    // setting, so nothing changes there.
    val view = LocalView.current
    val window = LocalActivity.current?.window
    SideEffect {
        if (window == null) return@SideEffect
        WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
    // Material 3 colour: the phone's own scheme on Android 12+, else one generated from the accent
    // seed. A picked accent seeds the same generator; "System" with no pick follows the wallpaper.
    // Only Material components read this scheme: the app's own drawing keeps pal.accent, the
    // accent the person picked, because many call sites still draw white on it (the components
    // issue moves those to onPrimary).
    val baseScheme = if (Look.accent == 0L && android.os.Build.VERSION.SDK_INT >= 31) {
        if (dark) dynamicDarkColorScheme(ctx) else dynamicLightColorScheme(ctx)
    } else seedScheme(if (Look.accent != 0L) Color(Look.accent) else Color(Look.FALLBACK), dark)
    val a = if (Look.accent != 0L) Color(Look.accent) else Look.system(ctx, dark)
    val base = (if (dark) Dark else Light)
    // The phone: neutral greys, no accent in the backgrounds. The branding on the grey, the page in a
    // big rounded off-white sheet under it, white cards on that, light grey inner containers.
    // The phone: the background behind the branding a touch of the accent; the sheet a lighter
    // version of it, the cards lighter again (in dark mode too), the inner parts a step above those.
    // Aurora's ink is #0e0d17 in the dark. The accent still comes from Appearance, including Material You.
    val ink = if (dark) Color(0xFF0E0D17) else Color(0xFFF3F1F8)
    val outer = androidx.compose.ui.graphics.lerp(ink, a, if (dark) 0.06f else 0.04f)
    val up = { c: Color, f: Float -> androidx.compose.ui.graphics.lerp(c, Color.White, f) }
    val sheet = if (dark) up(outer, 0.04f) else up(outer, 0.55f)
    val card = if (dark) up(sheet, 0.05f) else Color.White
    val panel = if (dark) androidx.compose.ui.graphics.lerp(card, ink, 0.45f) else androidx.compose.ui.graphics.lerp(card, outer, 0.09f)
    val p = base.copy(
        accent = a, accentSoft = a.copy(alpha = 0.16f),
        content = outer, sidebar = panel, sheet = sheet, card = card, panel = panel,
        edge = base.text.copy(alpha = 0.13f),
        chip = if (dark) up(card, 0.07f) else androidx.compose.ui.graphics.lerp(sheet, Color.Black, 0.03f),
        line = if (dark) Color(0x14FFFFFF) else Color(0x0F000000),
    )
    // The app's own surfaces stay neutral; the roles it reads come from the scheme above, and
    // onPrimary stays the scheme's pair for primary.
    val scheme = baseScheme.copy(
        surface = p.content, background = p.content,
        onSurface = p.text, onSurfaceVariant = p.muted, outline = p.faint, surfaceContainer = p.card,
    )
    val dir = if (I18n.isRtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    CompositionLocalProvider(LocalPalette provides p, LocalLayoutDirection provides dir) { MaterialTheme(colorScheme = scheme, typography = TwinTypography, content = content) }
}

// ---- icons: mac/control.js ICONS, the same 20×20 line drawings ----

internal fun lineIcon(name: String, d: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 20f, 20f).apply {
    addPath(
        pathData = PathParser().parsePathString(d).toNodes(), fill = null, stroke = SolidColor(Color.Black),
        strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
    )
}.build()

object Ico {
    val overview = lineIcon("overview", "M3 9.5 10 4l7 5.5V17H3z M8 17v-4h4v4")
    val link = lineIcon("link", "M8.5 11.5a3.2 3.2 0 0 0 4.5 0l2.5-2.5a3.2 3.2 0 0 0-4.5-4.5l-.8.8 M11.5 8.5a3.2 3.2 0 0 0-4.5 0L4.5 11a3.2 3.2 0 0 0 4.5 4.5l.8-.8")
    val display = lineIcon("display", "M3 4h14v9H3z M7 17h6 M10 13v4")
    val cursor = lineIcon("cursor", "M5 3l10 6-4.5 1.2L8.5 15z")
    val keyboard = lineIcon("keyboard", "M2.5 6h15v8h-15z M5.5 9h1 M8.5 9h1 M11.5 9h1 M14.5 9h0 M6.5 11.5h7")
    val rezume = lineIcon("rezume", "M2 4.5h8v6H2z M1 12.5h10 M13.5 6.5h4.5v10h-4.5z M15.2 14.5h1.1 M3.5 16h6 M8 14.4l1.6 1.6L8 17.6")
    val deck = lineIcon("deck", "M3 3h6v6H3z M11 3h6v6h-6z M3 11h6v6H3z M11 11h6v6h-6z")
    val remote = lineIcon("remote", "M6.5 6.5h7a4 4 0 0 1 4 4v1.5a2.8 2.8 0 0 1-5 1.7L11.4 12H8.6l-1.1 1.7a2.8 2.8 0 0 1-5-1.7v-1.5a4 4 0 0 1 4-4z M6 8.5v3 M4.5 10h3 M13 9.5h0 M14.5 11h0")
    val clipboard = lineIcon("clipboard", "M6 4h8v13H6z M8 3h4v2.5H8z M8 9h4 M8 12h4")
    val files = lineIcon("files", "M3 5h5l1.5 2H17v9H3z")
    val audio = lineIcon("audio", "M4 8h3l4-3v10l-4-3H4z M14 7.5c1 .8 1 4.2 0 5 M16 5.5c2.2 1.8 2.2 7.2 0 9")
    val general = lineIcon("general", "M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M10 2.5v2 M10 15.5v2 M2.5 10h2 M15.5 10h2 M4.7 4.7l1.4 1.4 M13.9 13.9l1.4 1.4 M4.7 15.3l1.4-1.4 M13.9 6.1l1.4-1.4")
    val viewScale = lineIcon("viewScale", "M7 3H3v4 M13 3h4v4 M17 13v4h-4 M7 17H3v-4 M7 7h6v6H7z")
    val check = lineIcon("check", "M4.5 10l3.5 3.5 7.5-7.5")
    val about = lineIcon("about", "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M10 9v5 M10 6.2v.1")
    val activity = lineIcon("activity", "M3.5 5h13 M3.5 10h13 M3.5 15h8") // a short list, as on the computers
    val bell = lineIcon("bell", "M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0")
    val phone = lineIcon("phone", "M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2")
    val more = lineIcon("more", "M4.5 10h.1 M10 10h.1 M15.5 10h.1")
    val call = lineIcon("call", "M6 3h2.5l1.2 3.2-1.7 1.3a9 9 0 0 0 4.5 4.5l1.3-1.7 3.2 1.2V16a1 1 0 0 1-1 1A13 13 0 0 1 3 4a1 1 0 0 1 1-1z")
    val message = lineIcon("message", "M3 4.5h14v9H8.5L5 16.5v-3H3z")
    val camera = lineIcon("camera", "M2.5 6h10v8h-10z M12.5 8.5l5-2.5v8l-5-2.5")
    val photo = lineIcon("photo", "M3 4.5h14v11H3z M3 13l4-4 3.5 3.5 2-2L17 14.5 M12.5 7.5h.1")
    val folder = lineIcon("folder", "M2.5 5h5.5l1.5 2h8v9.5h-15z")
    val media = lineIcon("media", "M7.5 14.5V4.5l9-2v10 M7.5 14.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z M16.5 12.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z")
    val play = lineIcon("play", "M6 4l10 6-10 6z")
    val pause = lineIcon("pause", "M7 4.5v11 M13 4.5v11")
    val prev = lineIcon("prev", "M4.5 4.5v11 M16 4.5l-8 5.5 8 5.5z")
    val next = lineIcon("next", "M15.5 4.5v11 M4 4.5l8 5.5-8 5.5z")
    // The Overview's shortcuts (Shortcuts.kt).
    val mic = lineIcon("mic", "M10 2.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0V5A2.5 2.5 0 0 1 10 2.5z M5 9.5a5 5 0 0 0 10 0 M10 14.5v3 M7.5 17.5h5")
    val touchpad = lineIcon("touchpad", "M3 4h14v9.5H3z M3 13.5h14v2.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M10 13.5V17")
    val gamepad = lineIcon("gamepad", "M6.5 6.5h7a4 4 0 0 1 4 4v1.5a2.8 2.8 0 0 1-5 1.7L11.4 12H8.6l-1.1 1.7a2.8 2.8 0 0 1-5-1.7v-1.5a4 4 0 0 1 4-4z M6 8.5v3 M4.5 10h3 M13 9.5h0 M14.5 11h0")
    // A phone pointing at a screen, and a slide with a pointer.
    val air = lineIcon("air", "M7 6.5h4.5v10H7z M8.5 14.5h1.5 M13.5 5.5a3 3 0 0 1 0 4 M15.5 3.5a6 6 0 0 1 0 8")
    val present = lineIcon("present", "M2.5 3.5h15v9.5h-15z M10 13v3.5 M7 17h6 M6 10l3-3 2 2 3-3")
    val send = lineIcon("send", "M3 5h5l1.5 2H17v9H3z M10 14.5v-5 M7.8 11.5 10 9.3l2.2 2.2")
    val lock = lineIcon("lock", "M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 6 0V9 M10 12v2")
    val sleep = lineIcon("sleep", "M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z")
    val dnd = lineIcon("dnd", "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M6.5 10h7")
    val bluetooth = lineIcon("bluetooth", "M6 6.5l8 7-4 3.5V3l4 3.5-8 7")
    val pencil = lineIcon("pencil", "M4 16l1-4 8.5-8.5 3 3L8 15z M11.5 5.5l3 3")
    val plus = lineIcon("plus", "M10 4.5v11 M4.5 10h11")
    val minus = lineIcon("minus", "M5 10h10")
    val close = lineIcon("close", "M5 5l10 10 M15 5 5 15")
    // Clipboard and notification history: a clock with a list.
    val search = lineIcon("search", "M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10z M12.2 12.2 16.5 16.5")
    val history = lineIcon("history", "M10 3a7 7 0 1 1-6.6 4.7 M3 3.5v4h4 M10 6.5V10l2.5 2")
    val left = lineIcon("left", "M12.5 4.5 7 10l5.5 5.5")
    val right = lineIcon("right", "M7.5 4.5 13 10l-5.5 5.5")
    val shield = lineIcon("shield", "M10 2.5l6 2.5v4.5c0 4-2.7 6.7-6 8-3.3-1.3-6-4-6-8V5z M7.5 10l2 2 3.5-3.5")
}

// A sidebar tile: the icon in white on its section's gradient (the Mac's `.tile`).
@Composable
fun Tile(icon: ImageVector, colors: List<Color>, size: Int = 26) {
    Box(
        Modifier.size(size.dp).clip(RoundedCornerShape((size * 0.27f).dp)).background(Brush.verticalGradient(colors)),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, tint = Color.White, modifier = Modifier.size((size * 0.66f).dp)) }
}

@Composable
// The dark icon in the dark theme, the colourful one in the light theme.
fun Logo(size: Int) = Image(painterResource(if (pal.text.luminance() > 0.5f) R.drawable.twindesk_logo_dark else R.drawable.twindesk_logo_light), "TwinDesk", Modifier.size(size.dp))

@Composable
fun Dot(color: Color, size: Int = 8) = Box(Modifier.size(size.dp).clip(CircleShape).background(color))

// One sidebar entry (the Mac's `.nav-item`): tile, label, and a green dot when the feature is on.
@Composable
fun NavItem(icon: ImageVector, colors: List<Color>, label: String, selected: Boolean, on: Boolean, enabled: Boolean = true, isNew: Boolean = false, onClick: () -> Unit) {
    // Material 3 Expressive, as a navigation drawer has it: a pill, the selected one in the accent's
    // soft tint; the icons stay the coloured tiles (as More's list has them).
    // Aurora's nav row: a line icon, an accent wash when selected, and the feature's own green dot.
    if (Modern.on) return Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium).alpha(if (enabled) 1f else 0.4f)
            .background(if (selected) pal.accentSoft else Color.Transparent)
            .border(1.dp, if (selected) pal.edge else Color.Transparent, MaterialTheme.shapes.medium)
            .clickable(enabled = enabled, onClick = onClick).padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = pal.text, modifier = Modifier.size(16.dp))
        Text(label, color = pal.text, style = MaterialTheme.typography.bodyLarge, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = Space.s12).weight(1f))
        if (isNew) NewPill()
        if (on) Dot(pal.good, 6)
    }
    Row(
        Modifier.fillMaxWidth().height(40.dp).clip(MaterialTheme.shapes.medium).alpha(if (enabled) 1f else 0.4f)
            .background(if (selected) pal.accent else Color.Transparent).clickable(enabled = enabled, onClick = onClick).padding(horizontal = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Tile(icon, colors)
        Text(label, color = if (selected) Color.White else pal.text, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = Space.s12).weight(1f))
        if (isNew) NewPill()
        if (on) Dot(if (selected) Color.White else pal.good, 7)
    }
}

// New (as the computers' shared/ui-new.js): a small pill on what this version adds, until it's
// opened. Pages: gone once the page is shown; a feature: once it's used (NewMark.see).
object NewMark {
    private const val KEY = "new.seen"
    private val PAGES = setOf("Activity", "Camera") // this version's: Activity, Scan document
    private val FEATURES = setOf("photo-backup")
    private fun seen(core: Core) = core.store.prefsString(KEY, "").split(',').filter { it.isNotEmpty() }.toSet()
    fun page(core: Core, name: String) = name in PAGES && name !in seen(core)
    fun feature(core: Core, id: String) = id in FEATURES && id !in seen(core)
    fun see(core: Core, id: String) {
        val s = seen(core)
        if (id in s || (id !in PAGES && id !in FEATURES)) return
        core.store.setPrefsString(KEY, (s + id).joinToString(","))
        core.changed()
    }
}

@Composable
fun NewPill() {
    Text(tr("New"), color = Color.White, fontSize = TypeSize.s11, fontWeight = FontWeight.Bold, maxLines = 1,
        modifier = Modifier.padding(horizontal = Space.s4).clip(CircleShape).background(Color(0xFF0A84FF)).padding(horizontal = Space.s8, vertical = 1.dp))
}

// ---- page parts ----

// General › Appearance: Theme (System, Light, Dark) and the accent swatches, System first.
@Composable
fun AppearanceCard() {
    MacCard(tr("Appearance")) {
        MacRow(tr("Theme"), tr("System follows this phone’s light or dark setting"), first = true) {
            Row(Modifier.clip(MaterialTheme.shapes.small).background(pal.trackOff).padding(Space.s2)) {
                for ((v, label) in listOf("system" to tr("System"), "light" to tr("Light"), "dark" to tr("Dark"))) {
                    val on = Look.theme == v
                    Text(label, color = if (on) pal.text else pal.muted, fontSize = TypeSize.s14, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                        modifier = Modifier.clip(RoundedCornerShape(Radius.r4)).background(if (on) pal.card else Color.Transparent)
                            .clickable { Look.pickTheme(v) }.padding(Space.s8))
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(Space.s16)) {
            Text(tr("Accent colour"), color = pal.text, style = MaterialTheme.typography.bodyLarge)
            Text(tr("System uses this phone’s wallpaper colours"), color = pal.muted, style = MaterialTheme.typography.bodyMedium)
            val ctx = androidx.compose.ui.platform.LocalContext.current
            val sys = Look.system(ctx, isSystemInDarkTheme())
            Row(Modifier.padding(top = Space.s8).horizontalScroll(androidx.compose.foundation.rememberScrollState()).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                for (c in listOf(0L) + Look.ACCENTS) {
                    val color = if (c == 0L) sys else Color(c)
                    val on = Look.accent == c
                    val name = tr(Look.accentName(c))
                    // The circle stays 26 dp; the touch target and the TalkBack stop are 48 dp.
                    Box(
                        Modifier.size(48.dp)
                            .selectable(selected = on, role = Role.RadioButton, onClick = { Look.pickAccent(c) })
                            .semantics { contentDescription = name },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            Modifier.size(26.dp).clip(CircleShape)
                                .border(BorderStroke(2.dp, if (on) color else Color.Transparent), CircleShape).padding(Space.s4).clip(CircleShape)
                                .background(if (c == 0L) Brush.sweepGradient(listOf(color, color, color.copy(alpha = 0.45f), color.copy(alpha = 0.45f))) else SolidColor(color)),
                        )
                    }
                }
            }
        }
    }
}

// General › Language: the app's own language (I18n.kt); until one is picked, the phone's.
@Composable
fun LanguageCard(core: Core) {
    MacCard(tr("Language")) {
        Column(Modifier.fillMaxWidth().padding(Space.s16)) {
            Text(tr("Language"), color = pal.text, style = MaterialTheme.typography.bodyLarge)
            Text(tr("The language TwinDesk uses on this phone"), color = pal.muted, style = MaterialTheme.typography.bodyMedium)
            // A list, not segments: five names don't fit side by side on a phone. Each row is a
            // radio button for TalkBack, at least 48 dp tall; the flag and the tick are decoration.
            Column(Modifier.padding(top = Space.s8).fillMaxWidth().clip(MaterialTheme.shapes.small).background(pal.trackOff).padding(Space.s2).selectableGroup()) {
                for ((code, label) in I18n.LANGUAGES) {
                    val on = I18n.lang == code
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(Radius.r4)).background(if (on) pal.card else Color.Transparent)
                        .selectable(selected = on, role = Role.RadioButton) { core.setLanguage(code) }.padding(horizontal = Space.s12, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                        I18n.FLAGS[code]?.let { flag ->
                            Text(flag, fontSize = 18.sp /* optical: a flag, shown as a picture */, modifier = Modifier.padding(end = Space.s12).clearAndSetSemantics {})
                        }
                        Text(label, color = if (on) pal.text else pal.muted, fontSize = TypeSize.s14, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                        if (on) Text("✓", color = pal.accent, fontSize = TypeSize.s14, fontWeight = FontWeight.Bold, modifier = Modifier.clearAndSetSemantics {})
                    }
                }
            }
        }
    }
}

@Composable
fun PageHead(title: String, desc: String, master: Boolean? = null, onMaster: (Boolean) -> Unit = {}) {
    Row(verticalAlignment = Alignment.Top, modifier = Modifier.padding(bottom = Space.s16)) {
        Column(Modifier.weight(1f)) {
            // A page title is a heading, so TalkBack can jump between pages by heading.
            Text(title, style = MaterialTheme.typography.headlineMedium, color = pal.text, modifier = Modifier.semantics { heading() })
            if (desc.isNotEmpty()) Text(desc, color = pal.muted, fontSize = TypeSize.s14, modifier = Modifier.padding(top = Space.s2))
        }
        if (master != null) MacSwitch(master, onMaster, label = title)
    }
}

// label names the switch for TalkBack, in the words the row already shows. Pass the row's own
// label when the switch is its own node; leave it null when the row itself is the toggle and
// already carries the label (rowToggle), so the name is not announced twice.
@Composable
fun MacSwitch(on: Boolean, onChange: ((Boolean) -> Unit)?, enabled: Boolean = true, label: String? = null) = Switch(
    checked = on, onCheckedChange = onChange, enabled = enabled,
    modifier = if (label.isNullOrEmpty()) Modifier else Modifier.semantics { contentDescription = label },
    colors = SwitchDefaults.colors(
        checkedTrackColor = pal.accent, checkedThumbColor = Color.White, checkedBorderColor = Color.Transparent,
        uncheckedTrackColor = pal.trackOff, uncheckedThumbColor = Color.White, uncheckedBorderColor = Color.Transparent,
    ),
)

// A card with an optional title above it (the Mac's `.card-wrap`).
@Composable
fun MacCard(title: String = "", modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.padding(bottom = Space.s16)) {
        // The action goes under the title when both do not fit on one line (large text, German).
        if (action != null) FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = pal.text, modifier = Modifier.padding(start = Space.s16, bottom = Space.s8))
            Box(Modifier.padding(end = Space.s4, bottom = Space.s8)) { action() }
        } else if (title.isNotEmpty()) Text(title, style = MaterialTheme.typography.titleSmall, color = pal.text, modifier = Modifier.padding(start = Space.s16, bottom = Space.s8))
        Column(
            if (Modern.on) Modifier.fillMaxWidth()
                .shadow(6.dp, MaterialTheme.shapes.large, ambientColor = Color.Black.copy(alpha = 0.06f), spotColor = Color.Black.copy(alpha = 0.06f))
                .clip(MaterialTheme.shapes.large).background(pal.card)
            else Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(pal.card).border(BorderStroke(1.dp, pal.line), MaterialTheme.shapes.medium),
            content = content,
        )
    }
}

// The compact rule (DESIGN.md, section 5): controls stay beside the text while they leave it nearly half
// of the row and room for its longest word. Otherwise they go under it, on more lines if they need them.
internal fun fitsBeside(width: Int, controls: Int, gap: Int, longestWord: Int) =
    (width - controls - gap).let { it >= width * 0.45f && it >= longestWord }

@Composable
internal fun RowControls(content: @Composable RowScope.() -> Unit) = FlowRow(
    horizontalArrangement = Arrangement.spacedBy(Space.s8, Alignment.End),
    verticalArrangement = Arrangement.spacedBy(Space.s8),
    itemVerticalAlignment = Alignment.CenterVertically,
) { content() }

@Composable
internal fun TextAndControls(modifier: Modifier = Modifier, room: Dp = Space.s12, text: @Composable ColumnScope.() -> Unit, controls: @Composable RowScope.() -> Unit) = Layout(
    content = {
        Column(content = text)
        RowControls(controls)
    },
    modifier = modifier,
) { ms, c ->
    val w = c.maxWidth
    val ctl = ms[1].measure(Constraints(maxWidth = w))
    val gap = if (ctl.width > 0) room.roundToPx() else 0
    if (ctl.width == 0 || fitsBeside(w, ctl.width, gap, ms[0].minIntrinsicWidth(Constraints.Infinity))) {
        val lbl = ms[0].measure(Constraints(maxWidth = w - ctl.width - gap))
        val h = maxOf(lbl.height, ctl.height)
        layout(w, h) {
            lbl.placeRelative(0, (h - lbl.height) / 2)
            ctl.placeRelative(w - ctl.width, (h - ctl.height) / 2)
        }
    } else {
        val lbl = ms[0].measure(Constraints(maxWidth = w))
        val v = Space.s8.roundToPx()
        layout(w, lbl.height + v + ctl.height) {
            lbl.placeRelative(0, 0)
            ctl.placeRelative(w - ctl.width, lbl.height + v)
        }
    }
}

// A row: label and hint at the start, controls at the end; a hairline between rows.
@Composable
fun MacRow(label: String, hint: String = "", first: Boolean = false, onClick: (() -> Unit)? = null, modifier: Modifier = Modifier, controls: @Composable RowScope.() -> Unit = {}) {
    Column {
        if (!first) Box(Modifier.padding(start = Space.s16).fillMaxWidth().height(if (Modern.on) 0.5.dp else 1.dp).background(pal.line))
        TextAndControls(
            Modifier.fillMaxWidth()
                .let { if (onClick != null) it.clickable(role = Role.Button, onClick = onClick) else it }
                .then(modifier)
                .padding(Space.s16),
            text = {
                Text(label, color = pal.text, style = MaterialTheme.typography.bodyLarge)
                if (hint.isNotEmpty()) Text(hint, color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = Space.s2))
            },
            controls = controls,
        )
    }
}

// rowToggle: the whole row is the switch, for TalkBack. The row carries the label, the hint, the
// checked state, the switch role and the toggle action, and the drawn Switch has none of its own.
// Off (the default) keeps every existing row as it was: label, hint and switch apart.
@Composable
fun SwitchRow(label: String, hint: String, on: Boolean, first: Boolean = false, enabled: Boolean = true, rowToggle: Boolean = false, onChange: (Boolean) -> Unit) =
    if (rowToggle) MacRow(label, hint, first, modifier = Modifier.toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange)) { MacSwitch(on, null, enabled) }
    else MacRow(label, hint, first) { MacSwitch(on, onChange, enabled, label = label) }

// Real displays the computer can mirror. Nothing when there is only one: Mirror already means that screen.
// onDark: the full-screen viewer’s bar. selectedId empty means none of them is the picture (Extend).
@Composable
fun MacDisplayPick(displays: List<MacDisplay>, selectedId: String, onDark: Boolean = false, onPick: (String) -> Unit) {
    if (displays.size < 2) return
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalAlignment = Alignment.CenterVertically) {
        for (d in displays) {
            val label = d.label()
            if (d.id == selectedId) FilledTonalButton(onClick = {}) { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            else TextButton(onClick = { onPick(d.id) }) {
                if (onDark) Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, color = Color.White)
                else Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// A note in a tinted box (the Mac's `.note`): info, warn or bad.
@Composable
fun Note(text: String, kind: String = "info") {
    if (text.isEmpty()) return
    val bg = when (kind) { "bad" -> pal.bad.copy(alpha = 0.12f); "warn" -> pal.warn.copy(alpha = 0.14f); else -> pal.accentSoft }
    Text(text, color = pal.text, fontSize = TypeSize.s14, modifier = Modifier.fillMaxWidth().padding(bottom = Space.s16).clip(MaterialTheme.shapes.large).background(bg).padding(Space.s16))
}

@Composable
fun Pill(text: String, kind: String = "") {
    val c = when (kind) { "good" -> pal.good; "bad" -> pal.bad; "muted" -> pal.muted; else -> pal.accent }
    Text(text, color = c, fontSize = TypeSize.s12, fontWeight = FontWeight.Medium, modifier = Modifier.clip(CircleShape).background(c.copy(alpha = 0.14f)).padding(horizontal = Space.s8, vertical = Space.s2))
}

// A direction card's head: device glyph + name, an arrow line, the other device (the Mac's `.dir-head`).
@Composable
fun DirHead(from: String, fromPhone: Boolean, to: String, toPhone: Boolean) {
    Row(Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s16, top = Space.s16, bottom = Space.s8), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (fromPhone) Ico.phone else Ico.display, null, tint = pal.accent, modifier = Modifier.size(18.dp))
        Text(from, fontWeight = FontWeight.SemiBold, color = pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8).weight(1f, false))
        Box(Modifier.weight(1f).padding(horizontal = Space.s8).height(2.dp).clip(RoundedCornerShape(1.dp)).background(Brush.horizontalGradient(listOf(pal.accent.copy(alpha = 0.3f), pal.accent))))
        Text("›", color = pal.accent, fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = Space.s8))
        Icon(if (toPhone) Ico.phone else Ico.display, null, tint = pal.muted, modifier = Modifier.size(18.dp))
        Text(to, fontWeight = FontWeight.SemiBold, color = pal.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8).weight(1f, false))
    }
}

@Composable
fun MacSlider(value: Float, range: ClosedFloatingPointRange<Float>, steps: Int, format: (Float) -> String, onDone: (Float) -> Unit) {
    var v by remember(value) { mutableFloatStateOf(value) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Slider(v, { v = it }, valueRange = range, steps = steps, onValueChangeFinished = { onDone(v) }, modifier = Modifier.width(170.dp),
            colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = pal.accent, inactiveTrackColor = pal.trackOff))
        Text(format(v), color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.width(52.dp), textAlign = TextAlign.End)
    }
}

// The layout picker (the Mac's Cursor page): this device in the middle, a slot on each side for
// the computer; tap a side to move it there. Each empty slot is named by the arrow of the side it
// is on, and the chosen one by the computer's name.
@Composable
fun LayoutPicker(me: String, other: String, side: String, onPick: (String) -> Unit) {
    @Composable
    fun Slot(s: String, modifier: Modifier) {
        val on = side == s
        val arrow = when (s) {
            "left" -> tr("Left arrow")
            "right" -> tr("Right arrow")
            "top" -> tr("Up arrow")
            else -> tr("Down arrow")
        }
        Box(
            modifier.clip(MaterialTheme.shapes.small)
                .background(if (on) pal.accentSoft else Color.Transparent)
                .border(BorderStroke(if (on) 2.dp else 1.dp, if (on) pal.accent else pal.faint.copy(alpha = 0.6f)), MaterialTheme.shapes.small)
                .then(if (on) Modifier else Modifier.semantics { contentDescription = arrow })
                .clickable(role = Role.Button) { onPick(s) },
            contentAlignment = Alignment.Center,
        ) { if (on) Text(other, color = pal.accent, fontSize = TypeSize.s12, fontWeight = FontWeight.SemiBold, maxLines = 2, textAlign = TextAlign.Center, modifier = Modifier.padding(Space.s4)) }
    }
    Column(Modifier.fillMaxWidth().padding(Space.s16), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Slot("top", Modifier.width(150.dp).height(44.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalAlignment = Alignment.CenterVertically) {
            Slot("left", Modifier.width(90.dp).height(100.dp))
            Box(
                Modifier.width(150.dp).height(100.dp).clip(MaterialTheme.shapes.small).background(pal.accent),
                contentAlignment = Alignment.Center,
            ) { Text(me, color = Color.White, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, modifier = Modifier.padding(Space.s8)) }
            Slot("right", Modifier.width(90.dp).height(100.dp))
        }
        Slot("bottom", Modifier.width(150.dp).height(44.dp))
        val where = mapOf("left" to tr("to the left of"), "right" to tr("to the right of"), "top" to tr("above"), "bottom" to tr("below"))[side]
        Text(tr("{other} is {where} {me}. Tap a side to move it.", "other" to other, "where" to where, "me" to me), color = pal.muted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
    }
}
