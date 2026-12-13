// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// App refresh (opt in): TwinDesk on this iPhone signed again with the person's own Apple ID by the
// computer it is connected to (shared/iossign.js and ios-signer/ there), in place of AltStore.
// This keeps the signing state (Signer.swift: SignerVault) and answers the computer's helper
// through a seal made for each run (SignerSeal), so any paired computer can do a refresh and none
// has to keep a thing.
//   sign.state  → computer   what this holds: {signedIn, email, until, auto, updateV}
//   sign.info   ← computer   what it can do and what's sideloaded here, each with its last day
//   sign.start  → computer   a run: it answers sign.key {pub}; this sends sign.box {pub, box}
//   sign.ev     ← computer   the helper's events; its questions are answered with sign.box {box}
//   sign.want   ← computer   an app here runs out soon (or Refresh was clicked there): {now, app,
//                            name, expires, ask}. Now, or in front and unlocked: the refresh runs.
//                            Otherwise a notification says how long is left; tapping it opens
//                            TwinDesk, which connects and runs the refresh by itself.
//   sign.keep   ↔            the state: from a run typed on the computer, for this to keep; to a
//                            computer with Keep a copy on (said in sign.info), its copy
//   sign.want {update: version}  a newer release: signed and installed over this one (Update
//                            TwinDesk, by itself or tapped); sign.start {update: true} runs it.
//                            A computer that names exact updates adds updateV, updateTarget and
//                            updateRequest; the start echoes the tag, target and request (a tap or
//                            a local Update echoes no request), and a changed policy or binding
//                            retires the request before it can act.
//   sign.start {all: true}   Refresh all: every app here in one run on the computer (one sign-in,
//                            all the new profiles at once, as AltStore does); sign.ev {ev: "item"}
//                            says how each app goes. sign.want {all: true}: the computer asks for it.
//   sign.set    → computer   App refresh switched here {on}: the computer's TwinDesk iPhone follows.
//                            The other way, sign.info {on, switched}: on there turns it on here;
//                            switched off there just now turns it off here.
import Foundation
import UIKit

final class Signer: Feature {
    struct App: Identifiable {
        let id: String, name: String, version: String, teamName: String, expires: Double, twindesk: Bool, cached: Bool
    }
    struct Cert: Identifiable {
        let id: String, name: String, expires: Double, ours: Bool
    }
    enum Need { case code(String), certs([Cert]) }
    // One app of a Refresh all: wait, profile, sign, done, skip or failed.
    struct Item: Identifiable {
        let id: String
        var name: String, status: String, expires: Double, kind: String, message: String, until: Double
    }

    // What the computer said (sign.info).
    private(set) var available = false
    private(set) var seen = false // the computer sees this device for installing right now (cable or Wi-Fi sync)
    private(set) var anyIpa = false
    private(set) var anisette = ""
    private(set) var computerKeeps = false
    private(set) var apps: [App] = []
    private(set) var latest = "" // the latest release, as the computer looked it up
    private(set) var computerUpdates = false // the computer updates TwinDesk by itself
    // A run: step nil when none.
    private(set) var step: String?
    private(set) var done: [String] = [] // the run's steps so far, in order
    private(set) var percent = 0
    private(set) var need: Need?
    private(set) var error: String?
    private(set) var needsSignIn = false
    private(set) var doneUntil: Date?
    private(set) var items: [Item] = [] // Refresh all: each app, kept after the run to show how it went
    private(set) var allDone: (done: Int, skipped: Int, failed: Int)?

    private var seal: SignerSeal?
    private var typed: (email: String, password: String)?
    private var ipa: (name: String, size: Int64, path: String?)?
    private var gaveCopy = false
    private var app: String? // a run for this app, from the IPA the computer keeps
    private var fresh = false // Start over: TwinDesk's certificate revoked at Apple, a new one made
    private var tapped: (id: String, update: String)? // the notification was tapped: this refresh ("" TwinDesk, "#update" an update) runs once it can
    private var updating = false // this run installs the latest release (Update TwinDesk)
    private var all = false // this run is a Refresh all
    // What a negotiated computer said about managed updates (sign.info): whether it speaks
    // updateV, its binding for this connection, and its effective automatic policy there.
    private(set) var updateV = false
    private(set) var updateTarget = ""
    private(set) var updateAuto = false
    private(set) var updateAsk = true
    // The confirmed release this run installs, and the binding and request it answers. A local
    // Update or a tapped notification is an initiative: no request is echoed.
    private var updateReply: (tag: String, target: String, request: String)?

    // Installed by a computer's TwinDesk (its signer marks the Info.plist; AltStore and SideStore
    // don't), or refreshed by one since. Overview's refresh card and Update TwinDesk show only then.
    static let marked: Bool = (Bundle.main.object(forInfoDictionaryKey: "TDInstalledBy") as? String) == "TwinDesk"
    var mine: Bool { Self.marked || core.store.flag("sign.mine", false) }

    // A newer release than this TwinDesk whose IPA this app's own check confirmed, "" none. The
    // computer's tag alone can't attest to an asset, so it only has to agree.
    var newer: String {
        Updates.installTarget(own: core.updates.latest, ownDownload: core.updates.download,
                              mac: latest, current: core.updates.current, installedBuild: core.updates.currentBuild)
    }
    // Update TwinDesk can run now: installed by a computer, App refresh on and ready there, signed in.
    var canUpdate: Bool { mine && on && core.connected && available && facts.signedIn && !newer.isEmpty }

    // When TwinDesk here runs out: its own provisioning profile's ExpirationDate (0 unknown).
    static let expires: Double = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let raw = try? Data(contentsOf: url),
              let start = raw.range(of: Data("<?xml".utf8)), let end = raw.range(of: Data("</plist>".utf8), in: start.lowerBound..<raw.endIndex),
              let d = try? PropertyListSerialization.propertyList(from: raw[start.lowerBound..<end.upperBound], format: nil) as? [String: Any],
              let date = d["ExpirationDate"] as? Date else { return 0 }
        return date.timeIntervalSince1970
    }()

    // The card on Overview in TwinDesk's last 7 days (on unless switched off in App refresh).
    var homeCard: Bool {
        get { core.store.flag("sign.home", true) }
        set { core.store.setFlag("sign.home", newValue); core.changed() }
    }

    // Refresh by itself when the computer says it's time (on).
    var auto: Bool {
        get { core.store.flag("sign.auto", true) }
        set {
            core.store.setFlag("sign.auto", newValue)
            if !newValue { core.updates.cancelAutomaticWant() } // by itself no longer: a tapped or explicit now request stays
            tell()
            core.changed()
        }
    }

    // Off until turned on, here (behind its warning) or on the computer (behind the same warning
    // there): the two follow each other. Off: nothing is asked of the computer.
    var on: Bool {
        get { core.store.flag("sign.on", false) }
        set { switchOn(newValue, here: true) }
    }

    // Switched here: the computer is told (now, or when it next connects). Switched there: followed,
    // and the session here stays (turning it off here is what signs out).
    private var told = Date.distantPast
    private func switchOn(_ v: Bool, here: Bool) {
        guard v != on else { return }
        core.store.setFlag("sign.on", v)
        if !v { core.updates.cancelWant() } // a managed update may no longer act
        if here {
            if !v { SignerVault.signOut(everything: false) }
            core.store.setFlag("sign.sync", true) // to tell the computer
            sendSwitch()
        }
        tell()
        core.changed()
    }

    private func sendSwitch() {
        guard core.store.flag("sign.sync", false), core.send(msg("sign.set", ["on": on])) else { return }
        core.store.setFlag("sign.sync", false)
        told = Date()
    }

    var running: Bool { step != nil }
    // What the run is for: nil none, "#all" Refresh all, "" TwinDesk, else an app's bundle id.
    var runningFor: String? { !running ? nil : all ? "#all" : app ?? "" }
    // A refresh can start from the page now (each app's button and Refresh all).
    var canStart: Bool { on && !running && core.connected && available }
    var facts: (email: String, until: Double, signedIn: Bool) { SignerVault.facts }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        available = false; apps = []; gaveCopy = false
        updateV = false; updateTarget = ""; updateAuto = false; updateAsk = true // sign.info says again
        sendSwitch() // switched here while it wasn't connected
        tell()
    }

    override func onClosed() {
        available = false
        core.updates.cancelWant() // the request's owner is gone
        if running { finish(error: tr("The computer disconnected")) }
        core.changed()
    }

    private func tell() {
        let f = facts
        core.send(msg("sign.state", ["signedIn": on && f.signedIn, "email": on ? f.email : "", "until": f.until, "auto": on && auto, "expires": Self.expires, "updateV": 1]))
    }

    private func finish(error e: String? = nil, until: Date? = nil) {
        step = nil; need = nil; seal = nil; typed = nil; ipa = nil; app = nil; fresh = false; updating = false; all = false; percent = 0; done = []; updateReply = nil
        error = e
        doneUntil = until
        core.changed()
    }

    // ---- what the page does ----

    // Refresh TwinDesk with the session kept here.
    func refresh() {
        guard !running, core.connected, available else { return }
        guard facts.signedIn else { needsSignIn = true; core.changed(); return }
        begin()
    }

    // One app again, from the IPA the computer keeps for it.
    func refresh(app id: String) {
        guard !running, core.connected, available, facts.signedIn else { return }
        app = id
        begin()
    }

    // Refresh all: every sideloaded app here, in one run on the computer.
    func refreshAll() {
        guard !running, core.connected, available else { return }
        guard facts.signedIn else { needsSignIn = true; core.changed(); return }
        all = true
        let names = Dictionary(apps.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        items = apps.filter { $0.twindesk || anyIpa }.map { Item(id: $0.id, name: names[$0.id] ?? $0.id, status: "wait", expires: 0, kind: "", message: "", until: 0) }
        begin()
    }

    // Update TwinDesk: the computer downloads the latest release, signs it with the session kept here
    // and installs it over this one (the app closes as it's replaced; its data stays).
    func update() {
        guard !running, core.connected, available else { return }
        guard facts.signedIn else { needsSignIn = true; core.changed(); return }
        guard !newer.isEmpty, !core.updates.installTag.isEmpty else { return } // only a release whose IPA and exact tag are confirmed, and newer than this build
        guard !updateV || !updateTarget.isEmpty else { return } // never a new update after losing the binding
        updateReply = (core.updates.installTag, updateTarget, "") // a local initiative: no request to echo
        updating = true
        begin()
    }

    // Start over: TwinDesk's certificate is revoked at Apple and a new one made, then TwinDesk signed
    // and installed with it (the page asks first).
    func startOver() {
        guard !running, core.connected, available, facts.signedIn else { return }
        fresh = true
        begin()
    }

    // Sign in (the password is used for this one run) and refresh.
    func signIn(email: String, password: String) {
        guard !running, core.connected, available, !email.isEmpty, !password.isEmpty else { return }
        typed = (email, password)
        begin()
    }

    // Install an IPA picked here: it goes to the computer as any file does, then is signed there.
    func install(_ url: URL) {
        guard !running, core.connected, available, anyIpa, facts.signedIn else { return }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 }.map(Int64.init) ?? 0
        guard core.files.send([url]) else { return }
        ipa = (url.lastPathComponent, size, nil)
        error = nil; doneUntil = nil
        step = "upload"
        core.changed()
        DispatchQueue.main.asyncAfter(deadline: .now() + 600) { [weak self] in
            if let s = self, s.step == "upload" { s.finish(error: tr("The file didn’t reach the computer")) }
        }
    }

    private func begin() {
        error = nil; doneUntil = nil; needsSignIn = false; need = nil; percent = 0; done = []; allDone = nil
        core.updates.cancelWant() // a run started: a managed update request no longer acts
        if !all { items = [] }
        step = "start"
        var m: JSON = [:]
        if let i = ipa, let p = i.path { m["ipa"] = ["path": p, "size": i.size] }
        if let a = app { m["app"] = a }
        if fresh { m["fresh"] = true }
        if updating {
            m["update"] = true
            // A negotiated run names the exact release, the binding and (as a reply) the request.
            if let r = updateReply, !r.target.isEmpty {
                m["updateV"] = 1
                m["updateTarget"] = r.target
                m["updateTag"] = r.tag
                if !r.request.isEmpty { m["updateRequest"] = r.request }
            }
        }
        if all { m["all"] = true }
        core.send(msg("sign.start", m))
        core.changed()
    }

    func answer(code: String) { answer(["code": code]) }
    // One the person picked (another tool's after the page's warning: the apps it signed stop).
    func revoke(_ serial: String) {
        guard case .certs(let certs)? = need, certs.contains(where: { $0.id == serial }) else { return }
        answer(["revoke": [serial]])
    }
    func cancelQuestion() { answer(["abort": true]) }

    private func answer(_ a: [String: Any]) {
        guard let box = seal?.answer(a) else { return }
        need = nil
        core.send(msg("sign.box", box))
        core.changed()
    }

    func stop() {
        guard running else { return }
        core.send(msg("sign.stop"))
        finish()
    }

    func signOut(everything: Bool) {
        SignerVault.signOut(everything: everything)
        needsSignIn = false
        tell()
        core.changed()
    }

    // The notification was tapped: TwinDesk is in front now. The refresh runs as soon as the computer
    // is connected and has said it can sign (sign.info), with nothing else to tap. An update
    // notification carries the release it promised, so a tap after a restart still knows it.
    func tappedNotification(app id: String?, update: String? = nil) {
        guard on else { return }
        tapped = (id ?? "", update ?? "")
        AppUI.shared.open(.signing)
        core.wake()
        runTapped()
    }

    private func runTapped() {
        guard let t = tapped, on, !running, core.connected, available else { return }
        tapped = nil
        guard facts.signedIn else { needsSignIn = true; core.changed(); return }
        if t.id == "#update" {
            let tag = t.update.isEmpty ? core.updates.latest : t.update // an older notification names none: this app's last check
            if tag.isEmpty { core.updates.checkNow() }
            else if updateV && updateTarget.isEmpty { return } // the binding is gone: no new update on this link
            else { wantUpdate(tag, now: true, ask: false, grant: updateV ? Updates.Grant(target: updateTarget, auto: updateAuto, ask: updateAsk) : nil) }
        } else if t.id == "#all" { refreshAll() } else if t.id.isEmpty { refresh() } else { refresh(app: t.id) }
    }

    // A managed update the computer named (or a notification promised): confirm that exact release
    // before installing it or alerting about it. When the answer comes, the same request, owner,
    // connection, switches and the computer's current release are checked again; a disconnect, the
    // switch going off, a different release or a newer request retires it in Updates.
    private func wantUpdate(_ version: String, now: Bool, ask: Bool, grant: Updates.Grant? = nil, request: String = "") {
        let owner = core.host?.id
        core.updates.wantUpdate(tag: version, automatic: !now, grant: grant) { [weak self] tag in
            guard let self else { return }
            defer { self.core.updates.endWant() }
            guard !tag.isEmpty else {
                if !self.core.updates.error.isEmpty { self.error = self.core.updates.error; self.core.changed() }
                return
            }
            guard self.on, !self.running, self.core.connected, self.core.host?.id == owner, self.available, self.facts.signedIn else { return }
            guard now || self.auto else { return } // the automatic switch may have gone off while this waited
            // A request or initiative bound to a binding acts only on that same one.
            if let g = grant, !g.target.isEmpty, g.target != self.updateTarget { return }
            guard Updates.agrees(mac: self.latest, promised: tag) else { return } // the computer may name another release now
            let own = self.core.updates.latest
            let exact = self.core.updates.installTag // the spelling the confirmed download path has
            guard !own.isEmpty, !exact.isEmpty,
                  Updates.installTarget(own: own, ownDownload: self.core.updates.download,
                                        mac: tag, current: self.core.updates.current, installedBuild: self.core.updates.currentBuild) == own,
                  Updates.agrees(mac: tag, promised: exact) else { return }
            let unlocked = UIApplication.shared.isProtectedDataAvailable
            let active = UIApplication.shared.applicationState == .active
            let askNow = grant == nil ? ask : ask || self.updateAsk // the computer's current Ask first, never less
            if now && unlocked || (!active && unlocked && !askNow) {
                self.updateReply = (tag, grant?.target ?? "", request)
                self.updating = true
                self.begin()
            } else {
                Notifier.shared.signUpdate(version: Updates.version(tag), computer: self.core.host?.name ?? tr("the computer"))
            }
        }
    }

    // Asked by the computer while not in front (or locked): a notification to tap.
    private func notify(_ m: JSON) {
        let name = m.str("name", max: 100)
        let exp = (m["expires"] as? NSNumber)?.doubleValue ?? Self.expires
        let secs = exp - Date().timeIntervalSince1970
        let left = exp <= 0 ? "" : secs <= 0 ? tr("It has expired.") : secs >= 86400 ? tr("{count} days left.", ["count": "\(Int(secs / 86400))"]) : tr("{count} hours left.", ["count": "\(max(1, Int(secs / 3600)))"])
        Notifier.shared.signRefresh(app: m.str("app", max: 200), name: name.isEmpty ? "TwinDesk" : name, left: left, computer: core.host?.name ?? tr("the computer"))
    }

    // ---- the computer ----

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        switch t {
        case Proto.T.fileDone:
            // The IPA sent for signing is on the computer: start the run with where it is.
            if step == "upload", var i = ipa, i.path == nil, m.bool("ok") {
                let path = m.str("path", max: 1000)
                let last = path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
                if last == i.name { i.path = path; ipa = i; begin() }
            }
            return false // Files' too
        case "sign.info":
            // On there: on here too. Off there: only when switched off there just now (another
            // computer that never turned it on doesn't turn it off here). Just told it ourselves: ours stands.
            if m["on"] != nil, Date().timeIntervalSince(told) > 5 {
                if m.bool("on") { switchOn(true, here: false) } else if m.bool("switched") { switchOn(false, here: false) }
            }
            available = m.bool("available")
            seen = m.bool("seen")
            anyIpa = m.bool("anyIpa")
            anisette = m.str("anisette", max: 200)
            computerKeeps = m.bool("keep")
            latest = m.str("latest", max: 40)
            computerUpdates = m.bool("autoUpdate")
            // Exact updates, when the computer's helper supports them: its binding and effective
            // automatic policy. A changed binding or policy retires what no longer applies.
            let speaks = m.has("updateV") // once it speaks updateV, never fall back to a legacy update
            let v = speaks && m.int("updateV") == 1
            let g = Updates.Grant(target: v ? m.str("updateTarget", max: 200) : "",
                                  auto: v && m.bool("updateAuto"),
                                  ask: !v || !m.has("updateAsk") || m.bool("updateAsk"))
            updateV = speaks
            updateTarget = g.target
            updateAuto = g.auto
            updateAsk = g.ask
            core.updates.adopt(grant: g)
            apps = ((m["apps"] as? [JSON]) ?? []).prefix(50).map {
                App(id: $0.str("bundleId"), name: $0.str("name", max: 100), version: $0.str("version", max: 40), teamName: $0.str("teamName", max: 100),
                    expires: ($0["expires"] as? NSNumber)?.doubleValue ?? 0, twindesk: $0.bool("twindesk"), cached: $0.bool("cached"))
            }
            // A computer that keeps a copy (switched on there, behind its warning) gets it once a session.
            if on, computerKeeps, !gaveCopy, facts.signedIn { gaveCopy = true; core.send(msg("sign.keep", ["state": SignerVault.state])) }
            core.changed()
            runTapped()
        case "sign.want":
            guard on, !running, facts.signedIn, m.bool("now") || auto else { return true }
            let id = m.str("app", max: 200)
            let state = UIApplication.shared.applicationState
            let unlocked = UIApplication.shared.isProtectedDataAvailable
            let version = m.str("update", max: 40)
            if !version.isEmpty {
                // An update closes the app as it installs: now when asked from the computer, or by
                // itself while TwinDesk is in the background and unlocked; in front, a notification.
                // Both wait for the release itself to be confirmed (wantUpdate).
                let named = m.has("updateV") || m.has("updateTarget") || m.has("updateRequest")
                if named || updateV {
                    // A negotiated want must be complete and on the current binding. A malformed
                    // or stale one is refused, never treated as a plain refresh or a legacy update.
                    let target = m.str("updateTarget", max: 200)
                    let request = m.str("updateRequest", max: 200)
                    guard m.int("updateV") == 1, !target.isEmpty, !request.isEmpty, target == updateTarget else { return true }
                    wantUpdate(version, now: m.bool("now"), ask: m.bool("ask"),
                               grant: Updates.Grant(target: target, auto: updateAuto, ask: updateAsk), request: request)
                } else {
                    wantUpdate(version, now: m.bool("now"), ask: m.bool("ask"))
                }
                return true
            }
            // Clicked on the computer, or TwinDesk in front: now. By itself (not Ask first) and
            // unlocked: now too, in the background. Otherwise the notification, to tap.
            if m.bool("now") && unlocked || state == .active || (!m.bool("ask") && unlocked) {
                if m.bool("all") { refreshAll() } else if id.isEmpty { refresh() } else { refresh(app: id) }
            } else {
                var n = m
                if m.bool("all") { n["app"] = "#all"; n["name"] = tr("Your sideloaded apps") }
                notify(n)
            }
        case "sign.key":
            guard step != nil, let s = SignerSeal(helperKey: m.str("pub", max: 64)),
                  let first = SignerVault.request(for: s, email: typed?.email, password: typed?.password) else {
                finish(error: tr("Unlock the iPhone and try again"))
                core.send(msg("sign.stop"))
                return true
            }
            typed = nil
            seal = s
            core.send(msg("sign.box", first))
        case "sign.keep":
            // A state made on the computer (signed in there): kept when there's no session here, or it's the same Apple ID's.
            guard let s = m["state"] as? [String: String], !s.isEmpty, s.count < 40 else { return true }
            let f = facts
            if on || !f.signedIn, !f.signedIn || f.email == (s["email"] ?? "") { SignerVault.save(state: s); tell(); core.changed() }
        case "sign.ev":
            event(m)
        default:
            return false
        }
        return true
    }

    private func event(_ m: JSON) {
        switch m.str("ev", max: 20) {
        case "step":
            let st = m.str("step", max: 20)
            step = st; need = nil; percent = 0
            if !done.contains(st) { done.append(st) }
        case "progress":
            let st = m.str("step", max: 20).isEmpty ? "install" : m.str("step", max: 20)
            if st != step { need = nil }
            step = st
            if !done.contains(st) { done.append(st) }
            percent = m.int("percent")
        case "need2fa": need = .code(m.str("error", max: 200))
        case "needcert":
            need = .certs(((m["certs"] as? [JSON]) ?? []).prefix(20).map {
                Cert(id: $0.str("serial", max: 80), name: [$0.str("machine", max: 100), $0.str("name", max: 100)].first { !$0.isEmpty } ?? "", expires: ($0["expires"] as? NSNumber)?.doubleValue ?? 0,
                     ours: $0.bool("ours") || $0.str("machine", max: 100) == "TwinDesk")
            }.sorted { $0.ours && !$1.ours }) // TwinDesk's own first
        case "state":
            if let s = seal?.open(state: m.str("box", max: 400_000)) {
                SignerVault.save(state: s)
                tell()
                if computerKeeps { core.send(msg("sign.keep", ["state": s])) }
            }
        case "item":
            let id = m.str("bundleId", max: 200)
            let st = m.str("status", max: 10)
            guard ["profile", "sign", "done", "skip", "failed"].contains(st) else { break }
            let it = Item(id: id, name: m.str("name", max: 100).isEmpty ? id : m.str("name", max: 100), status: st, expires: (m["expires"] as? NSNumber)?.doubleValue ?? 0,
                          kind: m.str("kind", max: 20), message: m.str("message", max: 300), until: (m["until"] as? NSNumber)?.doubleValue ?? 0)
            if let i = items.firstIndex(where: { $0.id == id }) { items[i] = it } else { items.append(it) }
            if st == "done", id == Bundle.main.bundleIdentifier { core.store.setFlag("sign.mine", true) }
        case "done":
            if m.bool("all") { allDone = (m.int("done"), m.int("skipped"), m.int("failed")) }
            if m.str("bundleId", max: 200) == Bundle.main.bundleIdentifier { core.store.setFlag("sign.mine", true) } // refreshed by a computer: ours from now on
            finish(until: Date(timeIntervalSince1970: (m["expires"] as? NSNumber)?.doubleValue ?? 0))
            return
        case "error":
            let kind = m.str("kind", max: 20)
            if kind == "gone" || !running { return }
            // The computer's words (English, as its own page shows them), and Apple's code when there is one.
            var text = m.str("message", max: 300)
            let detail = m.str("detail", max: 300)
            if !detail.isEmpty, detail != text { text += " " + detail }
            if let code = m["code"] as? NSNumber { text += " (\(code))" }
            if kind == "session" || kind == "password" { needsSignIn = true }
            finish(error: text)
            return
        default: break
        }
        core.changed()
    }
}
