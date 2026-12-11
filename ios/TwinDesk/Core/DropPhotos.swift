// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Photos picker decision: a picture that requires a JPEG (not plain jpg/jpeg/png/gif,
// or over maxFile) and fails to encode posts nothing — the caller passes the existing
// couldn't-read result (no bytes, not too big) so the note names the photo, as the Files
// picker does. A video keeps the parent's behavior (posted as is at or under maxFile,
// too large above) because Drop.jpeg returns nil for a video by design. No SVG rasterizer
// here and no video transcoder.
import Foundation
import UniformTypeIdentifiers

enum DropPhotos {
    static func prepared(ext: String, data: Data, maxFile: Int, jpeg: (Data) -> Data?) -> (ext: String, data: Data?, tooBig: Bool) {
        // Only pictures go through the JPEG step, as postFiles does; the picker also offers videos.
        guard UTType(filenameExtension: ext)?.conforms(to: .image) == true else {
            if data.count > maxFile { return (ext, nil, true) }
            return (ext, data, false)
        }
        let plain = ["jpg", "jpeg", "png", "gif"].contains(ext.lowercased())
        if plain && data.count <= maxFile { return (ext, data, false) }
        guard let j = jpeg(data) else { return (ext, nil, false) }
        if j.count > maxFile { return ("jpg", nil, true) }
        return ("jpg", j, false)
    }
}
