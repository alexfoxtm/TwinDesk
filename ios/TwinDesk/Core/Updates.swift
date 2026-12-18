// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Update check (Updates.kt on Android, shared/updates.js on the computers): asks GitHub for the
// fork's recent releases (prereleases included, since every fork build is one) and compares the
// newest tag with this app's version. Nothing is installed
// here (the app is sideloaded): Download opens the release's IPA, or the release page, in Safari.
//   store: updates.auto (on screen: a check at most every 6 hours; never a timer in the background,
//   so it costs no battery), updates.notified (the last version a notification announced).
import Foundation
import UIKit

final class Updates {
    unowned let core: Core
    init(_ core: Core) { self.core = core }

    private static let repo = "alexfoxtm/TwinDesk"
    // GitHub's Latest leaves out every prerelease, and the fork publishes each build as one: the
    // recent releases are read instead (newest first), as the Mac does, and the newest is taken.
    private static let api = URL(string: "https://api.github.com/repos/\(repo)/releases?per_page=30")!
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

    // This app's version and build, read once from its bundle. The offline fixture sets them.
    var installed = (version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
                     build: Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "") ?? 0)
    var current: String { installed.version }
    var currentBuild: Int { installed.build }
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
        _ = request(req) { [weak self] data, status, err in self?.done(manual, data, status, err) }
    }

    private func done(_ manual: Bool, _ data: Data?, _ status: Int?, _ err: Error?) {
        defer { checking = false; core.changed() }
        guard err == nil, let status = status else {
            if manual { error = tr("Couldn’t reach GitHub") }
            return
        }
        if status == 404 {
            latest = ""; available = false; download = nil; releaseUrl = Self.releases; noReleases = true; checkedAt = Date()
            return
        }
        guard status == 200, let d = data, let list = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] else {
            if manual { error = status == 403 ? tr("GitHub is busy, try again later") : tr("GitHub answered {code}", ["code": "\(status)"]) }
            return
        }
        if list.isEmpty {
            latest = ""; available = false; download = nil; releaseUrl = Self.releases; noReleases = true; checkedAt = Date()
            return
        }
        guard let release = Self.newest(list, installedBuild: currentBuild) else {
            if manual { error = tr("The latest release has no version number") }
            return
        }
        adopt(release)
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

    // The managed IPA: the asset named TwinDesk.ipa, on this release's own download path. Another
    // .ipa on the release, or TwinDesk.ipa from another release, is not it.
    static func ipa(_ raw: String?, tag: String) -> URL? {
        guard let url = forkURL(raw), ipaTag(raw, tag: tag) != nil else { return nil }
        return url
    }

    // The exact tag a fork download path spells, when that path is TwinDesk.ipa on the same
    // release as tag (at most one v aside): the real GitHub spelling, lowercase v or bare. A path
    // that spells another tag names a release that may not exist, so it is refused.
    static func ipaTag(_ raw: String?, tag: String) -> String? {
        guard let url = forkURL(raw) else { return nil }
        let want = clean(tag)
        let parts = url.path.split(separator: "/").map(String.init)
        guard !want.isEmpty, let i = parts.lastIndex(of: "download"), i + 3 == parts.count,
              parts[i + 2] == "TwinDesk.ipa" else { return nil }
        let exact = parts[i + 1]
        guard exact == want || exact == "v" + want else { return nil }
        return exact
    }

    // The exact tag of the confirmed download, for a signed install's updateTag: the spelling
    // GitHub really has, "" when there is no such download.
    static func exactTag(own: String, ownDownload: URL?) -> String {
        guard let url = ownDownload else { return "" }
        return ipaTag(url.absoluteString, tag: own) ?? ""
    }

    // The exact tag of this app's confirmed release, for a signed install, "" none.
    var installTag: String { Self.exactTag(own: latest, ownDownload: download) }

    // The display version of a tag, without its v, for UI and comparisons.
    static func version(_ tag: String) -> String { clean(tag) }

    // A download is offered only for a newer release that actually has its IPA.
    static func offersDownload(available: Bool, download: URL?) -> Bool { available && download != nil }

    // The release a managed install may go to: this app's own tag, only when its check confirmed
    // that tag's exact IPA and the computer names no other tag. A tag alone, from either side, can't
    // attest to an asset, and it is compared with the installed build, not just the version.
    static func installTarget(own: String, ownDownload: URL?, mac: String, current: String, installedBuild: Int) -> String {
        guard !own.isEmpty, agrees(mac: mac, promised: own) else { return "" }
        guard !exactTag(own: own, ownDownload: ownDownload).isEmpty else { return "" }
        return compare(own, current, installedBuild: installedBuild) > 0 ? own : ""
    }

    // Whether the computer's current release can authorize the one a request promised: an empty
    // tag says nothing, and any other must be that same release (v aside). A differing tag, newer,
    // equal or older, does not: the computer may have moved while the request was in flight.
    static func agrees(mac: String, promised: String) -> Bool {
        let m = clean(mac)
        return m.isEmpty || m == clean(promised)
    }

    // ---- a managed update request ----

    // The binding and effective automatic policy a negotiated computer named (sign.info). A
    // managed update is bound to them: it acts only on the binding it was made on, and an
    // automatic one only while the policy it was made under still holds. Changing back does not
    // revive it.
    struct Grant: Equatable {
        var target = "" // opaque, one per binding lifetime (no physical identifier)
        var auto = false // effective automatic permission there
        var ask = true // effective Ask first there
    }
    private(set) var grant = Grant()

    // sign.info: the computer's current binding and policy. A different binding retires every
    // negotiated request; a different policy retires the automatic ones, while an explicit
    // request still acts. A request is never revived by an off/on or Ask-first change.
    func adopt(grant g: Grant) {
        let old = grant
        grant = g
        guard old != g, let w = want, w.grant != nil else { return }
        if old.target != g.target || w.automatic { cancelWant() }
    }

    // A release a computer named, or a notification promised. Only the live request may act: a
    // newer request, a disconnect or the switch going off retires it (cancelWant).
    final class Want {
        let tag: String
        let automatic: Bool // made by the computer by itself, not a tap or an explicit now
        let grant: Grant? // a negotiated request: the binding and policy it was made under
        fileprivate(set) var live = true
        fileprivate init(tag: String, automatic: Bool, grant: Grant?) {
            self.tag = tag; self.automatic = automatic; self.grant = grant
        }
    }

    private var want: Want?
    private var lookupTag = ""
    private var lookupWaiters: [(String) -> Void] = []
    private var lookupCancel: (() -> Void)?
    private var lookupID = 0

    // The one HTTP request a lookup makes, and how to cancel it. The offline fixture answers it;
    // the app leaves it nil and uses URLSession.
    var get: ((URLRequest, @escaping (Data?, Int?, Error?) -> Void) -> (() -> Void)?)?

    // A computer asked for this release (or a notification promised it): confirm that exact release
    // before installing it or alerting about it, then hand back its tag, or "" when it can't be
    // confirmed. A lookup already under way for the same tag is joined; a newer request retires the
    // older one, whose answer is never handed back. An automatic one may be withdrawn below, and a
    // negotiated one only acts while its binding and policy still hold.
    func wantUpdate(tag: String, automatic: Bool = false, grant: Grant? = nil, act: @escaping (String) -> Void) {
        want?.live = false
        let w = Want(tag: Self.clean(tag), automatic: automatic, grant: grant)
        want = w
        guard !w.tag.isEmpty else { act(""); return }
        // A tag that cannot be one URL path segment (iOS 16: URL(string:) refuses a space)
        // names no release, so it acts with nothing instead of crashing in the lookup.
        guard Self.pathTag(w.tag) else { act(""); return }
        if Self.installTarget(own: latest, ownDownload: download, mac: w.tag, current: current, installedBuild: currentBuild) == w.tag {
            deliver(w, installTag, act)
            return
        }
        lookup(w.tag) { [weak self] answer in
            guard let self else { return }
            self.deliver(w, answer, act)
        }
    }

    // Hand an answer back only while the request may still act. A negotiated automatic one
    // rechecks the computer's binding and policy after the wait, so a stale answer never starts.
    private func deliver(_ w: Want, _ answer: String, _ act: (String) -> Void) {
        guard w.live else { return }
        if let g = w.grant, w.automatic, g != grant || !grant.auto { return }
        act(answer)
    }

    // The request is over (acted on), or may no longer act (a disconnect, the switch going off, a
    // run starting). A lookup it waited on is dropped.
    func endWant() {
        want?.live = false
        want = nil
    }

    func cancelWant() {
        endWant()
        cancelLookup()
    }

    // Refresh automatically went off: a request the computer made by itself may no longer act,
    // even if the switch comes back on. A tapped notification or an explicit now request stays.
    func cancelAutomaticWant() {
        guard want?.automatic == true else { return }
        cancelWant()
    }

    private func lookup(_ tag: String, done: @escaping (String) -> Void) {
        if lookupCancel != nil, lookupTag == tag { lookupWaiters.append(done); return }
        cancelLookup()
        lookupTag = tag
        lookupWaiters = [done]
        lookupID += 1
        attempt(tag, form: tag, id: lookupID)
    }

    private func cancelLookup() {
        lookupCancel?()
        lookupCancel = nil
        lookupTag = ""
        lookupWaiters = []
        lookupID += 1
    }

    // The fork's tags carry v; a computer sends the version without it. Try the named form, then
    // the other one when GitHub doesn't know it.
    private static func other(_ tag: String) -> String {
        tag.hasPrefix("v") || tag.hasPrefix("V") ? String(tag.dropFirst()) : "v" + tag
    }

    private func attempt(_ tag: String, form: String, id: Int) {
        guard id == lookupID else { return }
        var req = URLRequest(url: URL(string: "https://api.github.com/repos/\(Self.repo)/releases/tags/\(form)")!, timeoutInterval: 20)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("TwinDesk/\(current)", forHTTPHeaderField: "User-Agent")
        lookupCancel = request(req) { [weak self] data, status, err in
            guard let self, id == self.lookupID else { return }
            if err == nil, status == 404, form == tag {
                self.attempt(tag, form: Self.other(tag), id: id)
                return
            }
            self.lookupCancel = nil
            var answer = ""
            if err != nil || status == nil {
                self.error = tr("Couldn’t reach GitHub")
            } else if let code = status, code != 200 {
                self.error = code == 403 ? tr("GitHub is busy, try again later") : tr("GitHub answered {code}", ["code": "\(code)"])
            } else {
                self.error = ""
                if let d = data, let r = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let release = Self.read(r),
                   release.tag == tag, release.download != nil, Self.compare(tag, self.current, installedBuild: self.currentBuild) > 0 {
                    self.adopt(release)
                    answer = release.exact
                }
            }
            let waiters = self.lookupWaiters
            self.lookupTag = ""
            self.lookupWaiters = []
            self.core.changed()
            for w in waiters { w(answer) }
        }
    }

    private func request(_ req: URLRequest, _ done: @escaping (Data?, Int?, Error?) -> Void) -> () -> Void {
        if let get = get { return get(req, done) ?? {} }
        let task = URLSession.shared.dataTask(with: req) { d, r, e in
            DispatchQueue.main.async { done(d, (r as? HTTPURLResponse)?.statusCode, e) }
        }
        task.resume()
        return { task.cancel() }
    }

    private struct Release { let tag: String; let exact: String; let download: URL?; let page: URL }

    // What one release says: its tag without v, the exact tag it really has, its exact IPA, and its page.
    private static func read(_ r: [String: Any]) -> Release? {
        let raw = ((r["tag_name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (r["name"] as? String ?? ""))
            .trimmingCharacters(in: .whitespaces)
        let tag = clean(raw)
        guard !tag.isEmpty, parse(tag) != nil else { return nil }
        // Keep only the two spellings a fork release uses: the version, or a lowercase v and it.
        let exact = raw == tag || raw == "v" + tag ? raw : tag
        let download = (r["assets"] as? [[String: Any]] ?? []).lazy.compactMap { a -> URL? in
            guard (a["name"] as? String) == "TwinDesk.ipa" else { return nil }
            let path = a["browser_download_url"] as? String
            guard ipaTag(path, tag: exact) == exact else { return nil }
            return forkURL(path)
        }.first
        return Release(tag: tag, exact: exact, download: download, page: forkURL(r["html_url"] as? String) ?? releases)
    }

    // The newest release of a list, prereleases included (they are the fork's normal releases).
    // A draft is never offered, a release whose tag is not a version is skipped, and so is one
    // with no IPA: an empty release never hides an older one or offers a dead download (#220).
    // The list is newest first, but the tag itself decides: the greatest by this app's own comparison.
    private static func newest(_ list: [[String: Any]], installedBuild: Int) -> Release? {
        var best: Release?
        for r in list where (r["draft"] as? Bool) != true {
            guard let release = read(r), release.download != nil else { continue }
            if let b = best, compare(release.tag, b.tag, installedBuild: installedBuild) <= 0 { continue }
            best = release
        }
        return best
    }

    private func adopt(_ r: Release) {
        latest = r.tag
        available = Self.compare(r.tag, current, installedBuild: currentBuild) > 0
        download = r.download
        releaseUrl = r.page
        noReleases = false
        checkedAt = Date()
        error = ""
    }

    private static func clean(_ tag: String) -> String {
        var t = tag.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("v") || t.hasPrefix("V") { t.removeFirst() }
        return t
    }

    // A release tag is one URL path segment: a tag that would need escaping, or that carries a
    // slash, cannot name a GitHub release.
    private static func pathTag(_ tag: String) -> Bool {
        !tag.isEmpty && !tag.contains("/")
            && tag.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) == tag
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
