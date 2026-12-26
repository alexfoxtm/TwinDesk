// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.nio.file.Files.createSymbolicLink
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ExecutorService
import javax.net.ssl.SSLContext
import kotlin.io.path.ExperimentalPathApi
import kotlin.io.path.createTempDirectory
import kotlin.io.path.deleteRecursively

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, shadows = [ShadowEnvironmentManager::class])
class FsBrowseDavBenchmarkTest {
    // Time only the actual operation. Report medians, never gate correctness on host load.
    private fun <T> measure(name: String, run: () -> T): T {
        var result = run() // Warm the same tree once before the 15 timed samples.
        val times = LongArray(15)
        for (i in times.indices) {
            val start = System.nanoTime()
            result = run()
            times[i] = System.nanoTime() - start
        }
        println("$name medianMs=${times.sorted()[times.size / 2] / 1e6} ns=${times.toList()}")
        return result
    }

    @OptIn(ExperimentalPathApi::class)
    @Test fun listingSavingAndDepthOneKeepMetadataAndExcludeLinks() {
        val core = core()
        val tmp = createTempDirectory("browse")
        try {
            val root = tmp.resolve("storage").toFile().apply { mkdir() }
            val dir = root.resolve("docs").apply { mkdir() }
            val files = ArrayList<File>()
            fun file(parent: File, name: String) {
                files += parent.resolve(name).apply { writeText(name) }
            }
            repeat(2000) { file(dir, "f$it.txt") }
            val folders = List(60) { i ->
                dir.resolve("d$i").apply {
                    mkdir()
                    repeat(100) { file(this, if (it == 0) ".hidden" else "child$it") }
                }
            }
            val outside = tmp.resolve("outside").toFile().apply { mkdir() }
            val other = outside.resolve("other").apply { writeText("outside") }
            for (parent in listOf(dir, folders.first())) {
                for ((i, target) in listOf(files.first(), folders.last(), other, outside).withIndex())
                    createSymbolicLink(parent.resolve("link$i").toPath(), target.toPath())
            }
            val entries = dir.listFiles()!!.filterNot { it.name.startsWith("link") }
            (entries.sortedBy { it.name } + dir).forEachIndexed { i, f ->
                assertTrue(f.setLastModified(1704164645123L + i * 87654321L))
            }
            val browse = FsBrowse(core).apply { write("root", root) }
            val request = JSONObject().put("path", "docs")
            val paths = JSONArray().put("docs").put("docs/link1").put("docs/link3/other")
            val dav = Dav(root, "s", "v", SSLContext.getDefault()) { true }
            val type = Class.forName(Dav::class.java.name + "\$Body")
            val body = type.getDeclaredConstructor(Dav::class.java, InputStream::class.java, Map::class.java)
                .apply { isAccessible = true }.newInstance(dav, ByteArray(0).inputStream(), emptyMap<String, String>())
            val handle = Dav::class.java.getDeclaredMethod("handle", String::class.java, String::class.java,
                Map::class.java, type, OutputStream::class.java).apply { isAccessible = true }
            val depth = mapOf("depth" to "1")
            val listing = measure("list") { browse.list(request) }.getJSONArray("items")
            val saved = measure("saveItems") { browse.saveItems(paths) }
            val response = measure("PROPFIND") {
                ByteArrayOutputStream().also { handle.invoke(dav, "PROPFIND", "/s/v/docs", depth, body, it) }
            }.toString("UTF-8")

            assertEquals(2060, listing.length())
            assertEquals(entries.size, listing.length())
            entries.forEachIndexed { i, f ->
                val item = listing.getJSONObject(i)
                assertEquals(f.name, item.getString("name"))
                assertEquals(f.lastModified(), item.getLong("at"))
                assertEquals(f.isDirectory, item.getBoolean("dir"))
                if (f.isDirectory) assertEquals(99, item.getInt("n")) else assertEquals(f.length(), item.getLong("size"))
            }
            assertEquals(8000, saved.size)
            val expected = files.map { Files.Item(Uri.fromFile(it), it.name, it.length(), it.relativeTo(root).path) }
            assertEquals(expected.sortedBy { it.rel }, saved.sortedBy { it.rel })

            assertTrue(response.startsWith("HTTP/1.1 207 "))
            val contentLength = response.substringAfter("Content-Length: ").substringBefore("\r\n").toInt()
            assertEquals(contentLength, response.substringAfter("\r\n\r\n").toByteArray().size)
            val rows = response.split("<D:response>").drop(1)
            assertEquals(2061, rows.size)
            fun utc(pattern: String) = SimpleDateFormat(pattern, Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            val http = utc("EEE, dd MMM yyyy HH:mm:ss 'GMT'")
            val iso = utc("yyyy-MM-dd'T'HH:mm:ss'Z'")
            (listOf(dir) + entries).forEachIndexed { i, f ->
                val row = rows[i]
                val date = Date(f.lastModified())
                assertTrue(row.contains("<D:displayname>${f.name}</D:displayname>"))
                assertEquals(f.isDirectory, row.contains("<D:collection/>"))
                if (!f.isDirectory) assertTrue(row.contains("<D:getcontentlength>${f.length()}</D:getcontentlength>"))
                assertTrue(row.contains("<D:getlastmodified>${http.format(date)}</D:getlastmodified>"))
                assertTrue(row.contains("<D:creationdate>${iso.format(date)}</D:creationdate>"))
            }
            // Comparable across temporary roots, including the complete DAV response (no volume quota).
            for (value in listOf(listing.toString(), saved.joinToString { "${it.rel}:${it.size}" }, response))
                println("sha256=${Proto.sha256(value.toByteArray()).hex()}")
        } finally {
            (core.link.read("exec") as ExecutorService).shutdownNow()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            tmp.deleteRecursively()
        }
    }
}
