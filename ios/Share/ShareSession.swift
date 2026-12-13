// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One share-sheet session's staged files: everything it writes is under its own folder, and only
// that folder is ever removed. Cancel closes it before the folder goes, so a provider or network
// callback that answers late can neither write a file, finish the request, nor touch a newer
// session's files.
import Foundation

final class ShareSession {
    let id: UUID
    let root: URL
    private let fm: FileManager
    private let lock = NSLock()
    private var active = false
    private var cancelled = false

    init(root: URL = FileManager.default.temporaryDirectory, id: UUID = UUID(), fm: FileManager = .default) {
        self.root = root
        self.id = id
        self.fm = fm
    }

    /// This session's folder: the only place it writes, and the only place it removes.
    var directory: URL { root.appendingPathComponent(id.uuidString, isDirectory: true) }

    /// True until the person cancels or the request finishes.
    var isOpen: Bool { lock.lock(); defer { lock.unlock() }; return active }

    func begin() {
        lock.lock(); defer { lock.unlock() }
        guard !cancelled, !active else { return }
        active = true
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// A per-item folder. nil once the session closed: a late callback creates nothing.
    func subdirectory(_ name: String) -> URL? {
        lock.lock(); defer { lock.unlock() }
        guard active else { return nil }
        let dir = directory.appendingPathComponent(Self.clean(name), isDirectory: true)
        guard (try? fm.createDirectory(at: dir, withIntermediateDirectories: true)) != nil else { return nil }
        return dir
    }

    /// Copies a shared payload to a staged path. Refused once closed, or for a path outside this
    /// session's folder (a stale callback retargeted at another session).
    func stage(_ source: URL, to dest: URL) -> Bool {
        guard claim(dest) else { return false }
        return settle(dest, (try? fm.copyItem(at: source, to: dest)) != nil)
    }

    func stage(_ data: Data, to dest: URL) -> Bool {
        guard claim(dest) else { return false }
        return settle(dest, (try? data.write(to: dest)) != nil)
    }

    /// A file the extension finished sending. A path outside this session's folder is ignored.
    func remove(_ url: URL) {
        lock.lock(); defer { lock.unlock() }
        guard Self.isInside(url, directory) else { return }
        try? fm.removeItem(at: url)
    }

    /// The person cancelled: no callback may write or complete after this, and the staged files
    /// go. False when it was already closed, so a late callback does not act a second time.
    @discardableResult
    func cancel() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard active else { return false }
        active = false
        cancelled = true
        try? fm.removeItem(at: directory)
        return true
    }

    /// The request finished: the same close and removal, without the cancel.
    @discardableResult
    func finish() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard active else { return false }
        active = false
        try? fm.removeItem(at: directory)
        return true
    }

    /// The lock is held for the check only: a big copy must not block a cancel.
    private func claim(_ dest: URL) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return active && Self.isInside(dest, directory)
    }

    /// True only while the session is still open: a copy that outlived a cancel is removed.
    private func settle(_ dest: URL, _ wrote: Bool) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard wrote else { return false }
        guard active else { try? fm.removeItem(at: dest); return false }
        return true
    }

    private static func clean(_ name: String) -> String {
        let base = (name as NSString).lastPathComponent
        return base.isEmpty || base == "." || base == ".." ? "Shared item" : base
    }

    private static func isInside(_ url: URL, _ dir: URL) -> Bool {
        url.standardizedFileURL.path.hasPrefix(dir.standardizedFileURL.path + "/")
    }
}
