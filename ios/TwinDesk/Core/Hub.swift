// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos and Files on the computer (shared/phonehub.js there, android/…/Hub.kt): each is off until
// switched on (its page on the computer, or here), and while it's off nothing of it runs.
//   Photos: this iPhone's library a page at a time (media.list), small pictures for the grid
//     (media.thumb, the ones on screen first), a big one (media.view), the files themselves to the
//     computer (media.save, as Send), one of them into a folder the computer picks (media.saveAs),
//     and removing them (media.delete: iOS asks here first).
//     Albums (media.albums) and one album's items. Photo backup (the computer's shared/photo-backup.js):
//     media.index, media.has, media.backup; the library is watched only while hub.policy says backup.
//   Files: TwinDesk's own folder (Files › On My iPhone › TwinDesk), folder by folder (fs.list),
//     New Folder / Rename / Delete (fs.do), to the computer (fs.save), from it into a folder (fs.expect).
// Calls and Messages: iOS gives no app either, so they say so (perm "none").
import Foundation
import Darwin
import Photos
import ImageIO
import UIKit

final class Hub: Feature, PHPhotoLibraryChangeObserver {
    private(set) var peer = false // the computer knows the hub (it sent hub.policy)
    private(set) var mediaOn = false
    private(set) var backupOn = false // the computer backs up photos: only then is the library watched
    private var watching = false
    private var changedLater: DispatchWorkItem?
    private(set) var filesOn = false
    private var lastState = ""
    private let work = DispatchQueue(label: "td.hub", qos: .userInitiated)

    // Photos' ids on the wire are short numbers (the computer takes [a-z]?digits): ours, per session.
    private var ids: [String: String] = [:] // wire id -> PHAsset.localIdentifier
    private var wireByLocal: [String: String] = [:] // main queue, shared by albums, pages and backup
    private var nextId = 1
    private var want: [String] = [] // next thumbnail at the end, so each dequeue is constant time
    private var pumping = false
    // Save As accepts only the ids this computer's own listing issued on its current route: the
    // phone-to-phone session fills the same id table (page), but its listing is not theirs to save.
    // The main queue owns both: reset, the listing's registration and Save As's lookup run there.
    private var listedRoute: Link.FileRoute?
    private var listedIds: Set<String> = []
    // Save As's Photos switch: an export or send started under it stops if Photos is switched off.
    private let photoGrant = PhotoSaveAs.Grant()
    // Save As's work under way (main queue): each export can be stopped, and its staging removed,
    // when Photos, the session or the route it began on is gone. Batches keeps the sends that
    // already started, whose export has handed off.
    private var saveAsJobs: [String: SaveAsJob] = [:]
    private var saveAsBatches: Set<String> = []

    var photos: PhotoAccess { PhotoAccess.now }

    override func onWelcome(_ host: Computer, _ m: JSON) { reset() }
    override func onClosed() { reset() }

    private func reset() {
        peer = false
        mediaOn = false
        filesOn = false
        backupOn = false
        withdrawPhotoGrant()
        watchLibrary()
        lastState = ""
        ids.removeAll()
        wireByLocal.removeAll()
        listedRoute = nil
        listedIds.removeAll()
        want.removeAll()
    }

    // Switched here: the computer keeps the setting.
    func set(_ what: String, _ on: Bool) {
        switch what {
        case "media":
            if mediaOn && !on { withdrawPhotoGrant() }
            mediaOn = on
            if on { askPhotos() }
        case "files": filesOn = on
        default: return
        }
        core.send(msg("hub.set", ["what": what, "on": on]))
        sendState()
        core.changed()
    }

    func askPhotos() {
        guard PhotoAccess.now == .ask else { return }
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in
            DispatchQueue.main.async { self.sendState(); self.core.changed() }
        }
    }

    func sendState() {
        guard peer, core.connected else { return }
        let st = msg("hub.state", [
            "calls": ["perm": "none", "missing": ["iOS keeps calls to itself"]],
            "messages": ["perm": "none", "missing": ["iOS keeps messages to itself"]],
            "media": ["perm": PhotoAccess.now.wire, "remove": true, "backup": true, "saveAs": true],
            "files": ["perm": "ok"],
            "bt": [String: Any](),
            "opens": false,
        ])
        guard let key = encodeJSON(st), key != lastState else { return }
        lastState = key
        core.send(st)
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        switch t {
        case "hub.policy":
            peer = true
            let media = m.bool("media")
            if mediaOn && !media { withdrawPhotoGrant() }
            mediaOn = media
            filesOn = m.bool("files")
            backupOn = m.bool("backup")
            watchLibrary()
            lastState = ""
            sendState()
            core.changed()
        case "hub.ask":
            if m.str("what") == "media" {
                if PhotoAccess.now == .ask && UIApplication.shared.applicationState == .active { askPhotos() }
                else { Notifier.shared.note("hub.ask", tr("Allow Photos for TwinDesk"), tr("Open TwinDesk › Photos to allow {name} to view your photos.", ["name": core.host?.name ?? tr("the computer")]), sound: true) }
            }
        case "call.do": core.send(msg("call.done", ["a": m.str("a", max: 20), "ok": false, "error": "off"]))
        case "sms.send": core.send(msg("sms.sent", ["ref": m.str("ref", max: 60), "ok": false, "error": "off"]))
        case "call.log", "contacts", "sms.threads": core.send(msg(t, ["items": [Any]()]))
        case "media.list":
            // The route and Photos switch it arrived under travel with it: the worker answers on
            // that exact route and remembers its ids only under that switch.
            if mediaOn {
                let route = m["_filesRoute"] as? Link.FileRoute
                let grant = photoGrant.token()
                work.async { self.list(m, route: route, grant: grant) }
            }
        case "media.albums": if mediaOn { work.async { self.core.send(msg("media.albums", ["items": self.albums()])) } }
        case "media.index": if mediaOn { work.async { self.core.send(msg("media.index", self.index(m))) } }
        case "media.has": if mediaOn { let keys = (m["keys"] as? [String]) ?? []; work.async { self.has(keys) } }
        case "media.backup": if mediaOn { backup(m.str("id", max: 40), m.str("batch", max: 64)) }
        case "media.thumb": if mediaOn { thumbs((m["ids"] as? [String]) ?? []) }
        case "media.view": if mediaOn { let id = m.str("id", max: 40); work.async { self.view(id) } }
        case "media.save": if mediaOn { save((m["ids"] as? [String]) ?? []) }
        case "media.saveAs": if mediaOn { saveAs(m) }
        case "media.delete": if mediaOn { delete((m["ids"] as? [String]) ?? []) }
        case "files.done":
            // The Mac ended the Save As request. Files owns a batch it handed off, so only a job
            // still exporting reaches here; an unknown batch stays with Files (return false).
            let batch = m.str("batch", max: 128)
            guard let job = saveAsJobs[batch], let route = m["_filesRoute"] as? Link.FileRoute,
                  job.route == route, core.link.fileRouteCurrent(route) else { return false }
            saveAsApply(batch, job: job, .receiverEnded(sameRoute: true, ok: m.bool("ok")))
            return true
        case "drop.route":
            // The session may have moved to another transport. Not consumed: Drop reads it too.
            routeMoved(m)
            return false
        case "fs.list": if filesOn { work.async { self.core.send(self.fsList(m)) } }
        case "fs.do": if filesOn { work.async { self.core.send(self.fsDo(m)) } }
        case "fs.save": if filesOn { fsSave((m["paths"] as? [String]) ?? []) }
        case "fs.expect": if filesOn { fsExpect(m.str("batch", max: 64), m["path"] as? String ?? "") }
        default: return false
        }
        return true
    }

    // ---- Photos ----

    // Photo backup on the computer: the library is watched only while it's on (and Photos is), and a
    // change is told once things settle (10 s).
    private func watchLibrary() {
        let on = backupOn && mediaOn && PhotoAccess.now != .ask
        if on == watching { return }
        watching = on
        if on { PHPhotoLibrary.shared().register(self) } else { PHPhotoLibrary.shared().unregisterChangeObserver(self); changedLater?.cancel() }
    }

    func photoLibraryDidChange(_ changeInstance: PHChange) {
        DispatchQueue.main.async {
            self.changedLater?.cancel()
            let w = DispatchWorkItem { [weak self] in
                guard let self = self, self.backupOn, self.core.connected else { return }
                self.core.send(msg("media.changed", [:]))
            }
            self.changedLater = w
            DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: w)
        }
    }

    // The albums: the library's own (Favorites, Screenshots, Selfies…) with something in them, then
    // the person's, each {id: its identifier, name, n, cover: its newest}.
    private func albums() -> [JSON] {
        var out: [JSON] = []
        let o = PHFetchOptions()
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        o.predicate = NSPredicate(format: "mediaType == %d OR mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
        let add = { (c: PHAssetCollection) in
            let r = PHAsset.fetchAssets(in: c, options: o)
            guard r.count > 0, let first = r.firstObject else { return }
            var cover = ""
            DispatchQueue.main.sync { cover = self.wireId(first) }
            out.append(["id": c.localIdentifier, "name": c.localizedTitle ?? "", "n": r.count, "cover": cover])
        }
        let smart: [PHAssetCollectionSubtype] = [.smartAlbumUserLibrary, .smartAlbumFavorites, .smartAlbumScreenshots, .smartAlbumSelfPortraits, .smartAlbumVideos, .smartAlbumLivePhotos, .smartAlbumPanoramas]
        for st in smart { PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: st, options: nil).enumerateObjects { c, _, _ in add(c) } }
        PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { c, _, stop in
            if out.count >= 200 { stop.pointee = true; return }
            add(c)
        }
        return out
    }

    private func collection(_ id: String) -> PHAssetCollection? {
        id.isEmpty ? nil : PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject
    }

    // One album's items, light (media.index): newest first, `before` a creation time in ms.
    private func index(_ m: JSON) -> JSON {
        let album = m.str("album", max: 80)
        let before = Double(m.str("before", max: 40)) ?? 0
        let n = max(1, min(1000, m.int("n", 500)))
        var items: [JSON] = []
        var last = ""
        var more = false
        if let c = collection(album) {
            var preds = [m.bool("videos")
                ? NSPredicate(format: "mediaType == %d OR mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
                : NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)]
            if before > 0 { preds.append(NSPredicate(format: "creationDate < %@", Date(timeIntervalSince1970: before / 1000) as NSDate)) }
            let o = PHFetchOptions()
            o.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: preds)
            o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            o.fetchLimit = n + 1
            let r = PHAsset.fetchAssets(in: c, options: o)
            DispatchQueue.main.sync {
                r.enumerateObjects { a, i, stop in
                    if i >= n { more = true; stop.pointee = true; return }
                    let at = Int64((a.creationDate ?? a.modificationDate ?? Date()).timeIntervalSince1970 * 1000)
                    let name = PHAssetResource.assetResources(for: a).first?.originalFilename ?? ""
                    items.append(["key": a.localIdentifier, "id": self.wireId(a), "name": name, "at": at, "size": 0, "video": a.mediaType == .video])
                    last = String(at)
                }
            }
        }
        return ["album": album, "before": m.str("before", max: 40), "items": items, "more": more, "next": last]
    }

    // Which of these are still in the library (media.has).
    private func has(_ keys: [String]) {
        let asked = Array(keys.prefix(300))
        var there: [String] = []
        PHAsset.fetchAssets(withLocalIdentifiers: asked, options: nil).enumerateObjects { a, _, _ in there.append(a.localIdentifier) }
        core.send(msg("media.has", ["keys": there]))
    }

    // One file to the computer's backup folder: file.offer drop 'backup' of the batch it named.
    private func backup(_ id: String, _ batch: String) {
        guard !batch.isEmpty, asset(id) != nil else { core.send(msg("media.backup", ["batch": batch, "ok": false, "gone": true])); return }
        let done = keepUp("TwinDesk photo backup")
        originals([id]) { urls in
            if urls.isEmpty || !self.core.files.send(urls, kind: "backup", batchID: batch) {
                self.core.send(msg("media.backup", ["batch": batch, "ok": false, "gone": false]))
            }
            done()
        }
    }

    private func asset(_ id: String) -> PHAsset? {
        guard let local = ids[id] else { return nil }
        return PHAsset.fetchAssets(withLocalIdentifiers: [local], options: nil).firstObject
    }

    private func wireId(_ a: PHAsset) -> String {
        let local = a.localIdentifier
        if let hit = wireByLocal[local] { return hit }
        let pre = a.mediaType == .video ? "v" : "i"
        let id = pre + String(nextId)
        nextId += 1
        ids[id] = local
        wireByLocal[local] = id
        return id
    }

    // One page, newest first. `before` is where the last page ended (a creation time in ms).
    // `route` and `grant` are the ones the request arrived on (Link stamps the route): the page goes
    // back on that exact route and session, and its ids are remembered only if that send happened
    // under that Photos switch. The send and the registration run on main, where the grant ends and
    // reset and Save As also own the listing set, so a page can never land after a reset or under a
    // grant that has since been replaced.
    private func list(_ m: JSON, route: Link.FileRoute?, grant: PhotoSaveAs.Grant.Token) {
        let p = page(m)
        let reply = msg("media.list", p)
        guard let route else { return }
        DispatchQueue.main.sync {
            guard grant.valid, core.link.sendFile(reply, route: route) else { return }
            if listedRoute != route { listedRoute = route; listedIds = [] }
            for item in (p["items"] as? [JSON]) ?? [] {
                if let id = item["id"] as? String { listedIds.insert(id) }
            }
        }
    }

    // One page (also for a phone, Peer.swift): {kind, before, items, more, next}.
    func page(_ m: JSON) -> JSON {
        let kind = m.str("kind", max: 20)
        let n = max(1, min(500, m.int("n", 120)))
        let before = Double(m.str("before", max: 40)) ?? 0
        var preds: [NSPredicate] = []
        switch kind {
        case "photos": preds.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue))
        case "videos": preds.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue))
        case "screenshots": preds.append(NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoScreenshot.rawValue))
        default: preds.append(NSPredicate(format: "mediaType == %d OR mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue))
        }
        if before > 0 { preds.append(NSPredicate(format: "creationDate < %@", Date(timeIntervalSince1970: before / 1000) as NSDate)) }
        let o = PHFetchOptions()
        o.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: preds)
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        o.fetchLimit = n + 1
        let album = m.str("album", max: 80)
        let r = collection(album).map { PHAsset.fetchAssets(in: $0, options: o) } ?? PHAsset.fetchAssets(with: o) // one album's (media.albums)
        var items: [JSON] = []
        var last = ""
        var more = false
        DispatchQueue.main.sync {
            r.enumerateObjects { a, i, stop in
                if i >= n { more = true; stop.pointee = true; return }
                let at = (a.creationDate ?? a.modificationDate ?? Date()).timeIntervalSince1970 * 1000
                let name = PHAssetResource.assetResources(for: a).first?.originalFilename ?? ""
                items.append(["id": self.wireId(a), "video": a.mediaType == .video, "at": Int64(at), "w": a.pixelWidth, "h": a.pixelHeight,
                              "size": 0, "name": name, "dur": Int64(a.duration * 1000), "album": ""])
                last = String(Int64(at))
            }
        }
        var out: JSON = ["kind": kind, "before": m.str("before", max: 40), "items": items, "more": more, "next": last]
        if !album.isEmpty { out["album"] = album }
        return out
    }

    // These next: the ones still waiting from before are dropped (scrolled past).
    private func thumbs(_ list: [String]) {
        want = list.prefix(300).reversed()
        guard !pumping, !want.isEmpty else { return }
        pumping = true
        pump()
    }

    // One at a time, while the link has little queued: input and the rest never wait behind them.
    private func pump() {
        guard core.connected, mediaOn, !want.isEmpty else { pumping = false; return }
        if core.link.queued() > 256 * 1024 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.01) { self.pump() }
            return
        }
        let id = want.removeLast()
        image(id, 256, quality: 0.72, fast: true) { data in
            self.core.send(msg("media.thumb", ["id": id, "data": data ?? NSNull()]))
            DispatchQueue.main.async { self.pump() }
        }
    }

    private func view(_ id: String) {
        DispatchQueue.main.async {
            let done = self.keepUp("TwinDesk photo")
            self.image(id, 1600, quality: 0.85, fast: false) { data in
                self.core.send(msg("media.view", ["id": id, "data": data ?? NSNull()]))
                done()
            }
        }
    }

    func image(_ id: String, _ side: CGFloat, quality: CGFloat, fast: Bool, _ done: @escaping (String?) -> Void) {
        guard let a = asset(id) else { return done(nil) }
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true // in iCloud: downloaded
        o.deliveryMode = fast ? .fastFormat : .highQualityFormat
        o.resizeMode = fast ? .fast : .exact
        o.isSynchronous = false
        var answered = false
        PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: side, height: side), contentMode: fast ? .aspectFill : .aspectFit, options: o) { img, info in
            if answered { return }
            if (info?[PHImageResultIsDegradedKey] as? Bool) == true && !fast { return }
            answered = true
            if let img = img, let jpg = img.jpegData(compressionQuality: quality) { return done("data:image/jpeg;base64," + jpg.base64EncodedString()) }
            if fast { return done(nil) }
            // No picture at that size (an iCloud download that failed, an odd format): the photo's own
            // data, scaled here.
            NSLog("TwinDesk: photo %@: no image (%@), trying its data", id, String(describing: info?[PHImageErrorKey] ?? "none"))
            self.fromData(a, side, quality, done)
        }
    }

    // The photo's full data (downloaded from iCloud if need be), scaled to `side` and made a JPEG.
    private func fromData(_ a: PHAsset, _ side: CGFloat, _ quality: CGFloat, _ done: @escaping (String?) -> Void) {
        guard a.mediaType == .image else { return done(nil) }
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true
        o.deliveryMode = .highQualityFormat
        o.version = .current
        PHImageManager.default().requestImageDataAndOrientation(for: a, options: o) { data, _, _, info in
            guard let data = data, let src = CGImageSourceCreateWithData(data as CFData, nil) else {
                NSLog("TwinDesk: photo data: none (%@)", String(describing: info?[PHImageErrorKey] ?? "none"))
                return done(nil)
            }
            let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                         kCGImageSourceThumbnailMaxPixelSize: Int(side)]
            guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary),
                  let jpg = UIImage(cgImage: cg).jpegData(compressionQuality: quality) else { return done(nil) }
            done("data:image/jpeg;base64," + jpg.base64EncodedString())
        }
    }

    // A minute to finish (an iCloud download, the files' handover) when TwinDesk leaves the screen
    // meanwhile: the computer is often what's in front then.
    private func keepUp(_ name: String) -> () -> Void {
        var t = UIBackgroundTaskIdentifier.invalid
        let end = { if t != .invalid { UIApplication.shared.endBackgroundTask(t); t = .invalid } }
        t = UIApplication.shared.beginBackgroundTask(withName: name) { end() }
        return { DispatchQueue.main.async { end() } }
    }

    // The files themselves (the originals, with their names), to the computer.
    private func save(_ list: [String]) {
        let done = keepUp("TwinDesk photos")
        originals(list) { urls in
            if urls.isEmpty { NSLog("TwinDesk: photos: none of %d could be read", list.count) }
            else { self.core.files.send(urls) }
            done()
        }
    }

    // Save As: one original photo, into the folder the computer's dialog chose (media.saveAs). The
    // request names the photo and the batch its file.offer carries; the answer goes back on the
    // exact route and session it came on, never a route read again later.
    private func saveAs(_ m: JSON) {
        guard let route = m["_filesRoute"] as? Link.FileRoute else { return }
        let id = m.str("id", max: 40)
        let listed = listedRoute == route && listedIds.contains(id)
        switch PhotoSaveAs.plan(id: id, batch: m.str("batch", max: 64),
                                routeCurrent: core.link.fileRouteCurrent(route), photo: asset(id) != nil,
                                listed: listed) {
        case .ignore:
            return
        case .fail(let batch):
            _ = core.link.sendFile(msg("media.saveAs", PhotoSaveAs.failed(batch)), route: route)
        case .send(let r):
            // The Photos switch this started under: off (or a new session) withdraws both the export
            // and the file already being offered, and a later switch-on needs a fresh request.
            let grant = photoGrant.token()
            let local = ids[r.id] ?? ""
            let job = SaveAsJob(batch: r.batch, route: route)
            saveAsJobs[r.batch] = job
            armSaveAsExpiry(job)
            let done = keepUp("TwinDesk photos")
            originals([r.id], originalOnly: true, job: job) { urls in
                defer { done() }
                if job.cancelled {
                    // Withdrawn or out of time: no photo goes out. End the request if its route is
                    // still there; a moved or ended route drops this answer like any other.
                    if self.saveAsJobs[r.batch] === job { self.saveAsJobs.removeValue(forKey: r.batch) }
                    _ = self.core.link.sendFile(msg("media.saveAs", PhotoSaveAs.failed(r.batch)), route: route)
                    return
                }
                // Handoff: same Photos grant, photo still in the library, and the route still live
                // (the send checks it again for every message).
                let current = grant.valid && self.mediaOn && self.asset(r.id) != nil
                if current && !urls.isEmpty {
                    self.saveAsJobs.removeValue(forKey: r.batch)
                    let sent = self.core.files.send(
                        urls, kind: "photo-save-as", route: route, batchID: r.batch,
                        // Continuing access to this photo is checked with every write, under the same
                        // lock as the switch: a withdrawal cannot land between the check and the write.
                        fence: { body in grant.whileValid { self.visible(local) && body() } },
                        cleanup: { if let dir = job.dir { try? FileManager.default.removeItem(at: dir) } })
                    if sent {
                        self.saveAsBatches.insert(r.batch)
                        self.saveAsApply(r.batch, job: job, .exported(handedOff: true))
                        return
                    }
                }
                if let dir = job.dir { try? FileManager.default.removeItem(at: dir) }
                _ = self.core.link.sendFile(msg("media.saveAs", PhotoSaveAs.failed(r.batch)), route: route)
                self.saveAsApply(r.batch, job: job, .exported(handedOff: false))
            }
        }
    }

    // Still in the library, and still in this app's limited selection: asked again for every
    // authorized write, so a photo withdrawn from limited access mid-send is not sent on.
    private func visible(_ local: String) -> Bool {
        !local.isEmpty && PHAsset.fetchAssets(withLocalIdentifiers: [local], options: nil).firstObject != nil
    }

    // The Photos switch or the session is gone: end the grant, stop the exports still writing,
    // and cancel the sends that started under it. Their staging goes when the export calls back.
    private func withdrawPhotoGrant() {
        photoGrant.invalidate()
        for job in Array(saveAsJobs.values) { saveAsApply(job.batch, job: job, .withdrawn) }
        for batch in saveAsBatches { core.files.cancel(batch) }
        saveAsBatches.removeAll()
    }

    // The session moved to another transport (drop.route): an export begun on the old one stops.
    // Files cancels the send bound to the old route itself (files.targets).
    private func routeMoved(_ m: JSON) {
        guard let route = m["_filesRoute"] as? Link.FileRoute else { return }
        for job in Array(saveAsJobs.values) where job.route != route {
            saveAsApply(job.batch, job: job, .withdrawn)
        }
    }

    // One lifetime per Save As, ending at the latest just past the Mac's own request deadline.
    // The item is a no-op once its job and batch are both forgotten, so a finished Save As leaves
    // nothing behind after 130 s.
    private func armSaveAsExpiry(_ job: SaveAsJob) {
        let batch = job.batch
        let expiry = DispatchWorkItem { [weak self] in
            guard let self else { return }
            guard self.saveAsJobs[batch] === job || self.saveAsBatches.contains(batch) else { return }
            job.expiry = nil
            self.saveAsApply(batch, job: job, .expired)
        }
        job.expiry = expiry
        DispatchQueue.main.asyncAfter(deadline: .now() + PhotoSaveAs.lifetime, execute: expiry)
    }

    private func saveAsApply(_ batch: String, job: SaveAsJob, _ event: PhotoSaveAs.Event) {
        let (phase, actions) = PhotoSaveAs.next(job.phase, event)
        job.phase = phase
        for action in actions {
            switch action {
            case .cancelExport:
                cancelSaveAsExport(job)
            case .cancelBatch:
                core.files.cancel(batch)
                saveAsBatches.remove(batch)
            }
        }
        if phase == .ended {
            if saveAsJobs[batch] === job { saveAsJobs.removeValue(forKey: batch) }
            saveAsBatches.remove(batch)
        }
    }

    // The one place an in-flight export stops. `cancelled` is set only when something outside the
    // write ends it (withdrawal, a route move, expiry), never by a local write failure; the
    // completion then removes the partial file and answers on the captured route once.
    private func cancelSaveAsExport(_ job: SaveAsJob) {
        job.cancelled = true
        if let request = job.request { PHAssetResourceManager.default().cancelDataRequest(request) }
    }

    // One Save As export: the staged folder and the PhotoKit write that fills it, owned until the
    // send has read the file for the last time, or until it is withdrawn. Main queue only.
    final class SaveAsJob {
        let batch: String
        let route: Link.FileRoute
        var dir: URL?
        var request: PHAssetResourceDataRequestID?
        var cancelled = false
        var phase: PhotoSaveAs.Phase = .exporting
        var expiry: DispatchWorkItem?
        init(batch: String, route: Link.FileRoute) {
            self.batch = batch
            self.route = route
        }
    }

    // The originals of these, as files in a temporary folder (main). Each: its original resource
    // (downloaded from iCloud if need be), else, for a photo, its image data as Photos hands it out.
    // `originalOnly` (Save As) never accepts that fallback: Photos' image data is the adjusted
    // rendering for an edited photo, not the original, and fullSizePhoto is that same rendering, so
    // a resource with original semantics is required and a failed original export yields nothing.
    // `job` (Save As) owns the folder and the request writing it: a withdrawn Photos switch can
    // cancel the write, and the folder is removed rather than handed over. Always calls back (an
    // empty list when none could be read).
    func originals(_ list: [String], originalOnly: Bool = false, job: SaveAsJob? = nil, _ done: @escaping ([URL]) -> Void) {
        let assets = list.prefix(500).compactMap { asset($0) }
        guard !assets.isEmpty else { return done([]) }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("photos-" + UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        job?.dir = dir
        var urls: [URL] = []
        var names = Set<String>()
        let group = DispatchGroup()
        let lock = NSLock()
        for (n, a) in assets.enumerated() {
            let res = PHAssetResource.assetResources(for: a)
            let r: PHAssetResource?
            if originalOnly {
                // Only the original: fullSizePhoto is the edited rendering, never an original.
                r = res.first(where: { $0.type == .photo })
            } else {
                r = res.first(where: { $0.type == .fullSizePhoto || $0.type == .fullSizeVideo })
                    ?? res.first(where: { $0.type == .photo || $0.type == .video }) ?? res.first
            }
            var name = r?.originalFilename ?? ""
            if name.isEmpty { name = "IMG_\(n + 1)" + (a.mediaType == .video ? ".mov" : ".jpg") }
            if !names.insert(name).inserted { name = "\(n + 1)-" + name; names.insert(name) }
            let to = dir.appendingPathComponent(name)
            let got = { (ok: Bool) in if ok { lock.lock(); urls.append(to); lock.unlock() }; group.leave() }
            group.enter()
            let viaData = {
                guard !originalOnly, a.mediaType == .image else { return got(false) }
                let o = PHImageRequestOptions()
                o.isNetworkAccessAllowed = true
                o.deliveryMode = .highQualityFormat
                o.version = .current
                PHImageManager.default().requestImageDataAndOrientation(for: a, options: o) { data, _, _, _ in
                    got(data.map { (try? $0.write(to: to)) != nil } ?? false)
                }
            }
            guard let res1 = r else { viaData(); continue }
            let o = PHAssetResourceRequestOptions()
            o.isNetworkAccessAllowed = true
            if job != nil {
                // Save As reads the resource itself, because writeData hands back no request id to
                // cancel: this one can be stopped when Photos is switched off. The handlers run on
                // one serial queue, so the append and the close cannot overlap.
                guard FileManager.default.createFile(atPath: to.path, contents: nil),
                      let out = try? FileHandle(forWritingTo: to) else { got(false); continue }
                let stage = PhotoSaveAs.Stage(out)
                job?.request = PHAssetResourceManager.default().requestData(for: res1, options: o, dataReceivedHandler: { data in
                    if stage.append(data) == .failedNow {
                        // The copy can no longer be completed: stop the download once, on main so
                        // the request id is the one this job set.
                        DispatchQueue.main.async { if let id = job?.request { PHAssetResourceManager.default().cancelDataRequest(id) } }
                    }
                }, completionHandler: { err in
                    guard let ok = stage.finish(delivery: err) else { return }
                    if ok { return got(true) }
                    NSLog("TwinDesk: photo original %@: %@", name, (stage.failure ?? err)?.localizedDescription ?? "empty")
                    try? FileManager.default.removeItem(at: to)
                    viaData()
                })
            } else {
                PHAssetResourceManager.default().writeData(for: res1, toFile: to, options: o) { err in
                    if err == nil { return got(true) }
                    NSLog("TwinDesk: photo original %@: %@", name, err!.localizedDescription)
                    try? FileManager.default.removeItem(at: to)
                    viaData()
                }
            }
        }
        group.notify(queue: .main) {
            if let job, job.cancelled {
                try? FileManager.default.removeItem(at: dir)
                return done([])
            }
            guard urls.count > 1 else { return done(urls) }
            // Resolve each path once on main, keeping the original URL for the transfer.
            let keyed = urls.map { (path: $0.path, url: $0) }
            done(keyed.sorted { $0.path < $1.path }.map { $0.url })
        }
    }

    // Removed from the library: iOS asks here first (Delete), so it waits for this app to be in front.
    private var deleting: [String] = []
    private func delete(_ list: [String]) {
        deleting = Array(list.prefix(300))
        if UIApplication.shared.applicationState == .active { runDelete() }
        else {
            Notifier.shared.note("media.delete", tr("Remove {count} from Photos?", ["count": deleting.count]), tr("Open TwinDesk to confirm."), sound: true)
            core.send(msg("media.delete", ["ids": [String](), "failed": 0, "confirm": deleting.count]))
        }
    }

    func appBecameActive() { if !deleting.isEmpty { runDelete() } }

    private func runDelete() {
        let list = deleting
        deleting = []
        let assets = list.compactMap { asset($0) }
        guard !assets.isEmpty else { core.send(msg("media.delete", ["ids": [String](), "failed": list.count, "confirm": 0])); return }
        PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest.deleteAssets(assets as NSArray) }) { ok, _ in
            DispatchQueue.main.async {
                self.core.send(msg("media.delete", ["ids": ok ? list : [String](), "failed": ok ? 0 : list.count, "confirm": 0]))
            }
        }
    }

    // ---- Files: TwinDesk's folder ----

    private var root: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    // Inspect each component without following even a dangling link. Only delete may
    // address a link itself, never a child of one.
    private func at(_ path: String, deleting: Bool = false) -> (url: URL, type: mode_t)? {
        guard path.count <= 1000, !path.unicodeScalars.contains(where: { $0.value < 32 }) else { return nil }
        var u = root
        var type = mode_t(S_IFDIR)
        for part in path.unicodeScalars.split(separator: "/").map(String.init) where part != "." {
            guard type == S_IFDIR, part != ".." else { return nil }
            u.appendPathComponent(part, isDirectory: false)
            var st = stat()
            guard Darwin.lstat(u.path, &st) == 0 else { return nil }
            type = st.st_mode & S_IFMT
            if type == S_IFLNK && !deleting { return nil }
        }
        return (u, type)
    }

    private func cleanName(_ n: String) -> String? {
        let t = n.trimmingCharacters(in: .whitespaces)
        return t.isEmpty || t == "." || t == ".." || t.count > 255 || t.unicodeScalars.contains("/") || t.unicodeScalars.contains { $0.value < 32 } ? nil : t
    }

    private func fsList(_ m: JSON) -> JSON {
        let path = m["path"] as? String ?? ""
        var out = msg("fs.list", ["path": path])
        let fm = FileManager.default
        guard let (dir, type) = at(path), type == S_IFDIR else {
            out["error"] = "That folder isn’t there any more"
            out["items"] = [Any]()
            return out
        }
        let hidden = m.bool("hidden")
        let keys: [URLResourceKey] = [.isSymbolicLinkKey, .isDirectoryKey, .fileSizeKey, .contentModificationDateKey]
        let list = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: hidden ? [] : [.skipsHiddenFiles])) ?? []
        var items: [JSON] = []
        for u in list.prefix(5000) {
            guard let v = try? u.resourceValues(forKeys: Set(keys)), v.isSymbolicLink == false else { continue }
            let d = v.isDirectory == true
            var o: JSON = ["name": u.lastPathComponent, "dir": d, "at": Int64((v.contentModificationDate ?? Date()).timeIntervalSince1970 * 1000)]
            if d { o["n"] = ((try? fm.contentsOfDirectory(atPath: u.path)) ?? []).filter { hidden || !$0.hasPrefix(".") }.count }
            else { o["size"] = Int64(v.fileSize ?? 0) }
            items.append(o)
        }
        if let a = try? fm.attributesOfFileSystem(forPath: root.path) {
            out["free"] = (a[.systemFreeSize] as? NSNumber)?.int64Value ?? 0
            out["total"] = (a[.systemSize] as? NSNumber)?.int64Value ?? 0
        }
        out["items"] = items
        return out
    }

    // mkdir {path (the folder), name} | rename {path (the item), name} | delete {path (the folder), paths}.
    private func fsDo(_ m: JSON) -> JSON {
        let a = m.str("a", max: 20), path = m["path"] as? String ?? ""
        let done = { (ok: Bool, error: String, folder: String) -> JSON in
            var o = msg("fs.done", ["ref": m.str("ref", max: 60), "ok": ok, "path": folder])
            if !error.isEmpty { o["error"] = error }
            return o
        }
        let fm = FileManager.default
        guard let (f, type) = at(path) else { return done(false, "Not in TwinDesk’s folder", path) }
        let name = cleanName(m.str("name", max: 300))
        let invalidateActivity = {
            DispatchQueue.main.async {
                self.core.files.receivedActivityChanged()
                self.core.changed()
            }
        }
        switch a {
        case "mkdir":
            guard type == S_IFDIR, let n = name else { return done(false, "That name won’t do", path) }
            let d = f.appendingPathComponent(n, isDirectory: true)
            let created = Darwin.mkdir(d.path, 0o755) == 0
            if !created && errno == EEXIST { return done(false, "\(n) is already there", path) }
            if created && Files.affectsReceivedActivity(d) { invalidateActivity() }
            return done(created, "", path)
        case "rename":
            let parent = (path as NSString).deletingLastPathComponent
            guard let n = name, f.path != root.path else { return done(false, "That name won’t do", parent) }
            let to = f.deletingLastPathComponent().appendingPathComponent(n, isDirectory: false)
            let affected = Files.affectsReceivedActivity(f)
            let moved = Darwin.renamex_np(f.path, to.path, UInt32(RENAME_EXCL)) == 0
            if !moved && errno == EEXIST { return done(false, "\(n) is already there", parent) }
            if moved && (affected || Files.affectsReceivedActivity(to)) { invalidateActivity() }
            return done(moved, "", parent)
        case "delete":
            var failed = 0
            var affected = false
            for p in (m["paths"] as? [String]) ?? [] {
                guard let (item, kind) = at(p, deleting: true), item.path != root.path else { failed += 1; continue }
                let isReceived = Files.affectsReceivedActivity(kind == S_IFLNK ? item.deletingLastPathComponent() : item)
                do {
                    try fm.removeItem(at: item)
                    affected = affected || isReceived
                } catch { failed += 1 }
            }
            if affected { invalidateActivity() }
            return done(failed == 0, failed == 0 ? "" : "Couldn’t delete \(failed) item\(failed == 1 ? "" : "s")", path)
        default: return done(false, "", path)
        }
    }

    // To the computer, folders with what's in them (their paths kept).
    private func fsSave(_ paths: [String]) {
        let fm = FileManager.default
        var urls: [URL] = [], rels: [String] = []
        for p in paths.prefix(500) {
            guard let (f, type) = at(p), f.path != root.path else { continue }
            if type == S_IFREG { urls.append(f); rels.append(f.lastPathComponent); continue }
            guard type == S_IFDIR else { continue }
            let base = f.deletingLastPathComponent().standardizedFileURL.path
            let e = fm.enumerator(at: f, includingPropertiesForKeys: [.isRegularFileKey])
            while let u = e?.nextObject() as? URL, urls.count < 10000 {
                guard (try? u.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
                urls.append(u)
                rels.append(String(u.standardizedFileURL.path.dropFirst(base.count + 1)))
            }
        }
        if !urls.isEmpty { core.files.send(urls, rels: rels) }
    }

    private func fsExpect(_ batch: String, _ path: String) {
        guard !batch.isEmpty, let (dir, type) = at(path), type == S_IFDIR else { return }
        core.files.expect(batch, into: dir) { ok in
            var o = msg("fs.done", ["ok": ok, "path": path])
            if !ok { o["error"] = "Not everything arrived" }
            self.core.send(o)
        }
    }
}

// What iOS lets us do with the photo library.
enum PhotoAccess {
    case ok, partial, ask, denied
    static var now: PhotoAccess {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized: return .ok
        case .limited: return .partial
        case .notDetermined: return .ask
        default: return .denied
        }
    }
    var wire: String { switch self { case .ok: return "ok"; case .partial: return "partial"; case .ask: return "ask"; case .denied: return "none" } }
}
