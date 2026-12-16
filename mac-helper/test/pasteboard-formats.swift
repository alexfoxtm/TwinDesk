// TwinDesk — GPL-3.0, see LICENSE.
// The pasteboard forms Electron cannot read: a copy that is only RTF or HTML is text, and one
// that is only TIFF or HEIC is a PNG picture. Named pasteboards only: the person's own clipboard
// is never touched. Run from mac-helper/:
//   swiftc -I Sources/ClipboardImageBridge/include -o /tmp/pasteboard-formats \
//     Sources/macshare-helper/PasteboardText.swift test/pasteboard-formats.swift && /tmp/pasteboard-formats
import Cocoa
import ImageIO
import UniformTypeIdentifiers
import ClipboardImageBridge

@main
struct PasteboardFormatsTest {
  static let deadline = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) + 3_000_000_000

  static func board() -> NSPasteboard {
    let pb = NSPasteboard(name: NSPasteboard.Name("twindesk-test.\(UUID().uuidString)"))
    pb.clearContents()
    return pb
  }

  static func image() -> NSImage {
    let img = NSImage(size: NSSize(width: 4, height: 4))
    img.lockFocus()
    NSColor.red.setFill()
    NSBezierPath(rect: NSRect(x: 0, y: 0, width: 4, height: 4)).fill()
    img.unlockFocus()
    return img
  }

  static func rich(_ text: String, _ type: NSAttributedString.DocumentType) -> Data {
    let s = NSAttributedString(string: text, attributes: [.font: NSFont.boldSystemFont(ofSize: 13)])
    return try! s.data(from: NSRange(location: 0, length: s.length), documentAttributes: [.documentType: type])
  }

  static func isPng(_ data: Data?) -> Bool {
    guard let data, data.count > 8 else { return false }
    return data.prefix(8) == Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  }

  static func main() {
    // Plain text is unchanged.
    let plain = board()
    plain.declareTypes([.string], owner: nil)
    plain.setString("plain", forType: .string)
    precondition(pasteboardPlainText(plain) == "plain", "plain text is read as before")

    // RTF only, then HTML only, with no plain text type.
    let rtf = board()
    rtf.declareTypes([.rtf], owner: nil)
    rtf.setData(rich("Hello rich", .rtf), forType: .rtf)
    precondition(pasteboardPlainText(rtf).trimmingCharacters(in: .whitespacesAndNewlines) == "Hello rich", "RTF-only text is read")

    let html = board()
    html.declareTypes([.html], owner: nil)
    html.setData(rich("Hello html", .html), forType: .html)
    precondition(html.string(forType: .string) == nil, "the HTML copy has no plain text of its own")
    precondition(pasteboardPlainText(html).trimmingCharacters(in: .whitespacesAndNewlines) == "Hello html", "HTML-only text is read")

    // No text form at all: the old empty answer, not a made-up one.
    let unknown = board()
    unknown.declareTypes([NSPasteboard.PasteboardType("com.example.unknown")], owner: nil)
    unknown.setData(Data([1, 2, 3]), forType: NSPasteboard.PasteboardType("com.example.unknown"))
    precondition(pasteboardPlainText(unknown).isEmpty, "an unknown copy is still no text")

    // TIFF only, then HEIC only: Electron's clipboard read has neither, the helper converts both.
    let tiff = board()
    tiff.declareTypes([.tiff], owner: nil)
    tiff.setData(image().tiffRepresentation!, forType: .tiff)
    precondition(isPng(TDClipboardImagePNG(tiff, deadline)), "TIFF-only is a PNG")

    let heicType = NSPasteboard.PasteboardType(UTType.heic.identifier)
    let heicData = NSMutableData()
    if let source = CGImageSourceCreateWithData(image().tiffRepresentation! as CFData, nil),
       let cg = CGImageSourceCreateImageAtIndex(source, 0, nil),
       let dest = CGImageDestinationCreateWithData(heicData, UTType.heic.identifier as CFString, 1, nil) {
      CGImageDestinationAddImage(dest, cg, nil)
      precondition(CGImageDestinationFinalize(dest), "the test HEIC is made")
      let heic = board()
      heic.declareTypes([heicType], owner: nil)
      heic.setData(heicData as Data, forType: heicType)
      precondition(isPng(TDClipboardImagePNG(heic, deadline)), "HEIC-only is a PNG")
    }
    print("pasteboard formats: ok")
  }
}
