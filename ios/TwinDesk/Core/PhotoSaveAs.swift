// TwinDesk — GPL-3.0, see LICENSE.
// The computer's Save As request for one photo (media.saveAs), kept apart from Hub (Photos, UIKit)
// so it can be checked on macOS without a device. The Mac offers Save As only for a photo, on the
// connection the listing came from, and withdraws it when that connection changes.
import Foundation

enum PhotoSaveAs {
    struct Request: Equatable {
        let id: String
        let batch: String
    }

    enum Plan: Equatable {
        case ignore // not ours to answer: a bad request, or the route it came on is gone
        case fail(String) // that photo cannot be read: media.saveAs {batch, ok: false}
        case send(Request)
    }

    // i123: a photo this session listed, with a batch shaped as Android accepts it
    // ([0-9a-f]{8}-…, and the Mac's randomUUID is lowercase). v123 (a video), i, i12x, i with 19
    // digits, an empty, uppercase or malformed batch: no.
    static func request(id: String, batch: String) -> Request? {
        guard isBatch(batch) else { return nil }
        guard id.count <= 19, id.first == "i" else { return nil }
        let digits = id.dropFirst()
        guard !digits.isEmpty, digits.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        return Request(id: id, batch: batch)
    }

    // What to do with a request on the route it came on. The route is checked again when the answer
    // is sent (Link.sendFile), so a stale one is ignored here and the answer is dropped there too.
    static func plan(id: String, batch: String, routeCurrent: Bool, photo: Bool) -> Plan {
        guard let r = request(id: id, batch: batch), routeCurrent else { return .ignore }
        return photo ? .send(r) : .fail(r.batch)
    }

    // The answer when the photo could not be read or its file offer could not be sent.
    static func failed(_ batch: String) -> [String: Any] { ["batch": batch, "ok": false] }

    private static func isBatch(_ s: String) -> Bool {
        let bytes = Array(s.utf8)
        guard bytes.count == 36 else { return false }
        for (i, b) in bytes.enumerated() {
            switch i {
            case 8, 13, 18, 23: if b != UInt8(ascii: "-") { return false }
            default: if !((b >= 48 && b <= 57) || (b >= 97 && b <= 102)) { return false } // 0-9 a-f
            }
        }
        return true
    }
}
