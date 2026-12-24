// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Update check (shared/updates.js on the computers): reads TwinDesk's recent GitHub releases
// (newest first, prereleases included, since every fork build is published as one), takes the
// newest fork build above this app's, and picks this build's APK (the full one for TwinDesk with
// notifications, the standard one otherwise). An upstream release has no fork build, so it is
// never offered. Update installs it in place, over this
// one (PackageInstaller: same package, same signing key, so settings and permissions stay): the
// APK is downloaded, checked against the SHA-256 GitHub gives for it, and handed to Android, which
// asks once to confirm (and, the first time, to allow TwinDesk to install apps). On Android 12 and
// later, once TwinDesk installed itself, later updates need no confirmation.
//   prefs: updates.auto (check 15 s after start and every 6 hours), updates.notified (the last
//   version a notification announced, so each one is told once), updates.install (download a new
//   version by itself and install it when no computer is connected).
package com.twindesk.android

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File
import java.security.MessageDigest
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

class Updates(private val core: Core) {
    data class Apk(val name: String, val url: String, val size: Long = 0, val digest: String = "")
    val fork = ForkUpdate(core, ::installFork)

    @Volatile var checking = false; private set
    @Volatile var latest = ""; private set
    @Volatile var available = false; private set
    @Volatile var download: Apk? = null; private set
    @Volatile var releaseUrl = RELEASES; private set
    @Volatile var noReleases = false; private set
    @Volatile var error = ""; private set
    @Volatile var checkedAt = 0L; private set
    // In place: stage "" | "downloading" | "ready" (downloaded) | "installing" (with Android).
    @Volatile var stage = ""; private set
    @Volatile var progress = 0f; private set
    @Volatile var installError = ""; private set
    private var file: File? = null
    private var fileFor = ""

    // The installed build travels with the version: the fork's build number is global, so a tag
    // with an older build (3.3.4-171 or 3.3.5-1 over an installed 3.3.4-172) is not an update,
    // whatever its marketing version.
    val current: String get() = installedVersion(BuildConfig.VERSION_NAME, BuildConfig.FORK_BUILD)
    var auto: Boolean
        get() = core.store.flag("updates.auto", true)
        set(on) { core.store.setFlag("updates.auto", on); start(); core.changed() }

    // Install new versions by themselves (off until switched on).
    var install: Boolean
        get() = core.store.flag("updates.install", false)
        set(on) { core.store.setFlag("updates.install", on); if (on && available) core.bg.execute { autoInstall() }; core.changed() }

    private var timer: ScheduledFuture<*>? = null

    // Start (or stop) the automatic checks after the setting changed.
    fun start() {
        timer?.cancel(false)
        if (!BuildConfig.UPDATER) return // the F-Droid build: F-Droid updates it
        timer = if (auto) core.bg.scheduleWithFixedDelay({ check(false) }, FIRST_DELAY, EVERY, TimeUnit.MILLISECONDS) else null
    }

    fun checkNow() = core.bg.execute { check(true) }

    private fun check(manual: Boolean) {
        if (checking) return
        checking = true
        error = ""
        core.changed()
        try {
            val req = Request.Builder().url(API)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "TwinDesk/$current")
                .build()
            http.newCall(req).execute().use { res ->
                if (res.code == 404) {
                    latest = ""; available = false; download = null; releaseUrl = RELEASES; noReleases = true
                    checkedAt = System.currentTimeMillis()
                    return
                }
                if (!res.isSuccessful) throw Exception(if (res.code == 403) tr("GitHub is busy, try again later") else tr("GitHub answered {code}", "code" to res.code))
                val answer = JSONArray(res.body.string())
                val rel = newest(answer, current, BuildConfig.NOTIF_LISTENER)
                if (rel == null) {
                    // Nothing recent is a fork build above this one: no offer, not even a download.
                    latest = ""; available = false; download = null; releaseUrl = RELEASES
                    noReleases = answer.length() == 0
                    checkedAt = System.currentTimeMillis()
                    return
                }
                latest = rel.latest
                available = rel.available
                download = rel.download
                releaseUrl = rel.page.ifEmpty { RELEASES }
                noReleases = false
                checkedAt = System.currentTimeMillis()
            }
            if (stage == "ready" && download?.url != fileFor) { stage = ""; file = null } // a newer release than the download
            if (available && install) core.bg.execute { autoInstall() }
            if (available && core.store.prefsString("updates.notified", "") != latest) {
                core.store.setPrefsString("updates.notified", latest)
                Notify.update(core.ctx, latest, current)
            }
        } catch (e: Exception) {
            if (manual) error = e.message ?: tr("Couldn’t reach GitHub")
        } finally {
            checking = false
            core.changed()
        }
    }

    // The URL for Download: this build's APK, else the release page.
    val url: String get() = download?.takeIf { available }?.url ?: releaseUrl

    fun open() {
        core.ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    // ---- in place ----

    // Update: downloaded (or the download reused) and installed over this TwinDesk.
    fun installNow() { if (BuildConfig.UPDATER) core.bg.execute { installInPlace(asked = true) } }

    private fun allowed(): Boolean = core.ctx.packageManager.canRequestPackageInstalls()

    @Synchronized
    private fun installInPlace(asked: Boolean) {
        val d = download?.takeIf { available } ?: return
        if (stage == "downloading" || stage == "installing") return
        if (!allowed()) {
            // Android's "Install unknown apps" for TwinDesk, once: then Update again.
            installError = tr("Allow TwinDesk to install apps, then tap Install now again")
            core.changed()
            if (asked) runCatching {
                core.ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + core.ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            return
        }
        try {
            val f = fetch(d)
            stage = "installing"; installError = ""; core.changed()
            commit(f)
        } catch (e: Exception) {
            stage = if (file != null) "ready" else ""
            installError = e.message ?: tr("The update didn’t install")
            core.changed()
        }
    }

    private fun fetch(d: Apk): File {
        file?.takeIf { stage == "ready" && fileFor == d.url && it.exists() }?.let { return it }
        val dir = File(core.ctx.cacheDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() } // one update's file at a time
        val out = File(dir, d.name.replace(Regex("[^\\w.@+-]"), "_"))
        val part = File(dir, out.name + ".part")
        stage = "downloading"; progress = 0f; installError = ""; core.changed()
        val sha = MessageDigest.getInstance("SHA-256")
        var got = 0L
        downloads.newCall(Request.Builder().url(d.url).header("User-Agent", "TwinDesk/$current").build()).execute().use { res ->
            if (!res.isSuccessful) throw Exception(tr("The download failed ({code})", "code" to res.code))
            val total = res.body.contentLength().takeIf { it > 0 } ?: d.size
            var said = 0L
            res.body.byteStream().use { inp ->
                part.outputStream().use { o ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = inp.read(buf)
                        if (n < 0) break
                        o.write(buf, 0, n); sha.update(buf, 0, n); got += n
                        if (total > 0 && got - said > total / 100) { said = got; progress = got.toFloat() / total; core.changed() }
                    }
                }
            }
        }
        val hex = sha.digest().joinToString("") { "%02x".format(it) }
        val want = d.digest.removePrefix("sha256:").lowercase()
        if ((want.length == 64 && hex != want) || (want.length != 64 && d.size > 0 && got != d.size)) {
            part.delete()
            throw Exception(tr("The download didn’t match the release’s file"))
        }
        part.renameTo(out)
        file = out; fileFor = d.url; stage = "ready"; progress = 1f; core.changed()
        return out
    }

    // The APK goes to Android's installer; its answer comes to UpdateReceiver.
    private fun installFork(f: File, version: String): String? {
        if (!allowed()) {
            runCatching {
                core.ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + core.ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            return tr("Allow TwinDesk to install apps, then tap Install now again")
        }
        commit(f, forkVersion = version)
        return null
    }

    private fun commit(f: File, forkVersion: String? = null) {
        val pi = core.ctx.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(core.ctx.packageName)
            setSize(f.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(if (forkVersion != null)
                PackageInstaller.SessionParams.USER_ACTION_REQUIRED else PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = pi.createSession(params)
        try {
            pi.openSession(id).use { s ->
                s.openWrite("base.apk", 0, f.length()).use { o ->
                    f.inputStream().use { it.copyTo(o) }
                    s.fsync(o)
                }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                val result = Intent(core.ctx, UpdateReceiver::class.java).setPackage(core.ctx.packageName)
                if (forkVersion != null) result.putExtra(UpdateReceiver.FORK_VERSION, forkVersion)
                val back = PendingIntent.getBroadcast(core.ctx, id, result, flags)
                s.commit(back.intentSender)
            }
        } catch (e: Exception) { runCatching { pi.abandonSession(id) }; throw e }
    }

    // Android's answer (UpdateReceiver). Success never comes back here: the new version replaces this process.
    fun installAnswer(ok: Boolean, waiting: Boolean, message: String, fromFork: Boolean) {
        if (fromFork) { fork.installAnswer(ok, waiting, message); return }
        if (waiting) return
        stage = if (file?.exists() == true) "ready" else ""
        installError = if (ok) "" else message.ifEmpty { tr("The update didn’t install") }
        core.changed()
    }

    // Install automatically: downloaded now, installed when no computer is connected (checked every
    // 10 minutes until then). Android may still ask to confirm; then a notification says so.
    private fun autoInstall() {
        if (!install || !available || stage.isNotEmpty() && stage != "ready") return
        if (!allowed()) return
        try { fetch(download ?: return) } catch (e: Exception) { stage = ""; installError = e.message ?: ""; core.changed(); return }
        if (core.host != null) { core.bg.schedule({ autoInstall() }, 10, TimeUnit.MINUTES); return }
        installInPlace(asked = false)
    }

    // What the newest fork release says for this app: its tag, whether it is newer, this build's
    // APK, and its release page.
    class Release(val latest: String, val available: Boolean, val download: Apk?, val page: String = "")

    companion object {
        // The release check: a short answer, or none.
        internal val http by lazy { OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build() }
        // The APK: callTimeout covers the body too, so only a download that stops arriving ends.
        internal val downloads by lazy { http.newBuilder().callTimeout(0, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build() }

        private const val REPO = "alexfoxtm/TwinDesk"
        private const val PER_PAGE = 30
        // The release list, not releases/latest: the fork publishes every build as a prerelease,
        // and Latest skips prereleases.
        internal const val API = "https://api.github.com/repos/$REPO/releases?per_page=$PER_PAGE"
        const val RELEASES = "https://github.com/$REPO/releases"
        private const val FIRST_DELAY = 15_000L
        private const val EVERY = 6 * 60 * 60 * 1000L

        private class Version(val nums: List<Int>, val pre: String, val build: Int?)

        // "v1.2.3" / "1.2" / "1.2.3-beta.1" / the fork's "1.2.3-168" build tag; null when it isn't a version.
        private fun parse(v: String): Version? {
            val m = Regex("""^v?(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z.-]+))?""").find(v.trim()) ?: return null
            var pre = m.groupValues[2]
            var build: Int? = null
            // A numeric suffix is the fork's build number, not a pre-release ("-beta.1" stays one).
            if (pre.isNotEmpty() && pre.all { it in '0'..'9' }) {
                val n = pre.toIntOrNull()
                if (n != null) { build = n; pre = "" }
            }
            return Version(m.groupValues[1].split('.').map { it.toInt() }, pre, build)
        }

        // > 0 when a is newer than b. A pre-release is older than the same version without one.
        // A fork build number is global across the fork, so when both sides carry one it decides
        // first: v3.3.5-1 is not newer than an installed build 172 (1 <= 172) even though 3.3.5
        // sorts above 3.3.4, and marketing only orders tags with the same build. A tag without a
        // build is not a fork build, so it still compares by marketing version.
        fun compare(a: String, b: String): Int {
            val x = parse(a) ?: return 0
            val y = parse(b) ?: return 0
            val xb = x.build
            val yb = y.build
            if (xb != null && yb != null) {
                val d = xb.compareTo(yb)
                if (d != 0) return d
            }
            for (i in 0 until maxOf(x.nums.size, y.nums.size)) {
                val d = x.nums.getOrElse(i) { 0 } - y.nums.getOrElse(i) { 0 }
                if (d != 0) return d
            }
            if (x.pre != y.pre) {
                if (x.pre.isEmpty()) return 1
                if (y.pre.isEmpty()) return -1
                return x.pre.compareTo(y.pre)
            }
            if (x.pre.isNotEmpty()) return 0
            if (x.build == null && y.build == null) return 0
            return (x.build ?: 0).compareTo(y.build ?: 0)
        }

        // The installed side of an update check: the app's version plus its fork build ("3.3.4-172"),
        // so a release tag with an older build is not newer. Without a usable build it stays the
        // marketing version, exactly as before.
        fun installedVersion(version: String, build: Int): String {
            val v = version.trim()
            val p = parse(v) ?: return v
            if (p.pre.isNotEmpty() || p.build != null || build <= 0) return v
            return "$v-$build"
        }

        // A fork release's tag is exactly v<major>.<minor>.<patch>-<build>: digits only, no leading
        // zero and no trailing text. v3.3.4-173 is one; 3.3.4-173 (no v), v3.3.4-173x,
        // v3.3.4-173.1, v3.3.4-173-full, a marketing-only v3.3.5 and a named v3.3.4-beta.1 are not.
        private val FORK_TAG = Regex("""^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(0|[1-9]\d*)$""")

        // A tag that names an installable fork build: its version without the leading v, and the
        // build. Every part must fit an Int and the build must be 1-9999, so an overflowing or
        // out-of-range tag is refused here, before any APK is looked at.
        private class ForkTag(val version: String, val build: Int)

        private fun forkTag(tag: String): ForkTag? {
            val m = FORK_TAG.matchEntire(tag) ?: return null
            val parts = (1..4).map { m.groupValues[it].toIntOrNull() ?: return null }
            val build = parts[3]
            if (build !in 1..9999) return null
            return ForkTag(tag.removePrefix("v"), build)
        }

        // The newest canonical fork build above the installed one, from GitHub's recent releases
        // (newest first, prereleases included). Null when none qualifies. A draft, a tag that is
        // not a strict fork build (so an upstream release is never offered), a release with no APK,
        // and a build at or below the installed one are skipped. The build is global, so the
        // highest one wins, wherever it sits in the list.
        internal fun newest(releases: JSONArray, current: String, full: Boolean): Release? {
            val installed = parse(current)?.build ?: return null
            var best: Release? = null
            var bestBuild = installed
            for (i in 0 until releases.length()) {
                val r = releases.optJSONObject(i) ?: continue
                if (r.optBoolean("draft", false)) continue
                val raw = r.optString("tag_name").ifEmpty { r.optString("name") }
                val build = forkTag(raw)?.build ?: continue
                if (build <= bestBuild) continue
                val rel = release(r, current, full) ?: continue
                // A release with no APK for this build is skipped, never offered as a dead
                // download: an older release with its APK can still be the update (#220).
                if (rel.download == null) continue
                best = rel
                bestBuild = build
            }
            return best
        }

        // One GitHub release: its tag without the leading v, whether it is newer than current, and
        // this build's APK. Null when the tag does not name a fork build. The build is global
        // (Android's versionCode is 100000 + build), so only a strictly newer build is an update:
        // an equal build is refused even when its marketing version is higher, and an unknown
        // installed build is never assumed older. The APK is picked only then.
        internal fun release(r: JSONObject, current: String, full: Boolean): Release? {
            val raw = r.optString("tag_name").ifEmpty { r.optString("name") }
            val fork = forkTag(raw) ?: return null
            val installed = parse(current)?.build
            val newer = installed != null && fork.build > installed
            return Release(fork.version, newer, if (newer) pickApk(r.optJSONArray("assets"), full, raw) else null,
                r.optString("html_url"))
        }

        // The phone APK names build-android.yml publishes, case as written there:
        // TwinDesk-<versionName>.apk (standard) and TwinDesk-<versionName>-full.apk (full).
        // TwinDesk-TV-<versionName>.apk is the separate TV app and matches neither, nor does any
        // other .apk. The file must sit on this exact tag's download path, so an asset of another
        // release is refused however it is named, and a size that is given must be a positive whole
        // number.
        internal fun pickApk(assets: org.json.JSONArray?, full: Boolean, tag: String): Apk? {
            if (assets == null) return null
            val version = tag.removePrefix("v").removePrefix("V").substringBefore('-')
            val name = if (full) "TwinDesk-$version-full.apk" else "TwinDesk-$version.apk"
            for (i in 0 until assets.length()) {
                val a = assets.optJSONObject(i) ?: continue
                if (a.optString("name") != name) continue
                val url = a.optString("browser_download_url")
                if (url != "$RELEASES/download/$tag/$name") continue
                val sizeValue = a.opt("size")
                var size = 0L
                if (sizeValue != null && sizeValue != JSONObject.NULL) {
                    val n = sizeValue as? Number ?: continue
                    size = n.toLong()
                    if (!n.toDouble().isFinite() || n.toDouble() != size.toDouble() || size <= 0) continue
                }
                return Apk(name, url, size, a.optString("digest"))
            }
            return null
        }
    }
}

// Android's installer answers an update (Updates.commit): it needs the person's OK (shown now when
// TwinDesk is on screen, else as a notification), it failed, or it's done (this process is replaced).
class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val core = Core.get(ctx)
        val forkVersion = intent.getStringExtra(FORK_VERSION)
        val version = forkVersion ?: core.updates.latest
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirm = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else intent.getParcelableExtra(Intent.EXTRA_INTENT)) ?: return
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (MainActivity.shown) runCatching { ctx.startActivity(confirm) }.onFailure { Notify.updateReady(ctx, confirm, version) }
            else Notify.updateReady(ctx, confirm, version)
            core.updates.installAnswer(ok = true, waiting = true, message = "", fromFork = forkVersion != null)
            return
        }
        val ok = status == PackageInstaller.STATUS_SUCCESS
        core.updates.installAnswer(ok, waiting = false, message = if (status == PackageInstaller.STATUS_FAILURE_ABORTED) tr("The update was cancelled") else intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "",
            fromFork = forkVersion != null)
    }

    companion object { const val FORK_VERSION = "com.twindesk.android.FORK_INSTALL_VERSION" }
}
