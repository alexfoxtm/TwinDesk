// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Photos picker decision: when a JPEG is required (not plain jpg/jpeg/png/gif, or over
// maxFile) and the encoder returns nil, nothing is posted. The caller passes the existing
// couldn't-read result (no bytes, not too big) so the note names the photo, as the Files
// picker does. No SVG rasterizer here.
import Foundation

enum DropPhotos {
    static func prepared(ext: String, data: Data, maxFile: Int, jpeg: (Data) -> Data?) -> (ext: String, data: Data?, tooBig: Bool) {
        let plain = ["jpg", "jpeg", "png", "gif"].contains(ext.lowercased())
        if plain && data.count <= maxFile { return (ext, data, false) }
        guard let j = jpeg(data) else { return (ext, nil, false) }
        if j.count > maxFile { return ("jpg", nil, true) }
        return ("jpg", j, false)
    }
}
