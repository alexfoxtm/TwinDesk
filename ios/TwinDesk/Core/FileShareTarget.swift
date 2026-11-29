// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

struct FileShareTarget: Identifiable {
    let id: String
    let name: String

    static func advertised(_ value: Any?, excluding current: String?) -> [FileShareTarget] {
        guard let targets = value as? [[String: Any]], targets.count <= 16 else { return [] }
        var ids = Set<String>()
        return targets.compactMap { item in
            guard let id = item["id"] as? String, id != current,
                  id.range(of: #"^[A-Za-z0-9._-]{1,64}\z"#, options: .regularExpression) != nil,
                  let rawName = item["name"] as? String, rawName.count <= 128 else { return nil }
            let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, name.rangeOfCharacter(from: .controlCharacters) == nil,
                  ids.insert(id).inserted else { return nil }
            return FileShareTarget(id: id, name: name)
        }
    }
}
