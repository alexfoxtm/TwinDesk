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
    // A TIFF of the same pixels is past it too (about 9 MB uncompressed).
    static func noiseCGImage(_ w: Int, _ h: Int) -> CGImage {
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
        return cg
    }

    static func encode(_ cg: CGImage, as type: UTType) -> Data {
        let out = NSMutableData()
        guard let dst = CGImageDestinationCreateWithData(out as CFMutableData, type.identifier as CFString, 1, nil) else {
            fatalError("destination")
        }
        CGImageDestinationAddImage(dst, cg, nil)
        guard CGImageDestinationFinalize(dst) else { fatalError("encode") }
        return out as Data
    }

    static func noisePNG(_ w: Int, _ h: Int) -> Data {
        encode(noiseCGImage(w, h), as: .png)
    }

    static func noiseTIFF(_ w: Int, _ h: Int) -> Data {
        encode(noiseCGImage(w, h), as: .tiff)
    }

    static func noiseJPEG(_ w: Int, _ h: Int) -> Data {
        encode(noiseCGImage(w, h), as: .jpeg)
    }

    static func solidCGImage(_ w: Int, _ h: Int, red: UInt8, green: UInt8, blue: UInt8) -> CGImage {
        let packed: UInt32 = 0xFF000000 | (UInt32(red) << 16) | (UInt32(green) << 8) | UInt32(blue)
        let px = [UInt32](repeating: packed, count: w * h)
        let cfData = px.withUnsafeBytes { Data($0) } as CFData
        guard let provider = CGDataProvider(data: cfData) else { fatalError("provider") }
        guard let cg = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                               space: CGColorSpaceCreateDeviceRGB(),
                               bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                               provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else {
            fatalError("image")
        }
        return cg
    }

    static func twoPageTIFF(first: CGImage, second: CGImage) -> Data {
        let out = NSMutableData()
        guard let dst = CGImageDestinationCreateWithData(out as CFMutableData, UTType.tiff.identifier as CFString, 2, nil) else {
            fatalError("destination")
        }
        CGImageDestinationAddImage(dst, first, nil)
        CGImageDestinationAddImage(dst, second, nil)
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

    static func tiffOverLimitGoesAsJpeg() {
        testRoot = testBase.appendingPathComponent("file-tiff")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        // Outside the FileInfo.image preview allowlist, but the encoder accepts it.
        let tiff = noiseTIFF(1500, 1500)
        precondition(tiff.count > Drop.maxFile, "fixture must exceed the limit, got \(tiff.count)")
        precondition(tiff.count <= 64 * 1024 * 1024, "fixture must stay within the picture cap")
        let source = testRoot.appendingPathComponent("scan.tiff")
        try! tiff.write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop, timeout: 60) { drop.view().contains { $0.file != nil } }, "a TIFF over 5 MB is sent as a JPEG that fits")
        let item = drop.view().first { $0.file != nil }!
        let file = item.file!
        precondition(file.name == "scan.jpg", "renamed with a .jpg ending, got \(file.name)")
        precondition(file.mime == "image/jpeg", "sent as JPEG, got \(file.mime)")
        precondition(file.image, "still shows as a picture")
        let bytes = try! Data(contentsOf: drop.fileURL(item)!)
        precondition(Int64(bytes.count) == file.size, "stored size matches")
        precondition(bytes.count <= Drop.maxFile, "fits the limit, got \(bytes.count)")
        precondition(bytes.count < tiff.count, "smaller than the original")
        precondition(bytes[0] == 0xFF && bytes[1] == 0xD8, "JPEG bytes")
        guard let src = CGImageSourceCreateWithData(bytes as CFData, nil), CGImageSourceGetCount(src) > 0 else {
            preconditionFailure("posted JPEG decodes")
        }
        print("PASS tiffOverLimitGoesAsJpeg")
    }

    static func tiffUnderLimitGoesAsJpeg() {
        testRoot = testBase.appendingPathComponent("file-tiff-small")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        // A non-plain picture at or under 5 MB goes as a JPEG too, as the Photos picker does.
        let tiff = noiseTIFF(400, 400)
        precondition(!tiff.isEmpty, "fixture must encode")
        precondition(tiff.count <= Drop.maxFile, "fixture must stay at or under the limit, got \(tiff.count)")
        let source = testRoot.appendingPathComponent("scan.tiff")
        try! tiff.write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop, timeout: 60) { drop.view().contains { $0.file != nil } }, "a TIFF at or under 5 MB is sent as a JPEG that fits")
        let item = drop.view().first { $0.file != nil }!
        let file = item.file!
        precondition(file.name == "scan.jpg", "renamed with a .jpg ending, got \(file.name)")
        precondition(file.mime == "image/jpeg", "sent as JPEG, got \(file.mime)")
        precondition(file.image, "still shows as a picture")
        let bytes = try! Data(contentsOf: drop.fileURL(item)!)
        precondition(Int64(bytes.count) == file.size, "stored size matches")
        precondition(bytes.count <= Drop.maxFile, "fits the limit, got \(bytes.count)")
        precondition(bytes[0] == 0xFF && bytes[1] == 0xD8, "JPEG bytes")
        guard let src = CGImageSourceCreateWithData(bytes as CFData, nil), CGImageSourceGetCount(src) > 0 else {
            preconditionFailure("posted JPEG decodes")
        }
        print("PASS tiffUnderLimitGoesAsJpeg")
    }

    static func plainUnderLimitStays() {
        testRoot = testBase.appendingPathComponent("file-plain-small")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        let png = noisePNG(100, 100)
        precondition(!png.isEmpty, "fixture must encode")
        precondition(png.count <= Drop.maxFile, "fixture must stay at or under the limit, got \(png.count)")
        let jpeg = noiseJPEG(200, 200)
        precondition(!jpeg.isEmpty, "fixture must encode")
        precondition(jpeg.count <= Drop.maxFile, "fixture must stay at or under the limit, got \(jpeg.count)")
        let pngSource = testRoot.appendingPathComponent("small.png")
        try! png.write(to: pngSource)
        let jpegSource = testRoot.appendingPathComponent("small.jpg")
        try! jpeg.write(to: jpegSource)
        drop.postFiles(to: "mac-a", urls: [pngSource, jpegSource])
        precondition(waitUntil(drop, timeout: 60) { drop.view().filter({ $0.file != nil }).count == 2 }, "both plain pictures are posted as they are")
        let byName = Dictionary(uniqueKeysWithValues: drop.view().compactMap { $0.file.map { ($0.name, $0) } })
        let pngFile = byName["small.png"]!
        precondition(pngFile.mime == "image/png", "png stays png, got \(pngFile.mime)")
        precondition(pngFile.image, "still shows as a picture")
        let pngItem = drop.view().first { $0.file?.name == "small.png" }!
        precondition(try! Data(contentsOf: drop.fileURL(pngItem)!) == png, "png bytes unchanged")
        let jpegFile = byName["small.jpg"]!
        precondition(jpegFile.mime == "image/jpeg", "jpeg stays jpeg, got \(jpegFile.mime)")
        precondition(jpegFile.image, "still shows as a picture")
        let jpegItem = drop.view().first { $0.file?.name == "small.jpg" }!
        precondition(try! Data(contentsOf: drop.fileURL(jpegItem)!) == jpeg, "jpeg bytes unchanged")
        print("PASS plainUnderLimitStays")
    }

    static func multiPageStaysFirstFrameOnly() {
        testRoot = testBase.appendingPathComponent("file-multipage")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        // Landscape first frame, portrait second: only the first may arrive.
        let first = solidCGImage(300, 200, red: 255, green: 0, blue: 0)
        let second = solidCGImage(200, 300, red: 0, green: 0, blue: 255)
        let tiff = twoPageTIFF(first: first, second: second)
        precondition(!tiff.isEmpty, "fixture must encode")
        precondition(tiff.count <= Drop.maxFile, "fixture must stay at or under the limit, got \(tiff.count)")
        guard let fixtureSrc = CGImageSourceCreateWithData(tiff as CFData, nil) else { fatalError("fixture") }
        precondition(CGImageSourceGetCount(fixtureSrc) == 2, "fixture must hold two pages")
        let source = testRoot.appendingPathComponent("multi.tiff")
        try! tiff.write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop, timeout: 60) { drop.view().contains { $0.file != nil } }, "a multi-page picture is sent as one JPEG")
        let item = drop.view().first { $0.file != nil }!
        let file = item.file!
        precondition(file.name == "multi.jpg", "renamed with a .jpg ending, got \(file.name)")
        precondition(file.mime == "image/jpeg", "sent as JPEG, got \(file.mime)")
        let bytes = try! Data(contentsOf: drop.fileURL(item)!)
        precondition(bytes[0] == 0xFF && bytes[1] == 0xD8, "JPEG bytes")
        guard let src = CGImageSourceCreateWithData(bytes as CFData, nil) else { preconditionFailure("posted JPEG decodes"); }
        precondition(CGImageSourceGetCount(src) == 1, "posted JPEG holds the first frame only")
        guard let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { preconditionFailure("posted JPEG decodes") }
        precondition(cg.width == 300 && cg.height == 200, "first frame size, got \(cg.width)x\(cg.height)")
        print("PASS multiPageStaysFirstFrameOnly")
    }

    static func svgUnderLimitStaysCouldNotRead() {
        testRoot = testBase.appendingPathComponent("file-svg")
        try? FileManager.default.removeItem(at: testRoot)
        let core = Core()
        let drop = prepare(core)
        // An image by extension that the encoder cannot turn into a JPEG is not posted as-is.
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"32\" height=\"32\"><rect width=\"32\" height=\"32\" fill=\"red\"/></svg>"
        let bytes = svg.data(using: .utf8)!
        precondition(bytes.count == 110, "fixture must stay the 110-byte logo, got \(bytes.count)")
        precondition(bytes.count <= Drop.maxFile, "fixture must stay at or under the limit")
        let source = testRoot.appendingPathComponent("logo.svg")
        try! bytes.write(to: source)
        drop.postFiles(to: "mac-a", urls: [source])
        precondition(waitUntil(drop) { !drop.note.isEmpty }, "a note names the unreadable picture")
        precondition(!drop.view().contains { $0.file != nil }, "nothing is posted")
        precondition(drop.note == "Couldn’t read logo.svg. If it’s in iCloud, open it in Photos first.", "got: \(drop.note)")
        print("PASS svgUnderLimitStaysCouldNotRead")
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
        precondition(drop.note == "Too large for Drop (64 MB at most): huge.png. Send it from Files instead.", "got: \(drop.note)")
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
        tiffOverLimitGoesAsJpeg()
        tiffUnderLimitGoesAsJpeg()
        plainUnderLimitStays()
        multiPageStaysFirstFrameOnly()
        svgUnderLimitStaysCouldNotRead()
        textOverLimitStaysTooLarge()
        pictureOver64MBStaysTooLarge()
        unreadablePictureStaysCouldNotRead()
    }
}
