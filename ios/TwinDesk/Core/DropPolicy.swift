// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation
import CoreFoundation

enum DropPolicy {
    struct Header {
        let id: String
        let from: String
        let to: String
        let at: Int64
    }

    static func isID(_ value: String) -> Bool {
        value.range(of: #"^[A-Za-z0-9_.:-]{1,64}\z"#, options: .regularExpression) != nil
    }

    static func isItemID(_ value: String) -> Bool {
        value.range(of: #"^[A-Za-z0-9_-]{8,64}\z"#, options: .regularExpression) != nil
    }

    static func maySelect(_ value: String, members: [String]) -> Bool {
        value == "*" || isID(value) && members.contains(value)
    }

    static func header(_ value: [String: Any], me: String) -> Header? {
        guard let id = value["id"] as? String, isItemID(id),
              let from = value["from"] as? String, isID(from),
              let to = value["to"] as? String, to == "*" || isID(to),
              to == "*" || to == me || from == me,
              let number = value["at"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, number.doubleValue > 0, number.doubleValue <= 9_007_199_254_740_991,
              number.doubleValue.rounded(.towardZero) == number.doubleValue else { return nil }
        return Header(id: id, from: from, to: to, at: number.int64Value)
    }

    // A phone is a leaf. Only its own posts can be synchronized back to a computer.
    static func mayAnswer(author: String, me: String) -> Bool { author == me }
}
