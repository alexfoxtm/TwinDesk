// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The About page's version lines: the marketing version and the true fork build are two separate facts,
// each shown only when it is known. versionCode = 100_000 + fork build (android-tv/app/build.gradle.kts),
// so 100172 is build 172, shown padded to three digits as the other About screens show it; anything else,
// such as an old TV code, is not guessed at.
package com.twindesk.tv

object AboutVersion {
    const val FORK_BUILD_BASE = 100_000
    private val FORK_BUILDS = (FORK_BUILD_BASE + 1)..(FORK_BUILD_BASE + 9999)

    /** The fork build behind an Android versionCode, or null when that code is not one (old metadata). */
    fun forkBuild(versionCode: Int?): Int? =
        versionCode?.takeIf { it in FORK_BUILDS }?.minus(FORK_BUILD_BASE)

    /** One line per known fact, in order; an unknown fact gets no line, not a placeholder. */
    fun lines(versionName: String?, versionCode: Int?): List<String> = buildList {
        versionName?.trim()?.takeIf { it.isNotEmpty() }?.let { add("Version $it") }
        forkBuild(versionCode)?.let { add("Build " + it.toString().padStart(3, '0')) }
    }
}
