// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Update check (Updates.kt on Android, shared/updates.js on the computers): asks GitHub for the
// latest release of TwinDesk and compares its tag with this app's version. Nothing is installed
// here (the app is sideloaded): Download opens the release's IPA, or the release page, in Safari.
//   store: updates.auto (on screen: a check at most every 6 hours; never a timer in the background,
//   so it costs no battery), updates.notified (the last version a notification announced).
import Foundation
import UIKit

final class Updates {
    unowned let core: Core
    init(_ core: Core) { self.core = core }

    private static let repo = "alexfoxtm/TwinDesk"
    private static let api = URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!
    static let releases = URL(string: "https://github.com/\(repo)/releases")!
    private static let releasePrefix = "https://github.com/\(repo)/releases"
    private static let every: TimeInterval = 6 * 60 * 60

    private(set) var checking = false
    private(set) var latest = ""
    private(set) var available = false
    private(set) var download: URL?
    private(set) var releaseUrl = Updates.releases
    private(set) var noReleases = false
    private(set) var error = ""
    private(set) var checkedAt: Date?

    var current: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    var currentBuild: Int { Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "") ?? 0 }
    var canDownload: Bool { Self.offersDownload(available: available, download: download) }
    var auto: Bool {
        get { core.store.flag("updates.auto", true) }
        set { core.store.setFlag("updates.auto", newValue); core.changed(); if newValue { onScreen() } }
    }

    // TwinDesk came on screen: a check when it's on and the last one is old enough.
    func onScreen() {
        guard auto, !checking else { return }
        if let at = checkedAt, Date().timeIntervalSince(at) < Self.every { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self = self, self.core.inFront, !self.checking else { return }
            if let at = self.checkedAt, Date().timeIntervalSince(at) < Self.every { return }
            self.check(manual: false)
        }
    }

    func checkNow() { check(manual: true) }

    private func check(manual: Bool) {
        guard !checking else { return }
        checking = true
        error = ""
        core.changed()
        var req = URLRequest(url: Self.api, timeoutInterval: 20)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("TwinDesk/\(current)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { [weak self] data, res, err in
            DispatchQueue.main.async { self?.done(manual, data, res as? HTTPURLResponse, err) }
        }.resume()
    }

    private func done(_ manual: Bool, _ data: Data?, _ res: HTTPURLResponse?, _ err: Error?) {
        defer { checking = false; core.changed() }
        guard err == nil, let res = res else {
            if manual { error = tr("Couldn’t reach GitHub") }
            return
        }
        if res.statusCode == 404 {
            latest = ""; available = false; download = nil; releaseUrl = Self.releases; noReleases = true; checkedAt = Date()
            return
        }
        guard res.statusCode == 200, let d = data, let r = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else {
            if manual { error = res.statusCode == 403 ? tr("GitHub is busy, try again later") : tr("GitHub answered {code}", ["code": "\(res.statusCode)"]) }
            return
        }
        var tag = (r["tag_name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (r["name"] as? String ?? "")
        if tag.hasPrefix("v") || tag.hasPrefix("V") { tag.removeFirst() }
        guard Self.parse(tag) != nil else {
            if manual { error = tr("The latest release has no version number") }
            return
        }
        latest = tag
        available = Self.compare(tag, current, installedBuild: currentBuild) > 0
        download = (r["assets"] as? [[String: Any]] ?? []).lazy
            .first { ($0["name"] as? String ?? "").lowercased().hasSuffix(".ipa") }
            .flatMap { Self.forkURL($0["browser_download_url"] as? String) }
        releaseUrl = Self.forkURL(r["html_url"] as? String) ?? Self.releases
        noReleases = false
        checkedAt = Date()
        // A source-only release keeps its page, but only an IPA is worth a download notification.
        if canDownload && core.store.string("updates.notified", "") != latest {
            core.store.setString("updates.notified", latest)
            Notifier.shared.note("update", tr("TwinDesk {latest} is available", ["latest": latest]),
                                 tr("You have {current}. Tap to download the new version.", ["current": current]))
        }
    }

    // Download: the release's IPA, else its page.
    var url: URL { canDownload ? (download ?? releaseUrl) : releaseUrl }
    func open() { UIApplication.shared.open(url) }

    // Only a link on the fork's own releases is offered.
    static func forkURL(_ raw: String?) -> URL? {
        guard let raw = raw, let url = URL(string: raw) else { return nil }
        let s = url.absoluteString
        guard s == releasePrefix || s.hasPrefix(releasePrefix + "/") else { return nil }
        return url
    }

    // A download is offered only for a newer release that actually has its IPA.
    static func offersDownload(available: Bool, download: URL?) -> Bool { available && download != nil }

    // The release a managed install may go to: this app's own tag, only when its check confirmed
    // that tag's IPA and the computer names no other tag. A tag alone, from either side, can't
    // attest to an asset, and it is compared with the installed build, not just the version.
    static func installTarget(own: String, ownDownload: URL?, mac: String, current: String, installedBuild: Int) -> String {
        guard !own.isEmpty, ownDownload != nil, mac.isEmpty || mac == own else { return "" }
        return compare(own, current, installedBuild: installedBuild) > 0 ? own : ""
    }

    private struct Version { let nums: [Int]; let pre: String; let build: Int? }

    // "v1.2.3" / "1.2" / "1.2.3-beta.1" / the fork's "1.2.3-168" build tag; nil when it isn't a version.
    private static func parse(_ v: String) -> Version? {
        let s = v.trimmingCharacters(in: .whitespaces)
        guard let m = s.range(of: #"^v?\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?"#, options: .regularExpression) else { return nil }
        var head = String(s[m])
        if head.hasPrefix("v") { head.removeFirst() }
        let parts = head.split(separator: "-", maxSplits: 1).map(String.init)
        let nums = parts[0].split(separator: ".").compactMap { Int($0) }
        var pre = parts.count > 1 ? parts[1] : ""
        var build: Int? = nil
        // A numeric suffix is the fork's build number, not a pre-release ("-beta.1" stays one).
        if !pre.isEmpty, pre.allSatisfy({ $0.isNumber }), let n = Int(pre) { build = n; pre = "" }
        return Version(nums: nums, pre: pre, build: build)
    }

    // > 0 when a is newer than b. A pre-release is older than the same version without one.
    static func compare(_ a: String, _ b: String) -> Int { compare(a, b, installedBuild: 0) }

    // The fork tags a build as "3.3.4-168"; when the versions match it is compared with the
    // installed build, so 168 is newer than an installed 167 and 167 is not.
    static func compare(_ a: String, _ b: String, installedBuild: Int) -> Int {
        guard let x = parse(a), let y = parse(b) else { return 0 }
        for i in 0..<max(x.nums.count, y.nums.count) {
            let d = (i < x.nums.count ? x.nums[i] : 0) - (i < y.nums.count ? y.nums[i] : 0)
            if d != 0 { return d }
        }
        if x.pre != y.pre {
            if x.pre.isEmpty { return 1 }
            if y.pre.isEmpty { return -1 }
            return x.pre < y.pre ? -1 : 1
        }
        if !x.pre.isEmpty { return 0 }
        guard x.build != nil || y.build != nil else { return 0 }
        let xb = x.build ?? 0
        let yb = y.build ?? installedBuild
        return xb == yb ? 0 : (xb > yb ? 1 : -1)
    }
}
