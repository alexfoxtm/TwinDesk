// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.lang.management.ManagementFactory
import java.util.Random

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class AndroidCore2PerfTest {
    @Test fun iconBudgetMatchesTheSerializerDownToTheLastByte() {
        fun serialized(s: String) = JSONObject().put("icon", s).toString().toByteArray().size - 1
        val png = ByteArray(12 * 1024).also { Random(47).nextBytes(it) }
        val image = "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(png)
        for (s in listOf(image, "", "///", "</", "x\"\\\n", "앱📱", "\u0000", "\uD800")) {
            assertEquals(serialized(s), iconBytes(s))
        }
        val rows = listOf(PhoneAppRow("fixture.app", "App \"1\" 📱"))
        val names = phoneAppsResponse("v", null, rows = { rows }).toString()
        val limit = names.toByteArray().size + serialized(image)
        fun response(budget: Int) = phoneAppsResponse("v", null, budget = budget, rows = { rows },
            icon = { _, _ -> image })
        assertEquals(names, response(limit - 1).toString())
        val exact = response(limit)
        assertEquals(image, exact.getJSONArray("apps").getJSONObject(0).getString("icon"))
        assertEquals(limit, exact.toString().toByteArray().size)

        if (benchmark) paired("icon", 100, { serialized(image) }, { iconBytes(image) })
    }

    @Test @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun shorterScanAfterLargePageUsesOnlyItsOwnJpeg() {
        val random = Random(47)
        fun page(w: Int, h: Int) = Bitmap.createBitmap(IntArray(w * h) { random.nextInt() or 0xff000000.toInt() },
            w, h, Bitmap.Config.ARGB_8888)
        val large = page(640, 480)
        val small = page(37, 23)
        fun original(page: Bitmap): ByteArray {
            val out = ByteArrayOutputStream()
            check(page.compress(Bitmap.CompressFormat.JPEG, 82, out))
            return out.toByteArray()
        }
        val buffer = DocScanPdf.PageJpeg()
        for (page in listOf(large, small)) {
            val bytes = original(page)
            assertTrue(buffer.encode(page))
            assertArrayEquals(bytes, buffer.toByteArray())
            val expected = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)!!
            val actual = buffer.decode()!!
            assertTrue(expected.sameAs(actual))
            expected.recycle()
            actual.recycle()
        }
        if (benchmark) {
            paired("jpeg12", 1, {
                var total = 0
                repeat(12) { total += original(large).size }
                total
            }, {
                val jpeg = DocScanPdf.PageJpeg()
                var total = 0
                repeat(12) { check(jpeg.encode(large)); total += jpeg.size() }
                total
            })
        }
        large.recycle()
        small.recycle()
    }

    private val benchmark = System.getenv("TWINDESK_CORE2_BENCH") == "1"

    // Opt in to paired samples without a wall-clock threshold on shared build machines.
    private fun paired(name: String, count: Int, old: () -> Int, new: () -> Int) {
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val expected = old()
        fun sample(run: () -> Int): String {
            val start = bean.currentThreadCpuTime
            val bytes = bean.currentThreadAllocatedBytes
            repeat(count) { check(run() == expected) }
            return "${bean.currentThreadAllocatedBytes - bytes}B/${bean.currentThreadCpuTime - start}ns"
        }
        repeat(3) { sample(old); sample(new) }
        repeat(7) {
            val forward = it % 2 == 0
            val a = sample(if (forward) old else new)
            val b = sample(if (forward) new else old)
            println("$name x$count old=${if (forward) a else b} new=${if (forward) b else a}")
        }
    }
}
