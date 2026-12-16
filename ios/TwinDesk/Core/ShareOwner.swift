// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who a waiting share belongs to: the computer and pairing that were current when the person
// shared it. A waiting file is never handed to another computer or another pairing, since a new
// pairing can take the same device id. A share made with no computer paired belongs to nobody
// and may go to the first computer paired.
import Foundation

struct ShareOwner: Equatable {
    let id: String
    let fp: String
    let token: String

    init(id: String, fp: String, token: String) {
        self.id = id
        self.fp = fp
        self.token = token
    }

    // May a waiting share owned by `owner` go to the computer `host` connected now?
    // An ownerless share (made with no computer paired) goes to the first one, as before.
    static func goes(_ owner: ShareOwner?, to host: ShareOwner) -> Bool {
        guard let owner else { return true }
        return owner == host
    }

    // A forgotten computer takes its own waiting shares with it. An ownerless share is not its.
    func belongs(to forgotten: String) -> Bool { id == forgotten }
}
