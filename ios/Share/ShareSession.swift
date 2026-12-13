// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One share-sheet session's staged files and its one ending: everything it writes is under its own
// folder, and only that folder is ever removed. The first of completion, cancel or timeout closes
// it, and only that answer dismisses the request, so a provider or network callback that answers
// late can neither write a file, complete or cancel a second time, nor touch a newer session's
// files.
import Foundation

final class ShareSession {
    /// How the share ended. The first answer wins; every later one is ignored.
    enum End: Equatable {
        case completed // the share is done: the request completes
        case cancelled // the person cancelled: the request cancels
        case timedOut // no answer, or a refused send: the card says why, then it completes
    }

    /// A card update from a callback. Progress belongs to the open share; the final card
    /// belongs to the answer that ended it, and neither outlives the request's dismissal.
    enum Card: Equatable {
        case progress
        case final(End)
    }

    let id: UUID
    let root: URL
    private let fm: FileManager
    private let lock = NSLock()
    private var active = false
    private var ended: End?
    private var cardShown = false
    private var dismissed = false

    init(root: URL = FileManager.default.temporaryDirectory, id: UUID = UUID(), fm: FileManager = .default) {
        self.root = root
        self.id = id
        self.fm = fm
    }

    /// This session's folder: the only place it writes, and the only place it removes.
    var directory: URL { root.appendingPathComponent(id.uuidString, isDirectory: true) }

    /// True until the person cancels, a timeout gives up, or the request finishes.
    var isOpen: Bool { lock.lock(); defer { lock.unlock() }; return active }

    func begin() {
        lock.lock(); defer { lock.unlock() }
        guard ended == nil, !active else { return }
        active = true
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    /// Runs `body` only while the session is open, with the check and the body in one step: a
    /// cancel or timeout cannot land between them, it runs after. The body must be quick and must
    /// not call back into the session (a send only queues its bytes; a start only schedules).
    @discardableResult
    func whileOpen(_ body: () -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard active else { return false }
        body()
        return true
    }

    /// Runs a card update only while it still belongs to this request: progress while it is
    /// open, the final card once for the ending that won and before the request is dismissed.
    /// A late callback gets false and its card never runs. The body must be quick and must not
    /// call back into the session.
    @discardableResult
    func update(_ card: Card, _ body: () -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        switch card {
        case .progress:
            guard active else { return false }
        case .final(let how):
            guard ended == how, !cardShown, !dismissed else { return false }
            cardShown = true
        }
        body()
        return true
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

    /// The one ending: completion, cancel or timeout closes the session and removes its files, and
    /// only the first answer is returned. A late callback gets nil, so it can neither complete the
    /// request nor clean a second time.
    @discardableResult
    func end(_ how: End) -> End? {
        lock.lock(); defer { lock.unlock() }
        guard active else { return nil }
        active = false
        ended = how
        try? fm.removeItem(at: directory)
        return how
    }

    /// The request's one dismissal: the first caller gets the ending, every later one nil, so the
    /// Done tap and a delayed completion cannot both dismiss it.
    func dismiss() -> End? {
        lock.lock(); defer { lock.unlock() }
        guard let ended = ended, !dismissed else { return nil }
        dismissed = true
        return ended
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
