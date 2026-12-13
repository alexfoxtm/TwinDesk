// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The About page's version table: the marketing version and the true fork build are separate facts, a
// known one is shown without guessing the other, and a code outside the fork range (old metadata) never
// turns into a build number. 100172 is build 172, not the raw code.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Test

class AboutVersionTest {
    private class Case(val name: String, val versionName: String?, val versionCode: Int?, val lines: List<String>)

    private val cases = listOf(
        Case("current metadata: both facts", "3.3.4", 100172, listOf("Version 3.3.4", "Build 172")),
        Case("the first fork build", "3.3.4", 100001, listOf("Version 3.3.4", "Build 001")),
        Case("the last fork build", "3.3.4", 109999, listOf("Version 3.3.4", "Build 9999")),
        Case("only the build is known", null, 100172, listOf("Build 172")),
        Case("a blank name is not a version", "   ", 100172, listOf("Build 172")),
        Case("only the version is known", "3.3.4", null, listOf("Version 3.3.4")),
        Case("old TV metadata: no build is guessed", "3.3.4", 30300, listOf("Version 3.3.4")),
        Case("the base code alone is not a build", "3.3.4", 100000, listOf("Version 3.3.4")),
        Case("a code above the fork range", "3.3.4", 110000, listOf("Version 3.3.4")),
        Case("a negative code", "3.3.4", -100172, listOf("Version 3.3.4")),
        Case("nothing known: no line", null, null, emptyList()),
    )

    @Test
    fun linesTable() {
        for (c in cases) assertEquals(c.name, c.lines, AboutVersion.lines(c.versionName, c.versionCode))
    }

    private val builds = listOf(
        Triple<String, Int?, Int?>("the current code is build 172", 100172, 172),
        Triple("the first build", 100001, 1),
        Triple("the last build", 109999, 9999),
        Triple("the base alone is not a build", 100000, null),
        Triple("above the fork range", 110000, null),
        Triple("an old TV code", 30300, null),
        Triple("no code", null, null),
    )

    @Test
    fun forkBuildTable() {
        for ((name, code, build) in builds) assertEquals(name, build, AboutVersion.forkBuild(code))
    }
}
