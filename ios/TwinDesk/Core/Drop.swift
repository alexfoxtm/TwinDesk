// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop (shared/drop.js, android/…/Drop.kt): one conversation with every TwinDesk device. This iPhone keeps
// what it may see (to everyone, to it, from it) in its own folder, and the computer it's connected to
// passes the rest on to the mesh. Written while away, a message waits here and goes when a computer
// connects: each side says which ids it has (drop.hi) and the other sends what's missing (drop.msgs).
//   drop.hi {ids, gone, since?} ↔ ; drop.msgs {items} ↔ ; drop.msg {item} ↔ ; drop.del {id, from, at, to} ↔
//   drop.who {} → ; drop.who {members} ← : who the To picker offers (the computer first)
// item: {id, from, name, os, at, to: "*" | id, text?, file?: {name, size, mime, data (base64)}}
import Foundation
import Darwin
import CoreFoundation
import UIKit
import ImageIO
import UniformTypeIdentifiers

final class Drop: Feature {
    static let HI = "drop.hi", MSGS = "drop.msgs", MSG = "drop.msg", DEL = "drop.del", WHO = "drop.who", ACK = "drop.ack"
    static let maxFile = 5 * 1024 * 1024
    static let maxPicture = 64 * 1024 * 1024
    static let maxText = 8000
    private static let keep = 300
    private static let keepBytes: Int64 = 100 * 1024 * 1024
    private static let hiIds = 300
    private static let batch = 6 * 1024 * 1024

    struct FileInfo { let name: String; let size: Int64; let mime: String
        var image: Bool {
            switch mime {
            case "image/png", "image/jpg", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/heic": return true
            default: return false
            }
        }
    }
    final class Item: Identifiable {
        let id: String, from: String, name: String, os: String, at: Int64, to: String, k: Int64
        var text: String, file: FileInfo?, gone: Bool, hid: Bool, delivered: Bool
        init(id: String, from: String, name: String, os: String, at: Int64, to: String, text: String, file: FileInfo?, gone: Bool, hid: Bool, k: Int64, delivered: Bool = false) {
            self.id = id; self.from = from; self.name = name; self.os = os; self.at = at; self.to = to
            self.text = text; self.file = file; self.gone = gone; self.hid = hid; self.k = k; self.delivered = delivered
        }
    }
    struct Member: Identifiable { let id: String, name: String, os: String, online: Bool }

    private let q = DispatchQueue(label: "td.drop")
    private let root: URL = {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("drop", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    private var roomFile: URL { root.appendingPathComponent("room.json") }
    private var items: [Item] = []
    private var byId: [String: Item] = [:]
    private var k: Int64 = 0
    private var readK: Int64 = 0
    private var loaded = false
    private var onFlag = false // off on a new install
    private var blocked: [String: String] = [:]
    private(set) var members: [Member] = [] // main
    private(set) var note = "" // main
    private var thumbs = NSCache<NSString, UIImage>()
    private var me: String { core.store.deviceId }
    private var saving = false
    private var route: Link.FileRoute? // owned by q, separate from the persisted room

    private func current(_ captured: Link.FileRoute) -> Bool {
        route == captured && core.link.fileRouteCurrent(captured)
    }

    @discardableResult
    private func sendOnRoute(_ message: JSON, _ captured: Link.FileRoute) -> Bool {
        current(captured) && onFlag && core.link.sendFile(message, route: captured)
    }

    private func chosen(_ target: String) -> Bool {
        DropPolicy.maySelect(target, members: members.map(\.id))
    }

    private func isItemId(_ s: String) -> Bool { DropPolicy.isItemID(s) }

    // ---- the room on disk (on q) ----

    private func load() {
        if loaded { return }
        loaded = true
        guard let data = try? Data(contentsOf: roomFile), let j = (try? JSONSerialization.jsonObject(with: data)) as? JSON else { return }
        k = j.int64("k"); readK = j.int64("read"); onFlag = (j["on"] as? NSNumber)?.boolValue ?? false
        for (id, n) in (j.obj("blocked") ?? [:]) { blocked[id] = n as? String ?? "" }
        for x in (j["items"] as? [JSON]) ?? [] {
            guard let id = x["id"] as? String, isItemId(id), byId[id] == nil else { continue }
            let f = x.obj("file")
            if let f {
                guard let name = f["name"] as? String, name == safeName(name) else { continue }
            }
            let it = Item(id: id, from: x.str("from", max: 64), name: x.str("name", max: 64), os: x.str("os", max: 10), at: x.int64("at"),
                          to: x.str("to", max: 64).isEmpty ? "*" : x.str("to", max: 64), text: x.str("text", max: Self.maxText),
                          file: f.map { FileInfo(name: $0.str("name", max: 200), size: $0.int64("size"), mime: $0.str("mime", max: 100)) },
                          gone: x.bool("gone"), hid: x.bool("hid"), k: x.int64("k"), delivered: x.str("from", max: 64) == me && x.bool("delivered"))
            items.append(it); byId[id] = it
        }
        items.sort { $0.at != $1.at ? $0.at < $1.at : $0.id < $1.id }
    }

    private func save() {
        if saving { return }
        saving = true
        q.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.flush() }
    }

    @discardableResult
    private func flush() -> Bool {
        saving = false
        let a: [JSON] = items.map { x in
            var o: JSON = ["id": x.id, "from": x.from, "name": x.name, "os": x.os, "at": x.at, "to": x.to, "k": x.k]
            if !x.text.isEmpty { o["text"] = x.text }
            if let f = x.file { o["file"] = ["name": f.name, "size": f.size, "mime": f.mime] }
            if x.gone { o["gone"] = true }
            if x.hid { o["hid"] = true }
            if x.delivered && x.from == me && x.to != "*" { o["delivered"] = true }
            return o
        }
        let o: JSON = ["v": 1, "k": k, "read": readK, "on": onFlag, "blocked": blocked, "items": a]
        do {
            let data = try JSONSerialization.data(withJSONObject: o)
            try data.write(to: roomFile, options: .atomic)
            let handle = try FileHandle(forWritingTo: roomFile)
            defer { try? handle.close() }
            try handle.synchronize()
            return true
        } catch { return false }
    }

    // A missing component can be created. A link (including a dangling one) cannot
    // stand in for files, an item's folder or its attachment.
    private func accepts(_ url: URL, _ type: mode_t) -> Bool {
        var st = stat()
        return Darwin.lstat(url.path, &st) == 0 ? st.st_mode & S_IFMT == type : errno == ENOENT
    }

    private func fileDir(_ id: String) -> URL? {
        let files = root.appendingPathComponent("files", isDirectory: true)
        let dir = files.appendingPathComponent(id, isDirectory: true)
        return accepts(files, S_IFDIR) && accepts(dir, S_IFDIR) ? dir : nil
    }

    func fileURL(_ x: Item) -> URL? {
        guard let file = x.file, let dir = fileDir(x.id) else { return nil }
        let url = dir.appendingPathComponent(file.name, isDirectory: false)
        return accepts(url, S_IFREG) ? url : nil
    }

    private func dropFile(_ x: Item) {
        if x.file != nil, let dir = fileDir(x.id) { try? FileManager.default.removeItem(at: dir) }
        thumbs.removeObject(forKey: x.id as NSString)
    }

    private func insert(_ it: Item) {
        var i = items.count
        while i > 0 && (items[i - 1].at > it.at || (items[i - 1].at == it.at && items[i - 1].id > it.id)) { i -= 1 }
        items.insert(it, at: i); byId[it.id] = it
        var bytes = items.reduce(Int64(0)) { $0 + ($1.file?.size ?? 0) }
        while items.count > Self.keep || (bytes > Self.keepBytes && !items.isEmpty) {
            let x = items.removeFirst(); byId[x.id] = nil; bytes -= x.file?.size ?? 0; dropFile(x)
        }
    }

    // ---- who sees what ----

    private func mine(_ to: String, _ from: String) -> Bool { to == "*" || to == me || from == me }
    private func shown(_ x: Item) -> Bool { !x.hid && !x.gone && mine(x.to, x.from) && !(x.from != me && blocked[x.from] != nil) }

    var on: Bool { q.sync { load(); return onFlag } }

    func setOn(_ v: Bool) {
        q.sync { load(); onFlag = v; save() }
        if v && core.connected { hello() }
        core.changed()
    }

    func block(_ id: String, _ v: Bool, name: String) {
        q.sync { load(); if v { blocked[id] = String(name.prefix(64)) } else { blocked[id] = nil }; save() }
        core.changed()
    }

    func blockedList() -> [(id: String, name: String)] { q.sync { load(); return blocked.map { ($0.key, $0.value) }.sorted { $0.name < $1.name } } }

    func view() -> [Item] {
        q.sync {
            load()
            return items.filter { shown($0) }.suffix(300).map { item in
                Item(id: item.id, from: item.from, name: item.name, os: item.os, at: item.at, to: item.to,
                     text: item.text, file: item.file, gone: item.gone, hid: item.hid, k: item.k, delivered: item.delivered)
            }
        }
    }

    func unread() -> Int { q.sync { load(); return onFlag ? items.filter { $0.k > readK && $0.from != me && shown($0) }.count : 0 } }

    func read() {
        let changed = q.sync { () -> Bool in load(); if readK != k { readK = k; save(); return true }; return false }
        if changed { Notifier.shared.cancel("drop"); core.changed() }
    }

    // ---- the link ----

    override func onWelcome(_ host: Computer, _ m: JSON) {
        let captured = core.link.fileRoute()
        q.sync { route = captured }
        members = []
        hello()
    }

    override func onClosed() {
        q.sync { route = nil }
        members = []
        core.changed()
    }

    private func hello() {
        guard on else { return }
        let (ids, gone, since) = q.sync { () -> ([String], [String], Int64) in
            load()
            let list = Array(items.suffix(Self.hiIds))
            return (list.map(\.id), list.filter(\.gone).map(\.id), list.count == Self.hiIds ? list[0].at : 0)
        }
        var m: JSON = ["ids": ids, "gone": gone]
        if since > 0 { m["since"] = since }
        guard let captured = core.link.fileRoute() else { return }
        q.async { _ = self.sendOnRoute(msg(Self.HI, m), captured) }
        ask()
    }

    // The To picker's devices (the page asks when it opens).
    func ask() {
        guard on, let captured = core.link.fileRoute() else { return }
        q.async { _ = self.sendOnRoute(msg(Self.WHO), captured) }
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        if t == "drop.route" {
            guard let captured = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(captured) else { return true }
            q.sync { route = captured }
            members = []
            hello()
            return true
        }
        guard [Self.HI, Self.MSGS, Self.MSG, Self.DEL, Self.WHO, Self.ACK].contains(t) else { return false }
        guard let captured = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(captured), on else { return true }
        if t == Self.WHO {
            guard let raw = m["members"] as? [JSON], raw.count <= 64 else { return true }
            var ids = Set<String>()
            let list = raw.compactMap { member -> Member? in
                guard let id = member["id"] as? String, DropPolicy.isID(id), id != me, ids.insert(id).inserted,
                      let name = member["name"] as? String, !name.isEmpty, name.count <= 64,
                      name.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
                return Member(id: id, name: name, os: member.str("os", max: 10), online: member.bool("online"))
            }
            guard list.count == raw.count else { return true }
            members = list
            core.changed()
            return true
        }
        q.async {
            guard self.current(captured), self.onFlag else { return }
            switch t {
            case Self.HI: self.answer(m, route: captured)
            case Self.ACK: self.acceptReceipt(m, route: captured)
            case Self.MSGS:
                var any = false
                for x in ((m["items"] as? [JSON]) ?? []).prefix(150) {
                    guard self.current(captured), self.onFlag else { break }
                    any = self.take(x, route: captured) || any
                }
                if any { self.core.changed() }
            case Self.MSG:
                if let x = m.obj("item"), self.take(x, route: captured) { self.core.changed() }
            default:
                var x = m
                x["gone"] = true
                if self.take(x, route: captured) { self.core.changed() }
            }
        }
        return true
    }

    // On q.
    private func answer(_ m: JSON, route captured: Link.FileRoute) {
        load()
        let have = Set(((m["ids"] as? [String]) ?? []).prefix(Self.hiIds * 2))
        let buried = Set(((m["gone"] as? [String]) ?? []).prefix(Self.hiIds))
        let since = m.int64("since")
        acknowledge(items.filter { have.contains($0.id) && !buried.contains($0.id) }, route: captured)
        let lack = items.filter { DropPolicy.mayAnswer(author: $0.from, me: me) && !$0.hid && (!have.contains($0.id) || ($0.gone && !buried.contains($0.id))) && $0.at >= since }.suffix(150)
        var batch: [JSON] = [], size = 0
        for x in lack {
            guard let w = wire(x) else { continue }
            // Base64 is ASCII. Only message text needs a character count.
            let n = ((w["file"] as? JSON)?["data"] as? String)?.utf8.count ?? (200 + x.text.count)
            if !batch.isEmpty && size + n > Self.batch { _ = sendOnRoute(msg(Self.MSGS, ["items": batch]), captured); batch = []; size = 0 }
            batch.append(w); size += n
        }
        if !batch.isEmpty { _ = sendOnRoute(msg(Self.MSGS, ["items": batch]), captured) }
    }

    private func wire(_ x: Item, data: Data? = nil) -> JSON? {
        var w: JSON = ["id": x.id, "from": x.from, "name": x.name, "os": x.os, "at": x.at, "to": x.to]
        if x.gone { w["gone"] = true; return w }
        if !x.text.isEmpty { w["text"] = x.text }
        if let f = x.file {
            guard let bytes = data ?? fileURL(x).flatMap({ try? Data(contentsOf: $0) }),
                  bytes.count <= Self.maxFile, Int64(bytes.count) == f.size else { return nil }
            w["file"] = ["name": f.name, "size": f.size, "mime": f.mime, "data": bytes.base64EncodedString()]
        }
        return w
    }

    private func safeName(_ n: String) -> String {
        // As shared/drop.js: bidi overrides and invisible marks go, so a name cannot read as a
        // different one ("Report\u{202e}fdp.exe" would show as "Reportexe.pdf"); controls and
        // separators become "_" (DEL included, as there).
        // Short printable ASCII with no replacements or trimming is already a safe name.
        let bytes = n.utf8
        if (1...200).contains(bytes.count), bytes.first != UInt8(ascii: "."), bytes.first != UInt8(ascii: " "),
           bytes.last != UInt8(ascii: " "), bytes.allSatisfy({
               (32...126).contains($0) && !"\\/:*?\"<>|".utf8.contains($0)
           }) { return n }
        var s = String(n.prefix(200))
            .replacingOccurrences(of: "[\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2069}\u{feff}\u{061c}]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[\\\\/:*?\"<>|\\p{Cc}]", with: "_", options: .regularExpression)
        s = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^\\.+", with: "_", options: .regularExpression)
        return s.isEmpty ? "file" : s
    }

    // A receipt confirms retention here. Reading a message is independent.
    private func acknowledge(_ candidates: [Item], route captured: Link.FileRoute) {
        guard current(captured), onFlag else { return }
        let retained = candidates.filter { item in
            guard item.to == me, item.from != me, byId[item.id] === item, shown(item) else { return false }
            guard let file = item.file else { return true }
            guard let url = fileURL(item), let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return false }
            return Int64(size) == file.size
        }
        guard !retained.isEmpty, flush() else { return }
        for item in retained {
            if !sendOnRoute(msg(Self.ACK, ["id": item.id, "to": item.from, "by": me]), captured) { return }
        }
    }

    private func acceptReceipt(_ m: JSON, route captured: Link.FileRoute) {
        guard current(captured), onFlag, let id = m["id"] as? String, isItemId(id),
              let author = m["to"] as? String, author == me,
              let recipient = m["by"] as? String, DropPolicy.isID(recipient),
              let item = byId[id], item.from == me, item.to == recipient, item.to != "*",
              !item.hid, !item.gone, !item.delivered else { return }
        item.delivered = true
        guard flush() else { item.delivered = false; return }
        core.changed()
    }

    // An item from the computer (on q): kept the first time, when this iPhone may see it.
    private func take(_ j: JSON, route captured: Link.FileRoute) -> Bool {
        guard current(captured), onFlag, let header = DropPolicy.header(j, me: me) else { return false }
        let id = header.id, from = header.from, to = header.to, at = header.at
        let gone = j.bool("gone")
        load()
        var info: FileInfo?
        var data: Data?
        if j["file"] != nil && j.obj("file") == nil { return false }
        if let f = j.obj("file"), !gone {
            guard let size = f["size"] as? NSNumber, CFGetTypeID(size) != CFBooleanGetTypeID(),
                  size.doubleValue.isFinite, size.doubleValue.rounded(.towardZero) == size.doubleValue,
                  size.int64Value >= 0, size.int64Value <= Int64(Self.maxFile),
                  let encoded = f["data"] as? String, encoded.utf8.count <= (Self.maxFile + 2) / 3 * 4,
                  let bytes = Data(base64Encoded: encoded), Int64(bytes.count) == size.int64Value else { return false }
            data = bytes
            info = FileInfo(name: safeName(f.str("name", max: 200)), size: size.int64Value, mime: f.str("mime", max: 100))
        }
        let text = j.str("text", max: Self.maxText)
        if let old = byId[id] {
            guard !old.gone, old.from == from, old.to == to else { return false }
            if !gone {
                guard !old.hid, old.at == at, old.text == text else { return false }
                if let file = old.file {
                    guard let info, let data, file.name == info.name, file.size == info.size, file.mime == info.mime,
                          let url = fileURL(old), (try? Data(contentsOf: url)) == data else { return false }
                } else if info != nil { return false }
                acknowledge([old], route: captured)
                return false
            }
            dropFile(old); old.text = ""; old.file = nil; old.gone = true
            save()
            return true
        }
        if from == me && !gone { return false }
        if !gone && text.isEmpty && info == nil { return false }
        k += 1
        let fresh = Item(id: id, from: from, name: j.str("name", max: 64), os: j.str("os", max: 10), at: at, to: to,
                         text: gone ? "" : text, file: gone ? nil : info, gone: gone, hid: false, k: k)
        if let data {
            guard let url = fileURL(fresh) else { return false }
            let dir = url.deletingLastPathComponent()
            let fm = FileManager.default
            guard (try? fm.createDirectory(at: dir.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil,
                  (try? fm.createDirectory(at: dir, withIntermediateDirectories: false)) != nil else { return false }
            do {
                try data.write(to: url, options: .atomic)
                let handle = try FileHandle(forWritingTo: url)
                defer { try? handle.close() }
                try handle.synchronize()
            } catch { dropFile(fresh); return false }
        }
        guard current(captured), onFlag else { dropFile(fresh); return false }
        insert(fresh)
        save()
        acknowledge([fresh], route: captured)
        if shown(fresh) && fresh.from != me {
            let n = items.filter { $0.k > readK && $0.from != me && shown($0) }.count
            DispatchQueue.main.async {
                guard self.core.link.fileRouteCurrent(captured), self.on, !self.core.inFront else { return }
                Notifier.shared.drop(fresh.name, fresh.text.isEmpty ? (fresh.file?.name ?? "") : fresh.text, count: n)
            }
        }
        return true
    }

    // ---- this iPhone ----

    private func newItem(_ to: String, _ text: String, _ file: FileInfo?) -> Item {
        k += 1
        return Item(id: UUID().uuidString, from: me, name: String(core.store.deviceName.prefix(64)), os: Proto.os, at: Int64(Date().timeIntervalSince1970 * 1000),
                    to: to, text: text, file: file, gone: false, hid: false, k: k)
    }

    private func send(_ it: Item, _ data: Data?) {
        guard onFlag, let captured = route, current(captured), it.from == me,
              let w = wire(it, data: data) else { return } // own queued messages go with the next drop.hi
        _ = sendOnRoute(msg(Self.MSG, ["item": w]), captured)
    }

    @discardableResult
    func post(to: String, text: String) -> Bool {
        let t = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxText))
        guard !t.isEmpty, on, chosen(to) else { return false }
        q.async {
            self.load()
            guard self.onFlag else { return }
            let it = self.newItem(to, t, nil)
            self.insert(it); self.readK = self.k; self.save()
            self.core.changed()
            self.send(it, nil)
        }
        return true
    }

    // Files picked here (security-scoped URLs from the file picker). A picture over maxFile, up to
    // maxPicture, goes as a JPEG that fits (Drop.jpeg, as the Photos picker does); a non-plain picture
    // (not jpg, jpeg, png, or gif) at or under maxFile goes as a JPEG that fits too, while a plain png
    // or jpeg stays as it is. Anything else over maxFile is too large. Admission is what the encoder
    // accepts (any image type, e.g. TIFF), not the FileInfo.image preview allowlist, which stays as it
    // is. Reads are capped (cap + 1), never the whole file.
    func postFiles(to: String, urls: [URL]) {
        guard on, chosen(to) else { return }
        var picked: [(String, Data?, Refusal?)] = [] // name, bytes, why it was refused
        for u in urls.prefix(20) {
            let scoped = u.startAccessingSecurityScopedResource()
            let name = u.lastPathComponent
            let picture = UTType(filenameExtension: (name as NSString).pathExtension)?.conforms(to: .image) == true
            let cap = picture ? Self.maxPicture : Self.maxFile
            let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? -1
            if size > cap {
                picked.append((name, nil, picture ? .pictureTooBig : .fileTooBig))
            } else {
                var data: Data?
                if let handle = try? FileHandle(forReadingFrom: u) {
                    data = try? handle.read(upToCount: cap + 1)
                    try? handle.close()
                }
                if let read = data, read.count <= cap, read.count > Self.maxFile {
                    // Over the limit only a picture goes on (anything else caps at maxFile):
                    // a JPEG that fits, else it couldn't be read.
                    if let j = Self.jpeg(read), j.count <= Self.maxFile {
                        let stem = (name as NSString).deletingPathExtension
                        picked.append((safeName(String(stem.prefix(196))) + ".jpg", j, nil))
                    } else {
                        picked.append((name, nil, .unreadable))
                    }
                } else if let read = data, read.count <= cap {
                    // A non-plain picture at or under the limit goes as a JPEG that fits, as the
                    // Photos picker does; a plain png or jpeg stays as it is. When the encoder
                    // cannot make a JPEG out of it, nothing is posted (no SVG rasterizer here).
                    let plain = ["jpg", "jpeg", "png", "gif"].contains((name as NSString).pathExtension.lowercased())
                    if picture && !plain {
                        if let j = Self.jpeg(read), j.count <= Self.maxFile {
                            let stem = (name as NSString).deletingPathExtension
                            picked.append((safeName(String(stem.prefix(196))) + ".jpg", j, nil))
                        } else {
                            picked.append((name, nil, .unreadable))
                        }
                    } else {
                        picked.append((name, data, (data?.count ?? 0) > cap ? (picture ? .pictureTooBig : .fileTooBig) : nil))
                    }
                } else {
                    picked.append((name, data, (data?.count ?? 0) > cap ? (picture ? .pictureTooBig : .fileTooBig) : nil))
                }
            }
            if scoped { u.stopAccessingSecurityScopedResource() }
        }
        post(to: to, files: picked)
    }

    // A picture from the photo picker as a JPEG of at most maxFile: smaller, a step at a time, until it
    // fits. nil: not a picture (a video goes as it is).
    static func jpeg(_ d: Data) -> Data? {
        guard let src = CGImageSourceCreateWithData(d as CFData, nil), let type = CGImageSourceGetType(src),
              UTType(type as String)?.conforms(to: .image) == true else { return nil }
        var side = 4096
        while side >= 1024 {
            let opts = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: side,
                        kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary
            guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts) else { return nil }
            let out = NSMutableData()
            guard let dst = CGImageDestinationCreateWithData(out as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
            CGImageDestinationAddImage(dst, cg, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
            guard CGImageDestinationFinalize(dst) else { return nil }
            if out.length <= maxFile { return out as Data }
            side = side * 3 / 4
        }
        return nil
    }

    // Why a picked file was not posted: over the file cap, over the picture cap, or unreadable.
    private enum Refusal { case fileTooBig, pictureTooBig, unreadable }

    // A picture or file already in hand (the photo picker). No bytes and not too big: it couldn't be read.
    func post(to: String, files: [(String, Data?, Bool)]) {
        post(to: to, files: files.map { (name, data, tooBig) in
            (name, data, tooBig || (data?.count ?? 0) > Self.maxFile ? Refusal.fileTooBig : (data == nil ? Refusal.unreadable : nil))
        })
    }

    private func post(to: String, files: [(String, Data?, Refusal?)]) {
        guard on, chosen(to) else { return }
        q.async {
            self.load()
            guard self.onFlag else { return }
            var big: [String] = []
            var pictureBig: [String] = []
            var bad: [String] = []
            for (name, data, refusal) in files.prefix(20) {
                guard self.onFlag else { return }
                if refusal == .pictureTooBig { pictureBig.append(name); continue }
                if refusal == .fileTooBig || (data?.count ?? 0) > Self.maxFile { big.append(name); continue }
                guard let bytes = data else { bad.append(name); continue }
                self.load()
                let mime = UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                let it = self.newItem(to, "", FileInfo(name: self.safeName(name), size: Int64(bytes.count), mime: mime))
                guard let u = self.fileURL(it), (try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil,
                      (try? bytes.write(to: u)) != nil else { continue }
                self.insert(it); self.readK = self.k; self.save()
                self.send(it, bytes)
            }
            let n = [pictureBig.isEmpty ? "" : tr("Too large for Drop (64 MB at most): {names}. Send it from Files instead.", ["names": pictureBig.joined(separator: ", ")]),
                     big.isEmpty ? "" : tr("Too large for Drop (5 MB at most): {names}. Send it from Files instead.", ["names": big.joined(separator: ", ")]),
                     bad.isEmpty ? "" : tr("Couldn’t read {names}. If it’s in iCloud, open it in Photos first.", ["names": bad.joined(separator: ", ")])]
                .filter { !$0.isEmpty }.joined(separator: " ")
            DispatchQueue.main.async { self.note = n; self.core.changed() }
        }
    }

    func canRetry(_ item: Item) -> Bool {
        let online = members.contains { $0.id == item.to && $0.online }
        return q.sync {
            load()
            guard let captured = route, let saved = byId[item.id] else { return false }
            return onFlag && current(captured) && online && saved.from == me && saved.to != "*" &&
                !saved.gone && !saved.hid && !saved.delivered
        }
    }

    @discardableResult
    func retry(_ id: String) -> Bool {
        let online = Set(members.filter(\.online).map(\.id))
        return q.sync {
            load()
            guard onFlag, let captured = route, current(captured), let item = byId[id],
                  item.from == me, item.to != "*", online.contains(item.to),
                  !item.hid, !item.gone, !item.delivered, let payload = wire(item) else { return false }
            return sendOnRoute(msg(Self.MSG, ["item": payload]), captured)
        }
    }

    func del(_ id: String, everyone: Bool) {
        let tomb = q.sync { () -> JSON? in
            load()
            guard let x = byId[id], !x.gone, !everyone || x.from == me else { return nil }
            dropFile(x); x.text = ""; x.file = nil
            if everyone { x.gone = true } else { x.hid = true }
            save()
            return everyone ? msg(Self.DEL, ["id": x.id, "from": x.from, "at": x.at, "to": x.to]) : [:]
        }
        if let t = tomb, !t.isEmpty, let captured = core.link.fileRoute() {
            q.async { _ = self.sendOnRoute(t, captured) }
        }
        core.changed()
    }

    func clear() {
        q.sync { load(); for x in items where shown(x) { dropFile(x); x.text = ""; x.file = nil; x.hid = true }; save() }
        core.changed()
    }

    func setNote(_ text: String) { note = text; core.changed() }

    // A picture, made small for the page (decoded once).
    func thumb(_ x: Item) -> UIImage? {
        if let t = thumbs.object(forKey: x.id as NSString) { return t }
        guard let u = fileURL(x), let src = CGImageSourceCreateWithURL(u as CFURL, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 900,
                                                                     kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary) else { return nil }
        let img = UIImage(cgImage: cg)
        thumbs.setObject(img, forKey: x.id as NSString)
        return img
    }
}
