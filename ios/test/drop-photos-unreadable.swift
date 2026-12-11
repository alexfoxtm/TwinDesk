// TwinDesk — GPL-3.0, see LICENSE.
// A non-plain picture the JPEG encoder rejects posts nothing; a video keeps the parent's
// behavior (posted as is at or under the limit, too large above).
// Compiled with the production DropPhotos body: swiftc ios/TwinDesk/Core/DropPhotos.swift
// ios/test/drop-photos-unreadable.swift -o /tmp/drop-photos && /tmp/drop-photos
import Foundation

@main
struct DropPhotosUnreadableTests {
    static let maxFile = 5 * 1024 * 1024

    // The DropView lines before the fix: conversion failure kept the original bytes.
    static func legacy(ext: String, data: Data, jpeg: (Data) -> Data?) -> (String, Data?, Bool) {
        var e = ext
        var d = data
        let plain = ["jpg", "jpeg", "png", "gif"].contains(e.lowercased())
        if !plain || d.count > maxFile, let j = jpeg(d) { d = j; e = "jpg" }
        return (e, d.count > maxFile ? nil : d, d.count > maxFile)
    }

    static func check(_ name: String, _ cond: Bool) {
        if !cond { print("FAIL \(name)"); exit(1) }
        print("PASS \(name)")
    }

    static func main() {
        let small = Data(repeating: 7, count: 1024)
        let big = Data(repeating: 7, count: maxFile + 1)
        let tinyJpeg = Data([0xFF, 0xD8, 0xFF, 0xD9])
        let nilJpeg: (Data) -> Data? = { _ in nil }

        // The bug: a non-plain picture the encoder rejects was still posted.
        let legacyTiff = legacy(ext: "tiff", data: small, jpeg: nilJpeg)
        check("legacyPostsUnreadable", legacyTiff.1 != nil && legacyTiff.2 == false)

        // The fix: the same picture posts nothing, and the note names it (not too big).
        let fixed = DropPhotos.prepared(ext: "tiff", data: small, maxFile: maxFile, jpeg: nilJpeg)
        check("nonPlainJpegNilPostsNothing", fixed.data == nil && fixed.tooBig == false && fixed.ext == "tiff")

        // An HEIC over the limit the encoder rejects is couldn't-read, not too-large.
        let fixedBig = DropPhotos.prepared(ext: "heic", data: big, maxFile: maxFile, jpeg: nilJpeg)
        check("overLimitJpegNilIsCouldNotRead", fixedBig.data == nil && fixedBig.tooBig == false)

        // A plain png or jpeg under the limit stays as it is, even when the encoder would fail.
        let png = DropPhotos.prepared(ext: "png", data: small, maxFile: maxFile, jpeg: nilJpeg)
        check("plainPngUnderLimitStays", png.data == small && png.tooBig == false && png.ext == "png")
        let jpg = DropPhotos.prepared(ext: "jpg", data: small, maxFile: maxFile, jpeg: nilJpeg)
        check("plainJpgUnderLimitStays", jpg.data == small && jpg.tooBig == false && jpg.ext == "jpg")

        // A picture the encoder accepts is still posted as a JPEG.
        let converted = DropPhotos.prepared(ext: "heic", data: big, maxFile: maxFile, jpeg: { _ in tinyJpeg })
        check("convertiblePostsJpeg", converted.data == tinyJpeg && converted.tooBig == false && converted.ext == "jpg")

        // A video keeps the parent's behavior: posted as is at or under the limit.
        let mov = DropPhotos.prepared(ext: "mov", data: small, maxFile: maxFile, jpeg: nilJpeg)
        check("videoUnderLimitStays", mov.data == small && mov.tooBig == false && mov.ext == "mov")

        // A video over the limit is too large, not couldn't-read.
        let movBig = DropPhotos.prepared(ext: "mov", data: big, maxFile: maxFile, jpeg: nilJpeg)
        check("videoOverLimitIsTooLarge", movBig.data == nil && movBig.tooBig == true && movBig.ext == "mov")
    }
}
