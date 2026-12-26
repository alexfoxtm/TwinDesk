// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the iPhone remembers: its identity, the computers it paired with (hosts) and its settings.
// Hosts (with their tokens) live in the Keychain; switches in UserDefaults.
import Foundation
import Security
#if canImport(UIKit)
import UIKit
#endif

// A paired computer this phone connects to (it hosts the session).
struct Computer: Codable, Identifiable, Equatable {
    let id: String
    var name: String
    let os: String
    var address: String
    var port: UInt16
    let fp: String
    let token: String
    var lastSeen: Double
    var tailnetNode: String? = nil

    func sameMacPair(_ other: Computer) -> Bool {
        os == "mac" && other.os == os && !id.isEmpty && id == other.id && !fp.isEmpty && fp == other.fp &&
            !token.isEmpty && token == other.token && tailnetNode == other.tailnetNode
    }
}

final class Store {
    static let shared = Store()
    private let d = UserDefaults.standard
    private let lock = NSLock()
    // Under `lock`: pairings a Forget or a refusal ended. readHostsOrNil leaves them out, so they are
    // gone for every read and every commit even while the Keychain still holds them (a failed read
    // or write). `ending` is a list and id whose Forget is not saved yet: the record that shows up
    // there is ended, unless a new pairing was saved first. Empty again once a removal is saved.
    private var ended: Set<PairRecord> = []
    private var ending: Set<String> = []
    // Only hosts() takes the fast path. Authorization (hostsRead/whileSaved) and
    // read-modify-write operations still require a fresh, readable Keychain.
    private var cachedHosts: [String: [Computer]] = [:]

    let deviceId: String

    private init() {
        if let id = d.string(forKey: "deviceId"), Proto.isHex(id, min: 32, max: 32) {
            deviceId = id
        } else {
            deviceId = Proto.randomHex(16)
            d.set(deviceId, forKey: "deviceId")
        }
    }

    // iOS 16 and later tell apps only "iPhone" without a special entitlement, so the person names it
    // once (Settings › Name). Until then: "iPhone" or "iPad".
    var deviceName: String {
        get {
            if let n = d.string(forKey: "deviceName"), !n.trimmingCharacters(in: .whitespaces).isEmpty { return n }
            #if canImport(UIKit)
            return UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
            #else
            return "iPhone"
            #endif
        }
        set { d.set(String(newValue.trimmingCharacters(in: .whitespaces).prefix(64)), forKey: "deviceName") }
    }

    var model: String {
        var u = utsname()
        uname(&u)
        return withUnsafeBytes(of: &u.machine) { p in String(cString: p.bindMemory(to: CChar.self).baseAddress!) }
    }

    // The model as Apple sells it ("iPhone 16 Pro" for iPhone17,1: the hardware's numbers run a
    // generation ahead of the names, #448); a model not in the list keeps its identifier.
    var modelName: String { Self.models[model] ?? model }
    static let models: [String: String] = [
        "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max", "iPhone12,8": "iPhone SE (2nd generation)",
        "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12", "iPhone13,3": "iPhone 12 Pro", "iPhone13,4": "iPhone 12 Pro Max",
        "iPhone14,4": "iPhone 13 mini", "iPhone14,5": "iPhone 13", "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max",
        "iPhone14,6": "iPhone SE (3rd generation)", "iPhone14,7": "iPhone 14", "iPhone14,8": "iPhone 14 Plus",
        "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max", "iPhone15,4": "iPhone 15", "iPhone15,5": "iPhone 15 Plus",
        "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max",
        "iPhone17,1": "iPhone 16 Pro", "iPhone17,2": "iPhone 16 Pro Max", "iPhone17,3": "iPhone 16", "iPhone17,4": "iPhone 16 Plus", "iPhone17,5": "iPhone 16e",
        "iPhone18,1": "iPhone 17 Pro", "iPhone18,2": "iPhone 17 Pro Max", "iPhone18,3": "iPhone 17", "iPhone18,4": "iPhone Air",
    ]

    // ---- hosts (Keychain) ----

    private let service = "io.github.alexfoxtm.twindesk.ios.hosts"

    // list: "hosts" (computers), or "peerHosts" (phones, Peer.swift), kept apart.
    func hosts(_ list: String = "hosts") -> [Computer] {
        lock.lock(); defer { lock.unlock() }
        if ending.isEmpty, let cached = cachedHosts[list] { return cached }
        return readHosts(list)
    }

    // nil when the Keychain could not be read now: not the same as "no computer paired".
    func hostsRead(_ list: String = "hosts") -> [Computer]? {
        lock.lock(); defer { lock.unlock() }
        return readHostsOrNil(list)
    }

    private func readHosts(_ list: String = "hosts") -> [Computer] {
        readHostsOrNil(list) ?? []
    }

    // Under `lock`: every read of the saved pairings, so every commit below too. A pairing that was
    // ended is not here even while the Keychain still holds it, and its removal is retried. nil when
    // the Keychain could not be read now (locked, an error, unreadable data): not "nothing paired".
    private func readHostsOrNil(_ list: String = "hosts") -> [Computer]? {
        cachedHosts[list] = nil
        guard let hosts = keychainHosts(list) else { return nil }
        for h in hosts where ending.contains(endKey(h.id, list)) {
            cachedHosts.removeAll() // ended records apply across both lists
            ended.insert(PairRecord(id: h.id, fp: h.fp, token: h.token))
        }
        let kept = hosts.filter { !isEnded($0) }
        if kept.count == hosts.count || writeHosts(kept, list) {
            // Nothing ended is left in this list, so what was kept for it goes too.
            for h in hosts where isEnded(h) { forgetDefaults(h.id, list) }
            ending = ending.filter { !$0.hasPrefix(endKey("", list)) }
            cachedHosts[list] = kept
        }
        return kept
    }

    // A person's Forget whose removal is not saved: the pairing is gone here, but it is back after a
    // restart if the Keychain never takes the removal. True only for as long as that is so.
    func forgetUnsaved(_ list: String = "hosts") -> Bool {
        lock.lock(); defer { lock.unlock() }
        return ending.contains { $0.hasPrefix(endKey("", list)) }
    }

    private func isEnded(_ h: Computer) -> Bool {
        ended.contains(PairRecord(id: h.id, fp: h.fp, token: h.token))
    }
    private func endKey(_ id: String, _ list: String) -> String { "\(list)/\(id)" }

    // What the Keychain holds, ended pairings included: only a Forget needs to see those.
    private func keychainHosts(_ list: String) -> [Computer]? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: list, kSecReturnData as String: true]
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode([Computer].self, from: data)
    }

    @discardableResult
    private func writeHosts(_ list: [Computer], _ account: String = "hosts") -> Bool {
        cachedHosts[account] = nil
        guard let data = try? JSONEncoder().encode(list) else { return false }
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        // After first unlock: the app reconnects in the background while the phone is locked.
        let attrs: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var result = SecItemUpdate(q as CFDictionary, attrs as CFDictionary)
        if result == errSecItemNotFound {
            var add = q
            for (k, v) in attrs { add[k] = v }
            result = SecItemAdd(add as CFDictionary, nil)
        }
        guard result == errSecSuccess else { return false }
        // A raw Forget can leave another previously refused record on disk.
        if !list.contains(where: isEnded) { cachedHosts[account] = list }
        return true
    }

    func host(_ id: String, _ list: String = "hosts") -> Computer? { hosts(list).first { $0.id == id } }

    @discardableResult
    func putHost(_ h: Computer, _ list: String = "hosts", newPairing: Bool = false) -> Computer? {
        lock.lock(); defer { lock.unlock() }
        guard let hosts = readHostsOrNil(list) else { return nil }
        return putHostLocked(h, list, newPairing: newPairing, hosts: hosts)
    }

    // Writes a welcomed host only while the pairing this connection started from is still the
    // saved one (or nothing was saved then and nothing is now). A Forget
    // or a re-pairing that lands while its welcome is on the way replaces the record under this
    // same lock, so the old welcome writes nothing back. One successful read; the write's real
    // result is returned, and a failed read writes nothing.
    @discardableResult
    func commitWelcome(_ h: Computer, _ list: String = "hosts", from started: PairRecord?) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let hosts = readHostsOrNil(list) else { return false }
        let saved = hosts.first { $0.id == h.id }
        guard PairRecord.allows(started, saved: saved.flatMap { PairRecord(id: $0.id, fp: $0.fp, token: $0.token) }) else { return false }
        return putHostLocked(h, list, hosts: hosts) != nil
    }

    @discardableResult
    private func putHostLocked(_ h: Computer, _ list: String, newPairing: Bool = false, hosts: [Computer]) -> Computer? {
        if list == "hosts", newPairing || !hosts.contains(where: { $0.id == h.id && $0.fp == h.fp && $0.os == h.os && $0.token == h.token }) {
            d.removeObject(forKey: TaskAlerts.preferenceKey(h.id))
            d.removeObject(forKey: LaptopPower.preferenceKey(h.id))
            d.removeObject(forKey: LaptopPower.firedKey(h.id))
        }
        var saved = h
        if let old = hosts.first(where: { $0.id == h.id && $0.fp == h.fp && $0.os == h.os }) {
            if saved.tailnetNode == nil { saved.tailnetNode = old.tailnetNode }
            if saved.address.isEmpty, saved.tailnetNode != nil {
                saved.address = old.address
                saved.port = old.port
            }
        }
        // An ended pairing is never saved again; a new pairing always has a new token.
        guard !isEnded(h), writeHosts([saved] + hosts.filter { $0.id != h.id }, list) else { return nil }
        // A saved replacement makes a failed Forget's retry moot.
        ending.remove(endKey(h.id, list))
        return saved
    }

    // Discovery updates only the endpoint. Pairing owns the certificate, token and tailnet binding.
    func updateHostAddress(_ host: Computer, _ address: String, _ port: UInt16) -> Computer? {
        lock.lock(); defer { lock.unlock() }
        var hosts = readHosts("hosts")
        guard let index = hosts.firstIndex(where: { $0.id == host.id && $0.fp == host.fp && $0.token == host.token }) else { return nil }
        hosts[index].address = address
        hosts[index].port = port
        writeHosts(hosts)
        return hosts[index]
    }

    // Only a pinned, welcomed session may learn a node. Keep the latest LAN
    // endpoint and never recreate a forgotten pair or replace a different node.
    func welcomeTailnet(_ host: Computer, node: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        var saved = readHosts("hosts")
        guard host.tailnetNode == nil || host.tailnetNode == node,
              let index = saved.firstIndex(where: { $0.sameMacPair(host) }) else { return false }
        saved[index].tailnetNode = node
        saved[index].name = host.name
        saved[index].lastSeen = host.lastSeen
        return writeHosts(saved)
    }

    // Local welcome and later route updates both compare the original pairing under the Keychain lock.
    // Discovery may have updated the LAN address between these two writes.
    func welcomeLocalMac(_ host: Computer) -> Bool {
        lock.lock(); defer { lock.unlock() }
        var saved = readHosts("hosts")
        guard let index = saved.firstIndex(where: { $0.sameMacPair(host) }) else { return false }
        saved.remove(at: index)
        return writeHosts([host] + saved)
    }

    func refreshMacNode(_ host: Computer, node: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        var saved = readHosts("hosts")
        guard let index = saved.firstIndex(where: { $0.sameMacPair(host) }) else { return false }
        saved[index].tailnetNode = node
        return writeHosts(saved)
    }

    // Ends id's saved pairing. It is retired in memory first, so a welcome already in flight finds
    // it ended even when the Keychain read or write fails; that removal stays queued for a retry.
    // False: it could not be removed (the person is told).
    @discardableResult
    func forgetHost(_ id: String, _ list: String = "hosts") -> Bool {
        lock.lock(); defer { lock.unlock() }
        cachedHosts.removeAll()
        guard let hosts = keychainHosts(list) else {
            ending.insert(endKey(id, list))
            forgetDefaults(id, list)
            return false
        }
        ended.formUnion(hosts.filter { $0.id == id }.map { PairRecord(id: $0.id, fp: $0.fp, token: $0.token) })
        let ok = writeHosts(hosts.filter { $0.id != id }, list)
        if ok { ending.remove(endKey(id, list)) } else { ending.insert(endKey(id, list)) }
        forgetDefaults(id, list)
        return ok
    }

    // Removes id only while the saved record is exactly this pairing (id, certificate and token,
    // compared under this lock), and says whether it did. A refused token must not touch a
    // replacement that took the id meanwhile. Whatever the disk says, the record stays ended for
    // this process, so a queued welcome cannot commit it again.
    @discardableResult
    func forgetHost(_ record: PairRecord, _ list: String = "hosts") -> Bool {
        lock.lock(); defer { lock.unlock() }
        cachedHosts.removeAll()
        ended.insert(record)
        guard let hosts = keychainHosts(list),
              hosts.first(where: { $0.id == record.id }).flatMap({ PairRecord(id: $0.id, fp: $0.fp, token: $0.token) }) == record,
              writeHosts(hosts.filter { $0.id != record.id }, list) else { return false }
        ending.remove(endKey(record.id, list))
        forgetDefaults(record.id, list)
        return true
    }

    // Runs `write` under the Keychain lock only while the exact pairing is still saved and not
    // ended. The reverse credential (a phone's guest token) is issued from that record, so a
    // Forget or a re-pairing in between must not let it be written.
    @discardableResult
    func whileSaved(_ record: PairRecord, _ list: String = "hosts", _ write: () -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let hosts = readHostsOrNil(list),
              hosts.first(where: { $0.id == record.id }).flatMap({ PairRecord(id: $0.id, fp: $0.fp, token: $0.token) }) == record else { return false }
        write()
        return true
    }

    private func forgetDefaults(_ id: String, _ list: String) {
        d.removeObject(forKey: "sync.\(id)")
        if list == "hosts" {
            d.removeObject(forKey: TaskAlerts.preferenceKey(id))
            d.removeObject(forKey: LaptopPower.preferenceKey(id))
            d.removeObject(forKey: LaptopPower.firedKey(id))
            // Every Forget route goes through here (a person's Forget and a refused token alike):
            // the unlock key is kept by id alone, which a new pairing reuses.
            d.removeObject(forKey: Unlock.preferenceKey(id))
        }
    }

    // ---- settings ----

    func flag(_ key: String, _ def: Bool) -> Bool { d.object(forKey: key) == nil ? def : d.bool(forKey: key) }
    func setFlag(_ key: String, _ on: Bool) { d.set(on, forKey: key) }
    func string(_ key: String, _ def: String) -> String { d.string(forKey: key) ?? def }
    func setString(_ key: String, _ v: String) { d.set(v, forKey: key) }
    // Writes a per-pair setting only while that exact saved pair is still the stored one, in the
    // same lock a re-pairing replaces it under: a stale screen can never grant the old pair's
    // choice to its replacement.
    @discardableResult
    func setString(_ key: String, _ v: String, ifSavedPair h: Computer) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard h.os == "mac", let saved = readHosts("hosts").first(where: { $0.id == h.id }),
              saved.os == h.os, saved.fp == h.fp, saved.token == h.token else { return false }
        d.set(v, forKey: key)
        return true
    }
    // Clears a setting only if it still holds this exact value, indivisible with a pair replacement
    // under the same lock, so a stale screen never clears another Mac's saved choice.
    func clearString(_ key: String, ifValue: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard d.string(forKey: key) == ifValue else { return false }
        d.removeObject(forKey: key)
        return true
    }

    // Two-way switches remembered per pair (pair.sync), as JSON by host id.
    func pairSync(_ hostId: String) -> JSON? { d.dictionary(forKey: "sync.\(hostId)") }
    func setPairSync(_ hostId: String, _ v: JSON) { d.set(v, forKey: "sync.\(hostId)") }

    // The last computer used: reconnected to in the background.
    var lastHostId: String? {
        get { d.string(forKey: "lastHost") }
        set { d.set(newValue, forKey: "lastHost") }
    }
}

extension PairRecord {
    // The saved record a connection starts from. Nil: nothing saved yet (a first pairing), or an
    // incomplete record.
    init?(_ h: Computer?) {
        guard let h, !h.id.isEmpty, !h.fp.isEmpty, !h.token.isEmpty else { return nil }
        self.init(id: h.id, fp: h.fp, token: h.token)
    }
}
