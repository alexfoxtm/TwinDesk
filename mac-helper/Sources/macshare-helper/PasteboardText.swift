// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The copy's plain text, including the forms Electron's clipboard read leaves out.
import Cocoa

// Its own string type first. Then the text of its rich form (RTF, then HTML): a copy that is only
// rich text has no string type, so it would otherwise look empty and never be sent. A missing rich
// form is the old behaviour: no text.
func pasteboardPlainText(_ pb: NSPasteboard) -> String {
  if let text = pb.string(forType: .string) { return text }
  if let data = pb.data(forType: .rtf),
     let rich = try? NSAttributedString(data: data, options: [.documentType: NSAttributedString.DocumentType.rtf],
                                       documentAttributes: nil) {
    return rich.string
  }
  if let data = pb.data(forType: .html),
     let rich = try? NSAttributedString(data: data, options: [.documentType: NSAttributedString.DocumentType.html,
                                                             .characterEncoding: String.Encoding.utf8.rawValue],
                                       documentAttributes: nil) {
    return rich.string
  }
  return ""
}
