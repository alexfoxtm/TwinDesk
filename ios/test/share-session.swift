// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The share extension's staging and one ending without a device, a share sheet or the app: a
// disposable directory of fake payloads stands in for the adapter/IO, and two sessions share it.
import Foundation
import Dispatch

@main
struct ShareSessionTests {
    static let fm = FileManager.default
    static var base: URL!

    /// Two threads read what the other wrote (the start and the ending).
    final class Box {
        private let lock = NSLock()
        private var values: [String: Bool] = [:]
        func set(_ key: String, _ value: Bool) { lock.lock(); values[key] = value; lock.unlock() }
        func get(_ key: String) -> Bool { lock.lock(); defer { lock.unlock() }; return values[key] ?? false }
    }

    static func payload(_ name: String, _ text: String) -> URL {
        let url = base.appendingPathComponent("payloads").appendingPathComponent(name)
        try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data(text.utf8).write(to: url)
        return url
    }

    static func exists(_ url: URL) -> Bool { fm.fileExists(atPath: url.path) }

    static func stage(_ session: ShareSession, _ name: String, _ text: String) -> URL? {
        stage(session, session.directory, name, text)
    }

    static func stage(_ session: ShareSession, _ dir: URL, _ name: String, _ text: String) -> URL? {
        let dest = dir.appendingPathComponent(name)
        return session.stage(payload(name, text), to: dest) ? dest : nil
    }

    /// 7. The ending arrives between the connection guard and its start: whileOpen is one step,
    /// so the start finishes first and the ending applies after it. A .ready or line callback
    /// after that does nothing, and the ended session neither writes into nor cleans a newer one.
    static func concurrentEnding(_ how: ShareSession.End) {
        let root = base.appendingPathComponent("atomic-\(UUID().uuidString)")
        try! fm.createDirectory(at: root, withIntermediateDirectories: true)
        let newer = ShareSession(root: root)
        newer.begin()
        let newerFile = stage(newer, "newer.txt", "newer")!

        let s = ShareSession(root: root)
        s.begin()
        let box = Box()
        let cancelTried = DispatchSemaphore(value: 0)
        let cancel = Thread {
            cancelTried.wait()
            _ = s.end(how)
            box.set("ended", true)
        }
        cancel.start()
        let started = s.whileOpen {
            box.set("started", true)
            cancelTried.signal()
            // The ending now waits on the session (without one step, it would already be done).
            Thread.sleep(forTimeInterval: 0.25)
            precondition(!box.get("ended"), "a \(how) must not land between the check and the start")
        }
        precondition(started && box.get("started"))
        while !box.get("ended") { Thread.sleep(forTimeInterval: 0.01) }
        precondition(!s.isOpen)

        // The .ready callback and a line callback after the ending do nothing.
        var ready = false
        precondition(!s.whileOpen { ready = true } && !ready, "a .ready after the ending starts nothing")
        var line = false
        precondition(!s.whileOpen { line = true } && !line, "a line after the ending sends nothing")

        // Nor can the ended session write into, or clean, the newer one.
        precondition(!s.stage(payload("late.txt", "late"), to: newer.directory.appendingPathComponent("intruder.txt")))
        precondition(!s.whileOpen { _ = try? fm.removeItem(at: newerFile) })
        precondition(exists(newerFile))
        precondition(s.dismiss() == how)
        newer.end(.completed)
    }

    static func main() {
        base = fm.temporaryDirectory.appendingPathComponent("td-share-session-\(UUID().uuidString)")
        try! fm.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }
        let root = base.appendingPathComponent("staging")
        try! fm.createDirectory(at: root, withIntermediateDirectories: true)

        // The newer share session: its staged file is the one an older session must never touch.
        let newer = ShareSession(root: root)
        newer.begin()
        let newerFile = stage(newer, "newer.txt", "newer")!
        precondition(exists(newerFile))

        // 1. A normal completion removes this session's files, and only them.
        let done = ShareSession(root: root)
        done.begin()
        let a = stage(done, "a.txt", "a")!
        let b = stage(done, done.subdirectory("0")!, "b.txt", "b")!
        precondition(exists(a) && exists(b))
        done.remove(a) // the extension removes each file as it is sent
        precondition(!exists(a))
        precondition(done.end(.completed) == .completed)
        precondition(!exists(done.directory), "a finished session leaves no staged files")
        precondition(!exists(b) && exists(newerFile))

        // 2. A cancel mid-way removes this session's files, and nothing of another session's.
        let mid = ShareSession(root: root)
        mid.begin()
        let c = stage(mid, "c.txt", "c")!
        let d = stage(mid, mid.subdirectory("1")!, "d.txt", "d")!
        precondition(exists(c) && exists(d))
        precondition(mid.end(.cancelled) == .cancelled)
        precondition(!mid.isOpen)
        precondition(!exists(mid.directory), "a cancelled session leaves no staged files")
        precondition(exists(newerFile))

        // 3. A callback that answers after the cancel writes nothing, completes nothing and
        //    removes none of the newer session's files.
        let late = payload("late.txt", "late")
        let latePath = mid.directory.appendingPathComponent("late.txt")
        precondition(!mid.stage(late, to: latePath) && !exists(latePath))
        precondition(mid.subdirectory("2") == nil && !exists(mid.directory))
        mid.remove(newerFile)
        precondition(exists(newerFile))
        precondition(!mid.stage(late, to: newer.directory.appendingPathComponent("intruder.txt")))
        precondition(mid.end(.completed) == nil && mid.end(.cancelled) == nil, "a late callback cannot end it again")
        mid.begin()
        precondition(!mid.isOpen && !exists(mid.directory), "a late callback cannot reopen the session")

        // An open session also refuses a path outside its own folder.
        precondition(!newer.stage(late, to: root.appendingPathComponent("outside.txt")))
        precondition(!newer.stage(late, to: newer.directory.appendingPathComponent("../\(mid.id.uuidString)/escape.txt")))

        // 4. One ending: Cancel wins, a late success changes nothing, and the request is dismissed once.
        let cancelled = ShareSession(root: root)
        cancelled.begin()
        let e = stage(cancelled, "e.txt", "e")!
        precondition(exists(e))
        var card = ""
        precondition(cancelled.update(.progress) { card = "progress" } && card == "progress", "an open share shows progress")
        precondition(cancelled.end(.cancelled) == .cancelled)
        precondition(!exists(cancelled.directory), "the ending removes the staged files")
        card = ""
        precondition(!cancelled.update(.progress) { card = "late progress" } && card.isEmpty, "a late progress after Cancel changes no card")
        var started = false
        precondition(!cancelled.whileOpen { started = true } && !started, "a late callback after Cancel starts no request")
        precondition(cancelled.end(.completed) == nil, "a late success after Cancel changes nothing")
        precondition(!cancelled.update(.final(.completed)) { card = "late success" } && card.isEmpty, "a late success after Cancel changes no card")
        precondition(!cancelled.update(.final(.timedOut)) { card = "late timeout" } && card.isEmpty, "a late timeout after Cancel changes no card")
        precondition(cancelled.end(.cancelled) == nil, "two callbacks in a row: the second changes nothing")
        precondition(cancelled.update(.final(.cancelled)) { card = "cancelled" } && card == "cancelled", "the winning ending shows its card")
        precondition(!cancelled.update(.final(.cancelled)) { card = "again" } && card == "cancelled", "the final card shows once")
        precondition(cancelled.dismiss() == .cancelled)
        precondition(cancelled.dismiss() == nil, "the request is dismissed once")
        precondition(!cancelled.update(.final(.cancelled)) { card = "after dismiss" } && card == "cancelled", "no card after the request is dismissed")

        // 5. A timeout ends it the same way: a late callback cannot take it over.
        let timedOut = ShareSession(root: root)
        timedOut.begin()
        precondition(timedOut.end(.timedOut) == .timedOut)
        precondition(timedOut.end(.completed) == nil, "a late callback after a timeout changes nothing")
        card = ""
        precondition(!timedOut.update(.final(.completed)) { card = "late success" } && card.isEmpty, "a late success after a timeout changes no card")
        precondition(!timedOut.update(.progress) { card = "progress" } && card.isEmpty, "a timeout shows no progress")
        precondition(timedOut.update(.final(.timedOut)) { card = "timed out" } && card == "timed out", "the timeout shows its own card")
        precondition(timedOut.dismiss() == .timedOut)
        precondition(timedOut.dismiss() == nil)
        precondition(!timedOut.update(.final(.timedOut)) { card = "after dismiss" } && card == "timed out", "no card after the timeout is dismissed")

        // The card that arrives only after the request was dismissed changes nothing either.
        let afterDismiss = ShareSession(root: root)
        afterDismiss.begin()
        precondition(afterDismiss.end(.completed) == .completed)
        precondition(afterDismiss.dismiss() == .completed)
        card = ""
        precondition(!afterDismiss.update(.final(.completed)) { card = "after dismiss" } && card.isEmpty, "a card after the dismissal changes nothing")

        // 6. Normal completion, twice: the second answer changes nothing.
        let twice = ShareSession(root: root)
        twice.begin()
        let f = stage(twice, "f.txt", "f")!
        precondition(exists(f))
        precondition(twice.end(.completed) == .completed)
        precondition(!exists(twice.directory))
        precondition(twice.end(.completed) == nil && twice.end(.cancelled) == nil)
        precondition(twice.dismiss() == .completed)

        // The newer session's own completion still works.
        newer.end(.completed)
        precondition(!exists(newer.directory) && !exists(newerFile))

        // 8. The deferred picker of an older generation: chooseComputer's pending main-queue
        //    presentation (and an alert row's start) run only after that generation was
        //    cancelled and a newer share began. The old continuation presents and starts
        //    nothing, and leaves the new generation open under its own ending.
        let oldGeneration = ShareSession(root: root)
        oldGeneration.begin()
        var oldPresented = false
        let deferredPicker = { _ = oldGeneration.update(.progress) { oldPresented = true } }
        precondition(oldGeneration.end(.cancelled) == .cancelled)
        precondition(oldGeneration.dismiss() == .cancelled)
        let newGeneration = ShareSession(root: root)
        newGeneration.begin()
        var newPresented = false
        precondition(newGeneration.update(.progress) { newPresented = true } && newPresented, "the new generation presents its own picker")
        deferredPicker()
        precondition(!oldPresented, "the old generation's deferred picker after a second Cancel presents nothing")
        var oldStarted = false
        precondition(!oldGeneration.whileOpen { oldStarted = true } && !oldStarted, "an old alert row after a second Cancel starts nothing")
        precondition(oldGeneration.end(.cancelled) == nil && oldGeneration.dismiss() == nil, "the old generation cannot end or dismiss again")
        precondition(newGeneration.isOpen, "the old generation's continuation does not cancel the new one")
        precondition(newGeneration.end(.completed) == .completed && newGeneration.dismiss() == .completed, "the new generation still ends with its own ending")
        precondition(oldGeneration.dismiss() == nil, "the old generation dismisses nothing of the new one's")

        concurrentEnding(.cancelled)
        concurrentEnding(.timedOut)
        print("share session: normal completion, cancel, timeout and a late callback end once")
    }
}
