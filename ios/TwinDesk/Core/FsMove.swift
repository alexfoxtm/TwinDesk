// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Moving one item inside TwinDesk's folder (Files › On My iPhone › TwinDesk): the path and
// destination rules Hub.fsDo checks before FileManager moves it, the same ones FsBrowse.kt applies
// on Android. Pure, so ios/test/fs-move.swift runs them offline.
import Foundation

enum FsMove {
    // This app answers fs.do move. The computer shows Move to… only when it hears this (shared/phonehub.js).
    static let supported = true

    enum Plan: Equatable {
        case move(from: URL, to: URL, parent: String)
        case refuse(error: String, parent: String)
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
        guard let source = at(root: root, path: sourcePath) else { return .refuse(error: "Not in TwinDesk’s folder", parent: parent) }
        guard let folder = at(root: root, path: to) else { return .refuse(error: "Not in TwinDesk’s folder", parent: parent) }
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: folder.path, isDirectory: &isDir), isDir.boolValue else {
            return .refuse(error: "That folder isn’t there any more", parent: parent)
        }
        let name = source.lastPathComponent
        let from = source.standardizedFileURL.resolvingSymlinksInPath()
        let dest = folder.standardizedFileURL.resolvingSymlinksInPath()
        if from == root.standardizedFileURL.resolvingSymlinksInPath() || dest == from || dest.path.hasPrefix(from.path + "/") {
            return .refuse(error: "Couldn’t move \(name)", parent: parent)
        }
        let target = folder.appendingPathComponent(name)
        if fm.fileExists(atPath: target.path) { return .refuse(error: "\(name) is already there", parent: parent) }
        return .move(from: source, to: target, parent: parent)
    }
}
