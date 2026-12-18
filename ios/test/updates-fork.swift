// TwinDesk — GPL-3.0, see LICENSE.
// The fork's update source: alexfoxtm/TwinDesk, its numeric build tags, a source-only release
// and a link's identity. Offline and synthetic; see docs/tests.md for the runner.
import Foundation

// The app's tr(): the English key is the text here.
func tr(_ text: String, _ vars: [String: Any] = [:]) -> String { text }

// UIKit is replaced: Updates only opens a URL.
final class UIApplication {
    static let shared = UIApplication()
    func open(_ url: URL) {}
}

final class Store {
    private var data: [String: Any] = [:]
    func flag(_ key: String, _ def: Bool) -> Bool { data[key] as? Bool ?? def }
    func setFlag(_ key: String, _ on: Bool) { data[key] = on }
    func string(_ key: String, _ def: String) -> String { data[key] as? String ?? def }
    func setString(_ key: String, _ v: String) { data[key] = v }
}

final class Core {
    let store = Store()
    var inFront = true
    func changed() {}
}

final class Notifier {
    static let shared = Notifier()
    func note(_ id: String, _ title: String, _ body: String, sound: Bool = false) {}
}

@main
struct UpdatesForkTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }

        // The updater's source and release page are the fork's.
        check(Updates.releases.absoluteString == "https://github.com/alexfoxtm/TwinDesk/releases", "fork releases page")

        // A numeric suffix is the fork build: newer than the installed 167, and not when it is 167 or older.
        check(Updates.compare("3.3.4-168", "3.3.4", installedBuild: 167) > 0, "build 168 is newer than installed 167")
        check(Updates.compare("3.3.4-167", "3.3.4", installedBuild: 167) == 0, "the installed build is not newer")

        // A named suffix stays a pre-release, as before.
        check(Updates.compare("3.3.4-beta.1", "3.3.4") < 0, "a named pre-release is older than its version")
        check(Updates.compare("3.3.5-beta.1", "3.3.4") > 0, "a pre-release of a newer version is newer")

        // A source-only release keeps its page but offers no download.
        check(!Updates.offersDownload(available: true, download: nil), "no IPA means no download")
        let ipa = URL(string: "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-168/TwinDesk.ipa")
        check(Updates.offersDownload(available: true, download: ipa), "an IPA is offered")
        let ipa167 = URL(string: "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-167/TwinDesk.ipa")

        // A managed install goes only to a newer tag whose IPA this app's own check confirmed.
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: ipa, mac: "3.3.4-168", current: "3.3.4", installedBuild: 167) == "3.3.4-168", "a confirmed newer IPA is installable")
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: ipa, mac: "", current: "3.3.4", installedBuild: 167) == "3.3.4-168", "the phone's own confirmed IPA is enough")
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: ipa, mac: "3.3.4-167", current: "3.3.4", installedBuild: 167) == "", "a disagreeing Mac tag is not installable")
        // Equal or older than the installed build, even with an IPA.
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: ipa, mac: "3.3.4-168", current: "3.3.4", installedBuild: 168) == "", "the installed build is not installable")
        check(Updates.installTarget(own: "3.3.4-167", ownDownload: ipa167, mac: "3.3.4-167", current: "3.3.4", installedBuild: 167) == "", "an older build is not installable")
        // A source-only release, even when the Mac names the same tag, is not installable.
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: nil, mac: "3.3.4-168", current: "3.3.4", installedBuild: 167) == "", "a source-only release is not installable")
        // A raw Mac tag alone can't attest to an asset or beat the confirmed one.
        check(Updates.installTarget(own: "", ownDownload: nil, mac: "3.3.4-168", current: "3.3.4", installedBuild: 167) == "", "a Mac tag alone is not installable")
        check(Updates.installTarget(own: "3.3.4-168", ownDownload: ipa, mac: "3.3.4-169", current: "3.3.4", installedBuild: 167) == "", "a newer unconfirmed Mac tag is not installable")
        // The computer's current release agrees only when it names none or the same one.
        check(Updates.agrees(mac: "v3.3.4-168", promised: "3.3.4-168"), "the same Mac release agrees")
        check(!Updates.agrees(mac: "3.3.4-169", promised: "3.3.4-168"), "a different Mac release does not authorize the promised one")

        // Only a fork release link is used.
        check(Updates.forkURL("https://github.com/InukaAsith/TwinDesk/releases/tag/v3.3.4") == nil, "an upstream link is refused")
        check(Updates.forkURL("https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-168") != nil, "a fork link is kept")
        // Only the exact TwinDesk.ipa on that release's download path is the managed asset.
        check(Updates.ipa("https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-168/TwinDesk.ipa", tag: "3.3.4-168") != nil, "the fork's own IPA is the managed asset")
        check(Updates.ipa("https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-168/Other.ipa", tag: "3.3.4-168") == nil, "another IPA is not")
        check(Updates.ipa("https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-167/TwinDesk.ipa", tag: "3.3.4-168") == nil, "another release's IPA is not")

        // ---- the update check reads the recent releases, prereleases included ----
        // GitHub's Latest is an older build because the fork publishes every build as a
        // prerelease. A stubbed answer lists Latest 172 and a newer prerelease 173 (and a draft
        // 9999): the check must ask for the list, take 173, and keep its own IPA.
        let checkCore = Core()
        let checker = Updates(checkCore)
        checker.installed = (version: "3.3.4", build: 172)
        var checkAsked: [String] = []
        func checkRelease(_ tag: String, prerelease: Bool = true, draft: Bool = false, assets: [String] = []) -> [String: Any] {
            ["tag_name": tag, "draft": draft, "prerelease": prerelease,
             "html_url": "https://github.com/alexfoxtm/TwinDesk/releases/tag/\(tag)",
             "assets": assets.map { ["name": $0, "browser_download_url": "https://github.com/alexfoxtm/TwinDesk/releases/download/\(tag)/\($0)"] }]
        }
        checker.get = { req, done in
            checkAsked.append(req.url?.absoluteString ?? "")
            let list = [checkRelease("v3.3.4-172", prerelease: false),
                        checkRelease("v3.3.4-173", assets: ["TwinDesk.ipa"]),
                        checkRelease("v3.3.4-9999", draft: true, assets: ["TwinDesk.ipa"]),
                        checkRelease("v3.3.4-171", assets: ["TwinDesk.ipa"])]
            done(try! JSONSerialization.data(withJSONObject: list), 200, nil)
            return nil
        }
        checker.checkNow()
        check(checkAsked.count == 1 && checkAsked[0].hasPrefix("https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=")
              && !checkAsked[0].contains("/releases/latest"), "the update check asks for the recent releases, not Latest")
        check(checker.latest == "3.3.4-173" && checker.available, "a newer prerelease is offered over an older Latest")
        check(checker.download?.absoluteString == "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-173/TwinDesk.ipa",
              "the offered prerelease keeps its own IPA")
        check(!checker.noReleases, "a release list is not no releases")

        // A release with no IPA is skipped: the newest one that has its IPA is offered, and an
        // empty release never hides an older one (#220).
        let skipCore = Core()
        let skipping = Updates(skipCore)
        skipping.installed = (version: "3.3.4", build: 172)
        skipping.get = { _, done in
            let list = [checkRelease("v3.3.4-175"), // no assets
                        checkRelease("v3.3.4-174", assets: ["TwinDesk.ipa"])]
            done(try! JSONSerialization.data(withJSONObject: list), 200, nil)
            return nil
        }
        skipping.checkNow()
        check(skipping.latest == "3.3.4-174", "a release with no IPA is skipped for the next one")
        check(skipping.download?.absoluteString == "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-174/TwinDesk.ipa",
              "the offered release has its own IPA")
        // Nothing with an IPA: no release is offered.
        let noneCore = Core()
        let none = Updates(noneCore)
        none.installed = (version: "3.3.4", build: 172)
        none.get = { _, done in
            done(try! JSONSerialization.data(withJSONObject: [checkRelease("v3.3.4-175")]), 200, nil)
            return nil
        }
        none.checkNow()
        check(none.latest.isEmpty && !none.available, "no release with an IPA is no offer")

        // ---- a managed update request: cold, invalidated, superseded, joined, wrong or older ----
        let core = Core()
        let updates = Updates(core)
        updates.installed = (version: "3.3.4", build: 167)
        var asked: [String] = []
        var pending: [(URLRequest, (Data?, Int?, Error?) -> Void)] = []
        updates.get = { req, done in
            asked.append(req.url?.absoluteString ?? "")
            pending.append((req, done))
            return nil
        }
        func release(_ tag: String, _ assets: [String], path: String? = nil) -> Data {
            let pathTag = path ?? tag
            let json: [String: Any] = [
                "tag_name": tag,
                "html_url": "https://github.com/alexfoxtm/TwinDesk/releases/tag/\(tag)",
                "assets": assets.map { ["name": $0, "browser_download_url": "https://github.com/alexfoxtm/TwinDesk/releases/download/\(pathTag)/\($0)"] },
            ]
            return try! JSONSerialization.data(withJSONObject: json)
        }
        func answer(_ index: Int, _ data: Data?, _ status: Int) { pending[index].1(data, status, nil) }

        // Cold: nothing checked yet, and the automatic check off, so the request itself looks up
        // the exact release, then acts.
        core.store.setFlag("updates.auto", false)
        check(!updates.auto, "the automatic check is off")
        var cold: [String] = []
        updates.wantUpdate(tag: "3.3.4-168") { cold.append($0) }
        check(cold.isEmpty, "a cold request waits for its lookup")
        check(asked.count == 1, "a cold request makes one lookup")
        answer(0, nil, 404) // the fork's tags carry v
        check(asked.count == 2 && asked[1].hasSuffix("/releases/tags/v3.3.4-168"), "the v tag is tried next")
        answer(1, release("v3.3.4-168", ["TwinDesk.ipa"]), 200)
        check(cold == ["v3.3.4-168"], "a confirmed cold request acts with the exact tag")
        check(updates.latest == "3.3.4-168" && updates.download != nil, "the confirmed release is adopted")
        check(updates.installTag == "v3.3.4-168", "the signed install names the exact tag")

        // A tag that cannot name a release: iOS 16's URL(string:) refuses the space, and the
        // force unwrap used to crash. It acts with "" and asks GitHub nothing.
        var bad: [String] = []
        let beforeBad = pending.count
        updates.wantUpdate(tag: "3.3.4 205") { bad.append($0) }
        check(bad == [""], "a tag that cannot name a release acts with nothing")
        check(pending.count == beforeBad, "a tag that cannot name a release asks GitHub nothing")

        // Invalidated: the answer after a cancel never acts.
        var dropped: [String] = []
        updates.wantUpdate(tag: "3.3.4-169") { dropped.append($0) }
        let cancelled = pending.count - 1
        updates.cancelWant()
        answer(cancelled, release("v3.3.4-169", ["TwinDesk.ipa"]), 200)
        check(dropped.isEmpty, "a cancelled request does not act")

        // Superseded: the older request never acts, the newer one does.
        var first: [String] = [], second: [String] = []
        updates.wantUpdate(tag: "3.3.4-169") { first.append($0) }
        let a = pending.count - 1
        updates.wantUpdate(tag: "3.3.4-170") { second.append($0) }
        let b = pending.count - 1
        answer(a, release("v3.3.4-169", ["TwinDesk.ipa"]), 200)
        check(first.isEmpty, "a superseded request does not act")
        answer(b, release("v3.3.4-170", ["TwinDesk.ipa"]), 200)
        check(second == ["v3.3.4-170"], "the newest request acts")

        // Joined: the same release is looked up once, and only the live request acts.
        var older: [String] = [], newer: [String] = []
        updates.wantUpdate(tag: "3.3.4-171") { older.append($0) }
        let joined = pending.count
        updates.wantUpdate(tag: "3.3.4-171") { newer.append($0) }
        check(pending.count == joined, "the same release is looked up once")
        answer(joined - 1, release("v3.3.4-171", ["TwinDesk.ipa"]), 200)
        check(older.isEmpty && newer == ["v3.3.4-171"], "only the live joined request acts")

        // A wrong asset, or a release that is not newer, confirms nothing.
        var wrong: [String] = []
        updates.wantUpdate(tag: "3.3.4-172") { wrong.append($0) }
        answer(pending.count - 1, release("v3.3.4-172", ["Other.ipa"]), 200)
        check(wrong == [""], "another IPA does not confirm")
        var old: [String] = []
        updates.wantUpdate(tag: "3.3.4-167") { old.append($0) }
        answer(pending.count - 1, release("v3.3.4-167", ["TwinDesk.ipa"]), 200)
        check(old == [""], "an older release does not confirm")

        // Refresh automatically going off retires a request the computer made by itself, even if it
        // comes back on; an explicit one still acts.
        var automatic: [String] = []
        updates.wantUpdate(tag: "3.3.4-173", automatic: true) { automatic.append($0) }
        let auto = pending.count - 1
        updates.cancelAutomaticWant()
        answer(auto, release("v3.3.4-173", ["TwinDesk.ipa"]), 200)
        check(automatic.isEmpty, "a withdrawn automatic request does not act")
        var explicit: [String] = []
        updates.wantUpdate(tag: "3.3.4-174") { explicit.append($0) }
        let now = pending.count - 1
        updates.cancelAutomaticWant()
        answer(now, release("v3.3.4-174", ["TwinDesk.ipa"]), 200)
        check(explicit == ["v3.3.4-174"], "an explicit request survives the automatic switch")

        // A negotiated request is bound to the computer's binding and policy: a policy change
        // retires an automatic one, even when the policy comes back, while an explicit one acts.
        let binding = Updates.Grant(target: "t1", auto: true, ask: false)
        updates.adopt(grant: binding)
        var negotiated: [String] = []
        updates.wantUpdate(tag: "3.3.4-175", automatic: true, grant: binding) { negotiated.append($0) }
        let withdrawn = pending.count - 1
        updates.adopt(grant: Updates.Grant(target: "t1", auto: false, ask: false))
        updates.adopt(grant: binding)
        answer(withdrawn, release("v3.3.4-175", ["TwinDesk.ipa"]), 200)
        check(negotiated.isEmpty, "a withdrawn negotiated automatic request does not act")

        var keptExplicit: [String] = []
        updates.wantUpdate(tag: "3.3.4-176", grant: binding) { keptExplicit.append($0) }
        let kept = pending.count - 1
        updates.adopt(grant: Updates.Grant(target: "t1", auto: false, ask: true))
        answer(kept, release("v3.3.4-176", ["TwinDesk.ipa"]), 200)
        check(keptExplicit == ["v3.3.4-176"], "an explicit negotiated request survives a policy change")

        // A physical rebind retires a negotiated request of either kind.
        var rebind: [String] = []
        updates.adopt(grant: binding)
        updates.wantUpdate(tag: "3.3.4-177", grant: binding) { rebind.append($0) }
        updates.adopt(grant: Updates.Grant(target: "t2", auto: true, ask: false))
        answer(pending.count - 1, release("v3.3.4-177", ["TwinDesk.ipa"]), 200)
        check(rebind.isEmpty, "a rebinding retires a negotiated request")

        // Without current automatic permission a negotiated automatic request never acts.
        var noPermission: [String] = []
        updates.wantUpdate(tag: "3.3.4-178", automatic: true,
                           grant: Updates.Grant(target: "t2", auto: false, ask: false)) { noPermission.append($0) }
        answer(pending.count - 1, release("v3.3.4-178", ["TwinDesk.ipa"]), 200)
        check(noPermission.isEmpty, "no automatic permission means no negotiated automatic start")

        // An older computer's request has no binding and is unchanged by one.
        var legacy: [String] = []
        updates.wantUpdate(tag: "3.3.4-179", automatic: true) { legacy.append($0) }
        let legacyLookup = pending.count - 1
        updates.adopt(grant: Updates.Grant(target: "t3", auto: false, ask: true))
        answer(legacyLookup, release("v3.3.4-179", ["TwinDesk.ipa"]), 200)
        check(legacy == ["v3.3.4-179"], "a legacy request is unchanged by a binding")

        // The exact tag is kept for a signed install: a bare release stays bare, a v release
        // keeps its v (also from the cached answer), and a download path that spells another
        // tag than its release is refused.
        var bare: [String] = []
        updates.wantUpdate(tag: "3.3.4-180") { bare.append($0) }
        answer(pending.count - 1, release("3.3.4-180", ["TwinDesk.ipa"]), 200)
        check(bare == ["3.3.4-180"], "a bare release tag is kept as it is")
        var vee: [String] = []
        updates.wantUpdate(tag: "3.3.4-181") { vee.append($0) }
        answer(pending.count - 1, nil, 404) // GitHub doesn't know the bare form
        answer(pending.count - 1, release("v3.3.4-181", ["TwinDesk.ipa"]), 200)
        check(vee == ["v3.3.4-181"], "a v release tag is kept for updateTag")
        check(updates.latest == "3.3.4-181", "the displayed version stays normalized")
        var cachedTag: [String] = []
        let beforeCached = pending.count
        updates.wantUpdate(tag: "3.3.4-181") { cachedTag.append($0) }
        check(pending.count == beforeCached, "the confirmed release needs no new lookup")
        check(cachedTag == ["v3.3.4-181"], "the cached answer keeps the exact tag")
        var wrongPath: [String] = []
        updates.wantUpdate(tag: "3.3.4-182") { wrongPath.append($0) }
        answer(pending.count - 1, nil, 404)
        answer(pending.count - 1, release("v3.3.4-182", ["TwinDesk.ipa"], path: "3.3.4-182"), 200)
        check(wrongPath == [""], "a download path that spells another tag is refused")

        if failures > 0 { exit(1) }
        print("updates-fork: fork source, build tag, source-only release, install target, asset identity and managed request passed")
    }
}
