// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ProviderInfo
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowContentResolver
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.util.Random
import java.util.concurrent.ExecutorService

// The iPhone is the reference (ios/TwinDesk/Core/Drop.swift jpeg() and post()): a picture over Drop's limit is made
// into a JPEG that fits; a file that cannot be read is named; anything else over the limit is still refused.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DropPictureTest {
    @Test fun pictureOverTheLimitIsPostedAsASmallerJpeg() = withCore { core ->
        val png = picture
        assertTrue("fixture must exceed the limit", png.size > Drop.MAX_FILE)
        val source = File(core.ctx.cacheDir, "camera.png").apply { writeBytes(png) }
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } }
        val item = core.drop.view().single { it.file != null }
        val file = item.file!!
        assertEquals("camera.jpg", file.name)
        assertEquals("image/jpeg", file.mime)
        assertTrue(file.image)
        val bytes = core.drop.fileOf(item)!!.readBytes()
        assertEquals(bytes.size.toLong(), file.size)
        assertTrue("fits the limit", bytes.size <= Drop.MAX_FILE)
        assertTrue("smaller than the original", bytes.size < png.size)
        assertEquals(0xFF, bytes[0].toInt() and 0xFF)
        assertEquals(0xD8, bytes[1].toInt() and 0xFF)
        assertNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
    }

    @Test fun smallWebpIsPostedAsAJpeg() = withCore { core ->
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("webp", "image/webp")
        val bitmap = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
        val webp = ByteArrayOutputStream().use { out ->
            assertTrue(bitmap.compress(Bitmap.CompressFormat.WEBP_LOSSLESS, 100, out))
            out.toByteArray()
        }
        assertTrue("fixture must fit the limit", webp.size <= Drop.MAX_FILE)
        val source = File(core.ctx.cacheDir, "camera.webp").apply { writeBytes(webp) }
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } }
        val item = core.drop.view().single { it.file != null }
        val file = item.file!!
        assertEquals("camera.jpg", file.name)
        assertEquals("image/jpeg", file.mime)
        val bytes = core.drop.fileOf(item)!!.readBytes()
        assertEquals(bytes.size.toLong(), file.size)
        assertTrue(bytes.size <= Drop.MAX_FILE)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        assertEquals("image/jpeg", bounds.outMimeType)
        assertEquals(16, bounds.outWidth)
        assertEquals(16, bounds.outHeight)
    }

    @Test fun smallHeicThatCannotBeConvertedIsPostedAsIs() = withCore { core ->
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("heic", "image/heic")
        val broken = ByteArray(128) { 7 }
        val source = File(core.ctx.cacheDir, "broken.heic").apply { writeBytes(broken) }
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } || core.drop.note.isNotEmpty() }
        assertEquals("", core.drop.note)
        val item = core.drop.view().single { it.file != null }
        val file = item.file!!
        assertEquals("broken.heic", file.name)
        assertEquals("image/heic", file.mime)
        assertArrayEquals(broken, core.drop.fileOf(item)!!.readBytes())
    }

    @Test fun jpegStepsTheSideDownUntilItFits() {
        val png = picture
        val whole = requireNotNull(Drop.jpeg(png, Int.MAX_VALUE)).size
        val tight = whole * 85 / 100 // 1500 px doesn't fit; the 1296 px step does
        val out = requireNotNull(Drop.jpeg(png, tight))
        assertTrue(out.size <= tight)
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(out, 0, out.size, o)
        assertEquals(1296, o.outWidth)
        assertNull("not a picture", Drop.jpeg("plain text".toByteArray(), Int.MAX_VALUE))
        assertNull("nothing fits", Drop.jpeg(png, 1024))
    }

    @Test fun textOverTheLimitIsStillRefusedAndNamed() = withCore { core ->
        val source = File(core.ctx.cacheDir, "notes.txt").apply { writeBytes(ByteArray(Drop.MAX_FILE + 1) { 'a'.code.toByte() }) }
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals(tr("Too large for Drop (5 MB at most): {names}. Send it from Files instead.", "names" to "notes.txt"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    @Test fun unreadablePicturesAreNamedAndNotPosted() = withCore { core ->
        val broken = File(core.ctx.cacheDir, "broken.heic").apply { writeBytes(ByteArray(Drop.MAX_FILE + 1) { 7 }) }
        val missing = File(core.ctx.cacheDir, "gone.jpg")
        core.drop.postFiles("*", listOf(Uri.fromFile(broken), Uri.fromFile(missing)))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals(tr("Couldn’t read {names}.", "names" to "broken.heic, gone.jpg"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    @Test fun anUnreadableUriWithNoDisplayNameIsNamedByItsFilename() = withCore { core ->
        core.drop.postFiles("*", listOf(Uri.parse("content://com.twindesk.test.absent/docs/gone.jpg")))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals(tr("Couldn’t read {names}.", "names" to "gone.jpg"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    @Test fun anUnreadableUriWithABlankDisplayNameIsNamedByItsFilename() = withCore { core ->
        val authority = "com.twindesk.test.blankname"
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?) =
                MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                    addRow(arrayOf<Any?>("", 0L))
                }
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = throw FileNotFoundException(uri.toString())
            override fun getType(uri: Uri): String? = null
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        core.drop.postFiles("*", listOf(Uri.parse("content://$authority/docs/gone.jpg")))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals(tr("Couldn’t read {names}.", "names" to "gone.jpg"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    @Test fun aLongPictureNameKeepsItsJpgEnding() = withCore { core ->
        val stem = "a".repeat(198)
        val source = File(core.ctx.cacheDir, "$stem.png").apply { writeBytes(picture) }
        assertTrue(source.length() > Drop.MAX_FILE)
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } }
        val name = core.drop.view().single { it.file != null }.file!!.name
        assertTrue(name.length <= 200)
        assertTrue(name, name.endsWith(".jpg"))
        assertTrue(name.startsWith("a".repeat(196)))
    }

    @Test fun aLongPictureNameKeepsOnlyAWholeEmojiBeforeJpg() = withCore { core ->
        val png = picture
        assertTrue(png.size > Drop.MAX_FILE)
        val emoji = "\uD83D\uDE00"
        val fits = "a".repeat(194) + emoji
        val split = "b".repeat(195)
        val sources = listOf(fits, split + emoji).map { stem ->
            Uri.fromFile(File(core.ctx.cacheDir, "$stem.png").apply { writeBytes(png) })
        }
        core.drop.postFiles("*", sources)
        waitUntil { core.drop.view().count { it.file != null } == sources.size }
        assertEquals(setOf("$fits.jpg", "$split.jpg"), core.drop.view().mapNotNull { it.file?.name }.toSet())
    }

    @Test fun aPictureStemReducedToDotsKeepsItsJpgSeparator() = withCore { core ->
        val stem = " " + ".".repeat(194) + "\uD83D\uDE00"
        val source = File(core.ctx.cacheDir, "$stem.png").apply { writeBytes(picture) }
        assertTrue(source.length() > Drop.MAX_FILE)
        core.drop.postFiles("*", listOf(Uri.fromFile(source)))
        waitUntil { core.drop.view().any { it.file != null } }
        assertEquals("_.jpg", core.drop.view().single { it.file != null }.file!!.name)
    }

    // The unit runtime's BitmapFactory has no TIFF codec, so the read path can only be tested up to the
    // decision that admits a file to Drop.jpeg: a TIFF over 5 MB must be a picture, not refused as too large.
    @Test fun tiffOverTheLimitIsAdmittedAsAPictureThoughThisRuntimeCannotDecodeIt() {
        val tiff = scan
        assertTrue("fixture must exceed the limit", tiff.size > Drop.MAX_FILE)
        assertTrue("fixture must stay within the picture cap", tiff.size <= 64 * 1024 * 1024)
        assertNull("this runtime cannot decode TIFF, so only admission is asserted", Drop.jpeg(tiff, Int.MAX_VALUE))
        assertTrue("a TIFF is a picture Drop.jpeg may try", Drop.FileInfo("scan.tiff", 0, "image/tiff").image)
    }

    // The Attach files picker asks for */* and providers often report application/octet-stream. The filename
    // still supplies the type: an in-range TIFF is admitted and read under the 64 MB picture cap (opening the
    // stream proves both, since the 5 MB cap refuses it on size first). It does not decode in this runtime and
    // a Galaxy decode has not been shown, so it is not posted and the note stays the too-large one for Files.
    @Test fun aGenericProviderMimeAdmitsAnInRangeTiffThatThenKeepsTheTooLargeNote() = withCore { core ->
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("tiff", "image/tiff")
        val authority = "com.twindesk.test.genericmime"
        val tiff = scan
        assertTrue("fixture must exceed the limit", tiff.size > Drop.MAX_FILE)
        val files = mapOf(
            "scan.tiff" to File(core.ctx.cacheDir, "scan.tiff").apply { writeBytes(tiff) },
            "notes.txt" to File(core.ctx.cacheDir, "notes.txt").apply { writeBytes(ByteArray(Drop.MAX_FILE + 1) { 'a'.code.toByte() }) },
        )
        val opened = mutableListOf<String>()
        val provider = object : ContentProvider() {
            private fun file(uri: Uri) = files.getValue(uri.lastPathSegment!!)
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?) =
                MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                    addRow(arrayOf<Any?>(file(uri).name, file(uri).length()))
                }
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
                opened.add(uri.lastPathSegment!!)
                return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY)
            }
            override fun getType(uri: Uri): String = "application/octet-stream"
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        core.drop.postFiles("*", listOf(Uri.parse("content://$authority/scan.tiff"), Uri.parse("content://$authority/notes.txt")))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals("the TIFF is admitted and read, the text is refused on size", listOf("scan.tiff"), opened)
        assertEquals(
            tr("Too large for Drop (5 MB at most): {names}. Send it from Files instead.", "names" to "scan.tiff, notes.txt"),
            core.drop.note,
        )
        assertTrue(core.drop.view().none { it.file != null })
    }

    // A picture is read up to 64 MB; over that it is refused with the picture cap's own sentence, not the
    // 5 MB one that a text file or an unconvertible TIFF keeps.
    @Test fun pictureOverThePictureCapIsNamedWithThe64MbSentence() = withCore { core ->
        val authority = "com.twindesk.test.hugepicture"
        val huge = 64L * 1024 * 1024 + 1
        val opened = mutableListOf<String>()
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?) =
                MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
                    addRow(arrayOf<Any?>("huge.png", huge))
                }
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
                opened.add(uri.lastPathSegment!!)
                throw FileNotFoundException(uri.toString())
            }
            override fun getType(uri: Uri): String = "image/png"
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        core.drop.postFiles("*", listOf(Uri.parse("content://$authority/docs/huge.png")))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals("a picture over its cap is refused on size, not read", emptyList<String>(), opened)
        assertEquals(tr("Too large for Drop (64 MB at most): {names}. Send it from Files instead.", "names" to "huge.png"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    // The provider reports no size, so the picture is read up to the cap and refused there: one byte over
    // 64 MB is not posted and keeps the 64 MB sentence, not the 5 MB one.
    @Test fun pictureOneByteOverThePictureCapWithNoReportedSizeKeepsThe64MbSentence() = withCore { core ->
        val authority = "com.twindesk.test.nosizepicture"
        val cap = 64L * 1024 * 1024
        val backing = File(core.ctx.cacheDir, "nosize.png")
        backing.outputStream().use { out ->
            val chunk = ByteArray(1024 * 1024)
            var remaining = cap + 1
            while (remaining > 0) {
                val n = minOf(chunk.size.toLong(), remaining).toInt()
                out.write(chunk, 0, n)
                remaining -= n
            }
        }
        val opened = mutableListOf<String>()
        val provider = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?) =
                MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME)).apply {
                    addRow(arrayOf<Any?>("nosize.png"))
                }
            override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
                opened.add(uri.lastPathSegment!!)
                return ParcelFileDescriptor.open(backing, ParcelFileDescriptor.MODE_READ_ONLY)
            }
            override fun getType(uri: Uri): String = "image/png"
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        }
        provider.attachInfo(core.ctx, ProviderInfo().apply { this.authority = authority })
        ShadowContentResolver.registerProviderInternal(authority, provider)
        core.drop.postFiles("*", listOf(Uri.parse("content://$authority/docs/nosize.png")))
        waitUntil { core.drop.note.isNotEmpty() }
        assertEquals("a picture with no reported size is read up to the cap", listOf("nosize.png"), opened)
        assertEquals(tr("Too large for Drop (64 MB at most): {names}. Send it from Files instead.", "names" to "nosize.png"), core.drop.note)
        assertTrue(core.drop.view().none { it.file != null })
    }

    // Only the seeded source bytes are shared. Each case still writes its own files
    // and exercises the real native decoders and JPEG encoder.
    private companion object {
        val picture by lazy { noisePng(1500, 1500) }
        val scan by lazy { noiseTiff(1500, 1500) }

        private fun noisePng(w: Int, h: Int): ByteArray {
            val rnd = Random(1)
            val px = IntArray(w * h) { 0xFF000000.toInt() or rnd.nextInt(0x1000000) }
            val bmp = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
            return ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        }

        // An uncompressed 8-bit RGB TIFF: header, one IFD of the tags a scanner writes, then the pixels.
        private fun noiseTiff(w: Int, h: Int): ByteArray {
            val rnd = Random(1)
            val pixels = ByteArray(w * h * 3) { rnd.nextInt(256).toByte() }
            val bitsAt = 8 + 2 + 12 * 12 + 4
            val xResAt = bitsAt + 6
            val yResAt = xResAt + 8
            val stripAt = yResAt + 8
            val out = ByteArrayOutputStream()
            fun u16(v: Int) { out.write(v and 0xFF); out.write((v ushr 8) and 0xFF) }
            fun u32(v: Int) { u16(v and 0xFFFF); u16((v ushr 16) and 0xFFFF) }
            out.write('I'.code); out.write('I'.code); u16(42); u32(8)
            u16(12)
            fun entry(tag: Int, type: Int, count: Int, value: Int) { u16(tag); u16(type); u32(count); u32(value) }
            entry(256, 4, 1, w) // ImageWidth
            entry(257, 4, 1, h) // ImageLength
            entry(258, 3, 3, bitsAt) // BitsPerSample
            entry(259, 3, 1, 1) // Compression: none
            entry(262, 3, 1, 2) // PhotometricInterpretation: RGB
            entry(273, 4, 1, stripAt) // StripOffsets
            entry(277, 3, 1, 3) // SamplesPerPixel
            entry(278, 4, 1, h) // RowsPerStrip
            entry(279, 4, 1, pixels.size) // StripByteCounts
            entry(282, 5, 1, xResAt) // XResolution
            entry(283, 5, 1, yResAt) // YResolution
            entry(284, 3, 1, 1) // PlanarConfiguration: chunky
            u32(0) // no next IFD
            u16(8); u16(8); u16(8) // BitsPerSample
            u32(72); u32(1) // XResolution
            u32(72); u32(1) // YResolution
            out.write(pixels)
            return out.toByteArray()
        }
    }

    private fun waitUntil(check: () -> Boolean) {
        val end = System.nanoTime() + 20_000_000_000
        while (!check()) {
            assertTrue("Timed out waiting for Drop", System.nanoTime() < end)
            Thread.sleep(10)
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val context = RuntimeEnvironment.getApplication()
        val room = File(context.filesDir, "drop")
        room.deleteRecursively()
        val core = core(context)
        try { core.drop.setOn(true); block(core) } finally {
            core.drop.onClosed()
            core.bg.shutdownNow()
            core.bg.awaitTermination(2, java.util.concurrent.TimeUnit.SECONDS)
            core.timers.shutdownNow()
            (Link::class.java.getDeclaredField("exec").apply { isAccessible = true }.get(core.link) as ExecutorService).shutdownNow()
            room.deleteRecursively()
        }
    }
}
