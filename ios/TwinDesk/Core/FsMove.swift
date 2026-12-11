// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Moving one item inside TwinDesk's folder (Files › On My iPhone › TwinDesk): the path and
// destination rules Hub.fsDo checks before FileManager moves it, the same ones FsBrowse.kt applies
// on Android. Pure, so ios/test/fs-move.swift runs them offline.
import Foundation

enum FsMove {
    // This app answers fs.do move. The computer shows Move to… only when it hears this (shared/phonehub.js).
    static let supported = true

    // A Move without a live consent ticket is not looked at and not answered: Hub returns before its
    // path or destination checks. Every other fs.do op is answered as usual.
    static func answers(_ a: String, ticket: Consent.Ticket?) -> Bool { a != "move" || ticket != nil }

    enum Plan: Equatable {
        case move(from: URL, to: URL, parent: String)
        // name: the item's name for a localized "Couldn’t move {name}", when the message takes one.
        case refuse(error: String, name: String?, parent: String)
    }

    // A move's destination from the wire. An explicitly empty string is the storage top; absent,
    // not a string, or longer than the path limit is not a destination (Hub refuses it).
    enum Destination: Equatable {
        case path(String)
        case invalid
    }

    static func destination(_ raw: Any?, max: Int = 1000) -> Destination {
        guard let s = raw as? String, s.count <= max else { return .invalid }
        return .path(s)
    }

    // The file at a path from the computer, inside root, or nil. A "..", a control character, or a
    // path that resolves through a symlink to outside root is not inside it.
    static func at(root: URL, path: String) -> URL? {
        let parts = path.split(separator: "/").map(String.init).filter { !$0.isEmpty && $0 != "." }
        if parts.contains(where: { $0 == ".." || $0.unicodeScalars.contains { $0.value < 32 } }) { return nil }
        var u = root
        for p in parts { u.appendPathComponent(p) }
        let top = root.standardizedFileURL.resolvingSymlinksInPath().path
        let real = u.standardizedFileURL.resolvingSymlinksInPath().path
        return real == top || real.hasPrefix(top + "/") ? u : nil
    }

    // One item into a folder (to empty is the storage top), or the reason it stays where it is:
    // not inside the folder, no such folder, the root itself, the folder or a folder under it as the
    // destination, or a name already there. It never overwrites.
    static func plan(root: URL, sourcePath: String, to: String, fm: FileManager = .default) -> Plan {
        let parent = (sourcePath as NSString).deletingLastPathComponent
        guard let source = at(root: root, path: sourcePath) else { return .refuse(error: "Not in TwinDesk’s folder", name: nil, parent: parent) }
        guard let folder = at(root: root, path: to) else { return .refuse(error: "Not in TwinDesk’s folder", name: nil, parent: parent) }
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: folder.path, isDirectory: &isDir), isDir.boolValue else {
            return .refuse(error: "That folder isn’t there any more", name: nil, parent: parent)
        }
        let name = source.lastPathComponent
        let from = source.standardizedFileURL.resolvingSymlinksInPath()
        let dest = folder.standardizedFileURL.resolvingSymlinksInPath()
        if from == root.standardizedFileURL.resolvingSymlinksInPath() || dest == from || dest.path.hasPrefix(from.path + "/") {
            return .refuse(error: "Couldn’t move {name}", name: name, parent: parent)
        }
        let target = folder.appendingPathComponent(name)
        if fm.fileExists(atPath: target.path) { return .refuse(error: "Couldn’t move {name}", name: name, parent: parent) }
        return .move(from: source, to: target, parent: parent)
    }

    // One Files permission period. A ticket is taken when fs.do move is queued; the move runs only
    // while that ticket is still current. Files off (and on again) revokes it, and a session ending
    // ends it (`end`, called synchronously from Link before its session ID goes), so work queued
    // before either cannot mutate the folder after it.
    final class Consent {
        struct Ticket: Equatable {
            let generation: Int
            let session: UUID?
        }

        private let lock = NSLock()
        private var generation = 0
        private var session: UUID?
        private var live = true // a session may queue work; false from its end until the next welcome

        // A welcome: the next session may queue work again.
        func begin() {
            lock.lock(); defer { lock.unlock() }
            live = true
        }

        // The session is over (Link closed or replaced): nothing queued for it may run, and no
        // later message for it can take a fresh ticket, even if main still holds its old ID.
        func end() {
            lock.lock(); defer { lock.unlock() }
            generation += 1
            session = nil
            live = false
        }

        func ticket(session: UUID?) -> Ticket? {
            lock.lock(); defer { lock.unlock() }
            guard live else { return nil }
            self.session = session
            return Ticket(generation: generation, session: session)
        }

        func revoke() {
            lock.lock(); defer { lock.unlock() }
            generation += 1
            session = nil
        }

        // Runs one filesystem change under the same lock revoke takes: a revocation either happened
        // before (nil, nothing runs) or waits until this change is done.
        func run<T>(_ ticket: Ticket, _ body: () -> T) -> T? {
            lock.lock(); defer { lock.unlock() }
            guard ticket.generation == generation, ticket.session == session else { return nil }
            return body()
        }
    }
}
