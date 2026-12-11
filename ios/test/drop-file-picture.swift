// TwinDesk — GPL-3.0, see LICENSE.
// The file picker sends a picture over the limit as a JPEG that fits (as the Photos picker does).
// Compiled with the production Drop body by run-drop-file-picture.py in a disposable directory.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

@main
struct DropFilePictureTests {
    static func deliver(_ drop: Drop, _ core: Core, _ t: String, _ m: JSON) {
        var m = m
        m["_filesRoute"] = core.link.route
        precondition(drop.onMessage(t, m))
        _ = drop.view() // serial queue barrier
    }

    static func prepare(_ core: Core) -> Drop {
        try! FileManager.default.createDirectory(at: testRoot, withIntermediateDirectories: true)
        let drop = Drop(core)
        drop.setOn(true)
        drop.onWelcome(Computer(), [:])
        deliver(drop, core, Drop.WHO, ["members": [["id": "mac-a", "name": "Mac", "os": "mac", "online": true]]])
        return drop
    }

    // Polls the room and lets the main queue drain (the note is set there).
    static func waitUntil(_ drop: Drop, timeout: TimeInterval = 30, _ check: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while !check() {
            if Date() > end { return false }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        return check()
    }

    // Deterministic noise: a 1500x1500 PNG is past the 5 MB limit and decodes.
    static func noisePNG(_ w: Int, _ h: Int) -> Data {
        var px = [UInt32](repeating: 0, count: w * h)
        var s: UInt64 = 1
        for i in 0 ..< px.count {
            s = s &* 6364136223846793005 &+ 1442695040888963407
            px[i] = 0xFF000000 | UInt32((s >> 33) & 0xFFFFFF)
        }
        let cfData = px.withUnsafeBytes { Data($0) } as CFData
        guard let provider = CGDataProvider(data: cfData) else { fatalError("provider") }
        guard let cg = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                               space: CGColorSpaceCreateDeviceRGB(),
                               bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                               provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else {
            fatalError("image")
        }
        let out = NSMutableData()
        guard let dst = CGImageDestinationCreateWithData(out as CFMutableData, UTType.png.identifier as CFString, 1, nil) else {
            fatalError("destination")
        }
        CGImageDestinationAddImage(dst, cg, nil)
        guard CGImageDestinationFinalize(dst) else { fatalError("encode") }
        return out as Data
    }

    static func pictureOverLimitGoesAsJpeg() {
        testRoot = testBase.appendingPathComponent("file-picture")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        let png = noisePNG(1500, 1500)
        precondition(png.count > Drop.maxFile, "fixture must exceed the limit, got \(png.count)")
        precondition(png.count <= 64 * 1024 * 1024, "fixture must stay within the picture cap")
        let source = testRoot.appendingPathComponent("camera.png")
        try! png.write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop, timeout: 60) { drop.view().contains { $0.file != nil } }, "a picture over 5 MB is sent as a JPEG that fits")
        let item = drop.view().first { $0.file != nil }!
        let file = item.file!
        precondition(file.name == "camera.jpg", "renamed with a .jpg ending, got \(file.name)")
        precondition(file.mime == "image/jpeg", "sent as JPEG, got \(file.mime)")
        precondition(file.image, "still shows as a picture")
        let bytes = try! Data(contentsOf: drop.fileURL(item)!)
        precondition(Int64(bytes.count) == file.size, "stored size matches")
        precondition(bytes.count <= Drop.maxFile, "fits the limit, got \(bytes.count)")
        precondition(bytes.count < png.count, "smaller than the original")
        precondition(bytes[0] == 0xFF && bytes[1] == 0xD8, "JPEG bytes")
        print("PASS pictureOverLimitGoesAsJpeg")
    }

    static func textOverLimitStaysTooLarge() {
        testRoot = testBase.appendingPathComponent("file-text")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        let source = testRoot.appendingPathComponent("notes.txt")
        try! Data(repeating: 97, count: Drop.maxFile + 1).write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop) { !drop.note.isEmpty }, "a note names the refused file")
        precondition(!drop.view().contains { $0.file != nil }, "nothing is posted")
        precondition(drop.note == "Too large for Drop (5 MB at most): notes.txt. Send it from Files instead.", "got: \(drop.note)")
        print("PASS textOverLimitStaysTooLarge")
    }

    static func pictureOver64MBStaysTooLarge() {
        testRoot = testBase.appendingPathComponent("file-huge")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        let source = testRoot.appendingPathComponent("huge.png")
        FileManager.default.createFile(atPath: source.path, contents: nil)
        let handle = try! FileHandle(forWritingTo: source)
        try! handle.truncate(atOffset: UInt64(64 * 1024 * 1024) + 1)
        try! handle.close()
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop) { !drop.note.isEmpty }, "a note names the refused picture")
        precondition(!drop.view().contains { $0.file != nil }, "nothing is posted")
        precondition(drop.note == "Too large for Drop (5 MB at most): huge.png. Send it from Files instead.", "got: \(drop.note)")
        print("PASS pictureOver64MBStaysTooLarge")
    }

    static func unreadablePictureStaysCouldNotRead() {
        testRoot = testBase.appendingPathComponent("file-broken")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        let broken = testRoot.appendingPathComponent("broken.heic")
        try! Data(repeating: 7, count: Drop.maxFile + 1).write(to: broken)
        let missing = testRoot.appendingPathComponent("gone.jpg")
        drop.postFiles(to: "mac-a", urls: [broken, missing])
        precondition(waitUntil(drop) { !drop.note.isEmpty }, "a note names the unreadable pictures")
        precondition(!drop.view().contains { $0.file != nil }, "nothing is posted")
        precondition(drop.note == "Couldn’t read broken.heic, gone.jpg. If it’s in iCloud, open it in Photos first.", "got: \(drop.note)")
        print("PASS unreadablePictureStaysCouldNotRead")
    }

    static func main() {
        pictureOverLimitGoesAsJpeg()
        textOverLimitStaysTooLarge()
        pictureOver64MBStaysTooLarge()
        unreadablePictureStaysCouldNotRead()
    }
}
