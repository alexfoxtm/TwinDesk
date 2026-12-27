// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.lerp

// Decorative hardware next to the real, accessible device name. The same display
// stays visible behind the phone during pairing. Coordinates are in a 64×48 art box.
@Composable
internal fun DevicePortrait(phone: Boolean, modifier: Modifier, pairing: Boolean = false) {
    val accent = pal.accent
    Spacer(modifier.drawWithCache {
        val width = if (phone) 24f else 64f
        val scale = minOf(size.width / width, size.height / 48f)
        val ink = lerp(Color.Black, AuroraStrip[1], 0.12f)
        val silver = lerp(Color.White, ink, 0.24f)
        val metal = Brush.verticalGradient(listOf(silver, Color.White, silver, Color.Gray), 36f, 46f)
        val sky = Brush.verticalGradient(listOf(AuroraStrip[2], accent, AuroraStrip[1], AuroraStrip[0]), 3f, 34f)
        val ridge = Path().apply {
            moveTo(4f, 26f)
            cubicTo(19f, 27f, 24f, 6f, 40f, 17f)
            cubicTo(48f, 22f, 54f, 13f, 60f, 12f)
            lineTo(60f, 34f)
            lineTo(4f, 34f)
            close()
        }
        val dusk = Brush.verticalGradient(listOf(AuroraStrip[0], AuroraStrip[4], AuroraStrip[1]), 12f, 34f)
        val horizon = Path().apply {
            moveTo(4f, 29f)
            cubicTo(21f, 16f, 33f, 39f, 60f, 19f)
            lineTo(60f, 34f)
            lineTo(4f, 34f)
            close()
        }
        fun DrawScope.handset() {
            drawRoundRect(silver, size = Size(24f, 47f), cornerRadius = CornerRadius(5f))
            drawRoundRect(ink, Offset(0.6f, 0.6f), Size(22.8f, 45.8f), CornerRadius(4.5f))
            drawRoundRect(sky, Offset(2f, 2f), Size(20f, 43f), CornerRadius(3.4f))
            drawCircle(ink, 1f, Offset(12f, 4f))
            drawRoundRect(Color.White, Offset(8f, 42f), Size(8f, 1f), CornerRadius(0.5f))
        }
        onDrawBehind {
            withTransform({
                translate((size.width - width * scale) / 2f, (size.height - 48f * scale) / 2f)
                scale(scale, scale, Offset.Zero)
            }) {
                if (phone) handset() else {
                    drawOval(ink.copy(alpha = 0.17f), Offset(15f, 44f), Size(34f, 3f))
                    drawRoundRect(metal, Offset(26f, 35f), Size(12f, 10f), CornerRadius(1f))
                    drawRoundRect(silver, Offset(20f, 43f), Size(24f, 2f), CornerRadius(1f))
                    drawRoundRect(silver, Offset(1f, 1f), Size(62f, 37f), CornerRadius(3f))
                    drawRoundRect(ink, Offset(1.6f, 1.6f), Size(60.8f, 35.8f), CornerRadius(2.6f))
                    drawRect(sky, Offset(4f, 5f), Size(56f, 29f))
                    drawPath(ridge, dusk)
                    drawPath(horizon, ink.copy(alpha = 0.65f))
                    drawCircle(Color.Gray, 0.65f, Offset(32f, 3.2f))
                    if (pairing) withTransform({
                        translate(47f, 15f)
                        scale(0.7f, 0.7f, Offset.Zero)
                    }) { handset() }
                }
            }
        }
    })
}
