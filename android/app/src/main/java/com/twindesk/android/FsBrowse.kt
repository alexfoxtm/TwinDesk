// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files on the computer (shared/ui-pfiles.js there): this phone's shared storage folder by folder,
// read and written by TwinDesk itself with All files access, so no ADB (Mount on the computer is
// the ADB way). fs.list a folder; fs.do mkdir, rename, move, delete; fs.save sends files and folders to
// the computer (as Send does); fs.expect puts the next batch the computer sends into a folder.
// Paths are relative to the storage's top and never leave it. Made by Hub only while it's on.
package com.twindesk.android

import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.system.OsConstants
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.DirectoryIteratorException
import java.nio.file.Files.isDirectory
import java.nio.file.Files.isSymbolicLink
import java.nio.file.Files.newDirectoryStream
import java.nio.file.Files.readAttributes
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Future
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

// Shared across phone and DAV listings. Bound both workers and backlog, run overflow
// on the requesting thread, and release all workers when browsing stops.
internal const val BROWSE_THREADS = 6
internal val browseWorkers = ThreadPoolExecutor(BROWSE_THREADS, BROWSE_THREADS, 5, TimeUnit.SECONDS, ArrayBlockingQueue(32),
    { task -> Thread(task, "td-browse").apply { isDaemon = true } }, ThreadPoolExecutor.CallerRunsPolicy()
).apply { allowCoreThreadTimeOut(true) }

// Only for a direct child of a checked directory. One no-follow read supplies both the
// link check and metadata. A vanished or inaccessible entry is skipped.
internal fun Path.childAttributes(): BasicFileAttributes? = try {
    readAttributes(this, BasicFileAttributes::class.java, NOFOLLOW_LINKS).takeUnless { it.isSymbolicLink }
} catch (_: IOException) {
    null
}

// NOFOLLOW_LINKS covers the last segment. Discard results if a directory was
// replaced during its scan, including while waiting for a worker.
internal fun File.sameDirectory(before: BasicFileAttributes): Boolean {
    val now = toPath().childAttributes() ?: return false
    return now.isDirectory && now.fileKey() == before.fileKey()
}

class FsBrowse(private val core: Core) {
    private val root: File = Environment.getExternalStorageDirectory()

    private fun at(path: String): File? = at(root, path)

    private fun rel(f: File): String = f.absolutePath.removePrefix(root.absolutePath).trim('/')

    private fun cleanName(n: String): String? {
        val t = n.trim()
        return if (t.isEmpty() || t == "." || t == ".." || t.length > 255 || t.any { it == '/' || it < ' ' }) null else t
    }

    fun list(m: JSONObject): JSONObject {
        val path = m.str("path", 1000)
        val out = msg(Proto.T.FS_LIST, "path" to path)
        if (!allowed()) return out.put("error", "All files access is off for TwinDesk on this phone")
        val dir = at(root.canonicalFile, path)
        val before = dir?.toPath()?.childAttributes()
        if (dir == null || before?.isDirectory != true) return out.put("error", "That folder isn’t there any more").put("items", JSONArray())
        val hidden = m.optBoolean("hidden")
        val items = JSONArray()
        fun count(folder: File, attrs: BasicFileAttributes): Int {
            if (!folder.sameDirectory(attrs)) return 0
            return try {
                newDirectoryStream(folder.toPath()).use { children ->
                    children.count { (hidden || !it.fileName.toString().startsWith(".")) && it.childAttributes() != null }
                }
            } catch (_: IOException) {
                0
            } catch (_: DirectoryIteratorException) {
                0
            }
        }
        // at() has checked every segment and the canonical directory against storage.
        val children = dir.listFiles() ?: emptyArray()
        val counts = ArrayList<Pair<JSONObject, Future<Int>>>()
        for (f in children) {
            if (!hidden && f.name.startsWith(".")) continue
            val attrs = f.toPath().childAttributes() ?: continue
            val o = JSONObject().put("name", f.name).put("dir", attrs.isDirectory).put("at", attrs.lastModifiedTime().toMillis())
            when {
                !attrs.isDirectory -> o.put("size", attrs.size())
                children.size < 4 -> o.put("n", count(f, attrs))
                else -> counts.add(o to browseWorkers.submit<Int> { count(f, attrs) })
            }
            items.put(o)
            if (items.length() == 5000) break
        }
        // Only the caller writes JSON, in listing order.
        for ((o, count) in counts) o.put("n", count.get())
        if (!dir.sameDirectory(before)) return out.put("error", "That folder isn’t there any more").put("items", JSONArray())
        runCatching { StatFs(root.path).let { out.put("free", it.availableBytes).put("total", it.totalBytes) } }
        return out.put("items", items)
    }

    // mkdir {path, name} | rename {path, name} | move {path, to (destination folder)} | delete {path, paths}.
    fun act(m: JSONObject): JSONObject {
        val a = m.str("a", 20)
        val path = m.str("path", 1000)
        val done = { ok: Boolean, error: String, folder: String ->
            msg(Proto.T.FS_DONE, "ref" to m.str("ref", 60), "ok" to ok, "error" to error.ifEmpty { null }, "path" to folder)
        }
        if (!allowed()) return done(false, "All files access is off for TwinDesk on this phone", path)
        val f = at(path) ?: return done(false, "Not on this phone’s storage", path)
        val name = cleanName(m.str("name", 300))
        return when (a) {
            "mkdir" -> {
                if (name == null) return done(false, "That name won’t do", path)
                val d = File(f, name)
                if (occupied(d)) done(false, "$name is already there", path) else done(d.mkdirs(), if (d.isDirectory) "" else "Couldn’t make $name", path)
            }
            "rename" -> {
                val parent = rel(f.parentFile ?: root)
                if (name == null || f == root) return done(false, "That name won’t do", parent)
                val target = File(f.parentFile, name)
                if (occupied(target)) return done(false, "$name is already there", parent)
                val error = renameError(f, target, "Couldn’t rename ${f.name}")
                done(error.isEmpty(), error, parent)
            }
            "move" -> {
                val parent = rel(f.parentFile ?: root)
                val to = (m.opt("to") as? String)?.takeIf { it.length <= 1000 }
                    ?: return done(false, "Not on this phone’s storage", parent)
                val error = move(root, f, to) { from, target -> renameError(from, target, "Couldn’t move ${from.name}") }
                done(error.isEmpty(), error, parent)
            }
            "delete" -> {
                val paths = m.optJSONArray("paths") ?: JSONArray()
                val base = root.canonicalFile.toPath()
                val failed = (0 until paths.length()).count {
                    val item = at(root, paths.optString(it), unlinkLeaf = true)
                    item == null || item == root || !safeDelete(item, base)
                }
                done(failed == 0, if (failed == 0) "" else "Couldn’t delete ${Files.plural(failed, "item")}", path)
            }
            else -> done(false, "", path)
        }
    }

    private fun renameError(from: File, to: File, failure: String): String =
        when (NativeFiles.rename(from.absolutePath, to.absolutePath)) {
            0 -> ""
            OsConstants.EEXIST -> "${to.name} is already there"
            OsConstants.ENOSYS, OsConstants.EOPNOTSUPP, OsConstants.EINVAL -> "This storage doesn’t support safe renaming"
            else -> failure
        }

    // To the computer's Downloads, folders with what's in them (their paths kept).
    fun save(paths: JSONArray?) {
        if (!allowed()) return
        val items = saveItems(paths)
        if (items.isNotEmpty()) core.files.send(items, "send")
    }

    // Computer and phone requests share the same storage boundary and batch limit.
    internal fun saveItems(paths: JSONArray?): List<Files.Item> {
        val items = ArrayList<Files.Item>()
        val top = root.canonicalFile.toPath()
        fun collect(f: File, rel: String, parent: File) {
            val attrs = f.toPath().childAttributes() ?: return
            if (attrs.isDirectory) {
                val dir = runCatching { f.canonicalFile }.getOrNull() ?: return
                if (!dir.toPath().startsWith(top) || dir.toPath() == top) return
                val start = items.size
                for (child in dir.listFiles() ?: return) {
                    if (items.size >= 10000) break
                    collect(child, "$rel/${child.name}", parent)
                }
                if (!f.sameDirectory(attrs)) items.subList(start, items.size).clear()
            } else if (attrs.isRegularFile) {
                items += Files.Item(Uri.fromFile(File(parent, rel)), f.name, attrs.size(), rel)
            }
        }
        for (i in 0 until (paths?.length() ?: 0)) {
            val f = at(paths!!.optString(i)) ?: continue
            if (f == root) continue
            collect(f, f.name, f.parentFile ?: root)
            if (items.size >= 10000) break
        }
        return items
    }

    // The computer's next batch (its Upload) goes into this folder; the folder is listed again after.
    fun expect(batch: String, path: String) {
        if (batch.isEmpty() || !allowed()) return
        val dir = at(path)?.takeIf { it.isDirectory } ?: return
        core.files.expect(batch, Files.Target(false, dir, where = rel(dir).ifEmpty { tr("Storage") }) {
            core.send(msg(Proto.T.FS_DONE, "ok" to it.ok, "error" to if (it.ok) null else "Not everything arrived", "path" to path))
        })
    }

    companion object {
        private fun occupied(f: File) = isSymbolicLink(f.toPath()) || f.exists()

        private fun insideRoot(f: File, base: Path) = runCatching {
            f.canonicalFile.toPath().startsWith(base)
        }.getOrDefault(false)

        // Storage itself may be reached through a link. Below it only Delete may name a link,
        // and only as the last segment, to unlink it without resolving its target.
        private fun at(root: File, path: String, unlinkLeaf: Boolean = false): File? {
            val parts = path.split('/').filter { it.isNotEmpty() && it != "." }
            if (parts.any { it == ".." || it.any { c -> c < ' ' } }) return null
            var f = root
            for ((i, part) in parts.withIndex()) {
                f = File(f, part)
                if (isSymbolicLink(f.toPath())) return if (unlinkLeaf && i == parts.lastIndex) f else null
            }
            return f.takeIf { insideRoot(it, root.canonicalFile.toPath()) }
        }

        private fun safeDelete(f: File, base: Path): Boolean {
            if (isSymbolicLink(f.toPath())) {
                val parent = f.parentFile ?: return false
                return insideRoot(parent, base) && f.delete()
            }
            val real = runCatching { f.canonicalFile.toPath() }.getOrNull() ?: return false
            if (real == base || !real.startsWith(base)) return false
            if (isDirectory(f.toPath(), NOFOLLOW_LINKS)) {
                val children = f.listFiles() ?: return false
                if (!children.all { safeDelete(it, base) }) return false
            }
            return f.delete() || !occupied(f)
        }

        internal fun move(root: File, source: File, path: String, rename: (File, File) -> String): String {
            val folder = at(root, path) ?: return "Not on this phone’s storage"
            if (!folder.isDirectory) return "That folder isn’t there any more"
            val from = runCatching { source.canonicalFile.toPath() }.getOrNull() ?: return "Couldn’t move ${source.name}"
            val dest = runCatching { folder.canonicalFile.toPath() }.getOrNull() ?: return "Couldn’t move ${source.name}"
            if (from == root.canonicalFile.toPath() || dest.startsWith(from)) return "Couldn’t move ${source.name}"
            val target = File(folder, source.name)
            if (occupied(target)) return "${target.name} is already there"
            return rename(source, target)
        }

        // All files access (Android 11 and later; Files isn't offered before).
        fun allowed() = Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()
    }
}
