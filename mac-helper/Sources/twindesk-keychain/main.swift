// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's data protection keychain item, for mac/keychain.js. SecItem only: no file
// keychain, no enumeration, no access group of another app.
//
// get writes the item's bytes to stdout; set reads them from stdin; neither logs, and argv
// carries only the operation. Exit codes: 0 ok, 3 no such item, 2 a failure (its status on
// stderr, never the item's data).
import Foundation
import Security

// The one item mac/keychain.js owns. Keep in step with OWN_ITEMS there.
private let service = "io.github.alexfoxtm.twindesk.secrets"
private let account = "master-v2"

private func item() -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: service,
     kSecAttrAccount as String: account]
}

// The iOS-style keychain: the item belongs to this app's access group, decided by its
// signature, not to an ACL naming one binary. A rebuilt app reads its own item with no dialog.
private func protected(_ attributes: [String: Any]) -> [String: Any] {
    var out = attributes
    out[kSecUseDataProtectionKeychain as String] = true
    return out
}

private func fail(_ status: OSStatus, _ op: String) -> Never {
    FileHandle.standardError.write(Data("twindesk-keychain: \(op) failed (\(status))\n".utf8))
    exit(2)
}

let op = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
switch op {
case "get":
    var query = protected(item())
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { exit(3) }
    guard status == errSecSuccess, let data = result as? Data else { fail(status, op) }
    FileHandle.standardOutput.write(data)
case "set":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty else { fail(errSecParam, op) }
    let update = [kSecValueData as String: data]
    var status = SecItemUpdate(protected(item()) as CFDictionary, update as CFDictionary)
    if status == errSecItemNotFound {
        var add = protected(item())
        add[kSecValueData as String] = data
        add[kSecAttrLabel as String] = "TwinDesk secrets"
        status = SecItemAdd(add as CFDictionary, nil)
    }
    guard status == errSecSuccess else { fail(status, op) }
case "delete":
    let status = SecItemDelete(protected(item()) as CFDictionary)
    if status == errSecItemNotFound { exit(3) }
    guard status == errSecSuccess else { fail(status, op) }
default:
    fail(errSecParam, "usage: twindesk-keychain get|set|delete")
}
