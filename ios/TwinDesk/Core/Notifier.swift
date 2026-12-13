// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local notifications (the session itself carries everything, so no push service is needed while
// the app is kept alive): the computer's copies with Copy, "You copied something" with Send, files
// copied there with Save, its notifications, invites, and transfers that finished.
import Foundation
import UserNotifications
import UIKit

final class Notifier: NSObject, UNUserNotificationCenterDelegate, LaptopPowerAlerting {
    static let shared = Notifier()
    private let c = UNUserNotificationCenter.current()

    enum Cat {
        static let clipIn = "clip.in"
        static let clipOut = "clip.out"
        static let fclip = "fclip"
        static let invite = "invite"
        static let screen = "screen"
        static let sign = "sign"
        static let drop = "drop"
    }

    func setUp() {
        c.delegate = self
        let copy = UNNotificationAction(identifier: "copy", title: tr("Copy"), options: [])
        let send = UNNotificationAction(identifier: "send", title: tr("Send"), options: [.foreground]) // reading the clipboard needs us in front
        let save = UNNotificationAction(identifier: "save", title: tr("Save"), options: [])
        let connect = UNNotificationAction(identifier: "connect", title: tr("Pair"), options: [.foreground])
        c.setNotificationCategories([
            UNNotificationCategory(identifier: Cat.clipIn, actions: [copy], intentIdentifiers: []),
            UNNotificationCategory(identifier: Cat.clipOut, actions: [send], intentIdentifiers: []),
            UNNotificationCategory(identifier: Cat.fclip, actions: [save], intentIdentifiers: []),
            UNNotificationCategory(identifier: Cat.invite, actions: [connect], intentIdentifiers: []),
            UNNotificationCategory(identifier: Cat.sign, actions: [UNNotificationAction(identifier: "refresh", title: tr("Refresh"), options: [.foreground])], intentIdentifiers: []),
            UNNotificationCategory(identifier: Cat.screen, actions: [UNNotificationAction(identifier: "view", title: tr("View"), options: [.foreground])], intentIdentifiers: []),
        ])
        c.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    private func post(_ id: String, _ title: String, _ body: String, cat: String? = nil, info: [String: Any] = [:], sound: Bool = false, thread: String? = nil) {
        let n = UNMutableNotificationContent()
        n.title = title
        n.body = body
        if let cat = cat { n.categoryIdentifier = cat }
        n.userInfo = info
        if sound { n.sound = .default }
        if let t = thread { n.threadIdentifier = t }
        if #available(iOS 15.0, *) { n.interruptionLevel = sound ? .active : .passive }
        c.add(UNNotificationRequest(identifier: id, content: n, trigger: nil))
    }

    func clipIn(_ text: String, from: String, copied: Bool) {
        post("clip.in", copied ? tr("Copied from {from}", ["from": from]) : tr("{from} copied", ["from": from]), String(text.prefix(300)), cat: copied ? nil : Cat.clipIn,
             info: ["text": String(text.prefix(Proto.clipMaxBytes))])
    }

    func clipOut(to: String, picture: Bool) {
        post("clip.out", picture ? tr("Copied a picture") : tr("Copied text"), tr("Send to {to}?", ["to": to]), cat: Cat.clipOut)
    }

    func fclip(id: String, names: [String], files: Int, from: String) {
        let what = files == 1 ? (names.first ?? tr("1 file")) : trCount(files, "item")
        post("fclip", tr("Copied on {from}", ["from": from]), tr("{what}. Save to this {device}?", ["what": what, "device": Device.word]), cat: Cat.fclip, info: ["id": id], sound: true)
    }

    func cancelFclip() { c.removeDeliveredNotifications(withIdentifiers: ["fclip"]) }

    func fromComputer(id: String, app: String, title: String, body: String, computer: String) {
        post("n." + id, title.isEmpty ? app : title, body, info: [:], sound: true, thread: computer + "|" + app)
    }

    func shareAsk(_ name: String, airplay: String? = nil) {
        post("share", tr("{name} wants to see this screen", ["name": name]), airplay.map { tr("Tap to share, or select {name} in Control Center › Screen Mirroring.", ["name": $0]) } ?? tr("Open TwinDesk and tap Share Screen."), sound: true)
    }

    // A computer of the mesh found this iPhone on its USB cable and asks to link it (Usb.swift).
    func usbLinkAsk(_ name: String) {
        post("usblink", tr("{name} found this {device} on its USB cable", ["name": name, "device": Device.word]), tr("Open TwinDesk to link it."), sound: true)
    }

    // The computer started sharing its screen while TwinDesk wasn't in front.
    func screen(_ name: String) {
        post("screen", tr("{name} is sharing its screen", ["name": name]), tr("Tap to view."), cat: Cat.screen, sound: true)
    }

    // A Drop message while TwinDesk isn't on screen; tapping it opens Drop.
    func drop(_ from: String, _ text: String, count: Int) {
        post("drop", from.isEmpty ? tr("Drop") : from, String(text.prefix(300)), cat: Cat.drop, sound: true, thread: "drop")
    }

    func cancel(_ id: String) { c.removeDeliveredNotifications(withIdentifiers: [id]) }

    // ---- low laptop battery (LaptopPower.swift) ----

    // One stable id, so a newer alert replaces an older one; an owner token in userInfo tells a
    // retired request from its replacement. The Mac's local name and the level only, never
    // anything the Mac sent as text.
    private static let laptopID = "laptop.power"
    private let laptopLock = NSLock()
    private var laptopOwner: UInt64 = 0

    private func laptopCurrent(_ owner: UInt64) -> Bool {
        laptopLock.lock(); defer { laptopLock.unlock() }
        return owner >= laptopOwner
    }

    // What the OS currently allows: a visual alert can be shown, and whether it may also sound.
    // A visual alert does not require sound.
    func laptopPowerAllowed(_ done: @escaping (LaptopPowerAuthorization) -> Void) {
        c.getNotificationSettings { settings in
            let status: Bool
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: status = true
            default: status = false
            }
            let visual = status && settings.alertSetting != .disabled
            let sound = status && settings.soundSetting != .disabled
            DispatchQueue.main.async { done(LaptopPowerAuthorization(allowed: visual, sound: sound)) }
        }
    }

    func laptopPower(computer: String, level: Int, sound: Bool, owner: UInt64, done: @escaping (Bool) -> Void) {
        laptopLock.lock(); laptopOwner = max(laptopOwner, owner); laptopLock.unlock()
        let n = UNMutableNotificationContent()
        n.title = tr("Low battery on {name}", ["name": computer])
        n.body = tr("{level}%. Connect it to power.", ["level": level])
        n.userInfo = ["laptop.owner": String(owner)]
        n.threadIdentifier = Self.laptopID
        if sound { n.sound = .default }
        if #available(iOS 15.0, *) { n.interruptionLevel = .active }
        // The center's answer, not the request: a rejected submission must not consume the
        // discharge. LaptopPower still checks the owner before latching.
        c.add(UNNotificationRequest(identifier: Self.laptopID, content: n, trigger: nil)) { error in
            let accepted = error == nil
            DispatchQueue.main.async { done(accepted) }
        }
    }

    func cancelLaptopPower(owner: UInt64) {
        laptopLock.lock()
        guard owner >= laptopOwner else { laptopLock.unlock(); return }
        laptopOwner = owner
        laptopLock.unlock()
        c.removePendingNotificationRequests(withIdentifiers: [Self.laptopID])
        c.removeDeliveredNotifications(withIdentifiers: [Self.laptopID])
    }

    // Anything else (a one-off line from a feature).
    func note(_ id: String, _ title: String, _ body: String, sound: Bool = false) { post(id, title, body, sound: sound) }

    func invite(_ name: String) {
        post("invite", tr("{name} wants to connect", ["name": name]), tr("Tap to pair this {device}.", ["device": Device.word]), cat: Cat.invite, sound: true)
    }

    // App refresh (SignerFeature.swift): an app here runs out soon. Tapping it opens TwinDesk and the refresh runs.
    func signRefresh(app: String, name: String, left: String, computer: String) {
        post("sign.want", tr("{name} needs a refresh", ["name": name]), [left, tr("Tap to refresh it from {computer}.", ["computer": computer])].filter { !$0.isEmpty }.joined(separator: " "),
             cat: Cat.sign, info: ["app": app], sound: true)
    }

    // A newer TwinDesk, which the computer installs over this one (App refresh): tap to update.
    // The release it promised travels with it, so a tap after a restart still knows it.
    func signUpdate(version: String, computer: String) {
        post("sign.update", tr("TwinDesk {version} is available", ["version": version]), tr("Tap to install it from {computer}. Your data stays.", ["computer": computer]),
             cat: Cat.sign, info: ["app": "#update", "update": version], sound: true)
    }

    func filesIn(_ name: String, ok: Bool, from: String) {
        guard UIApplication.shared.applicationState != .active else { return }
        post("files.in." + UUID().uuidString, ok ? tr("Received {name}", ["name": name]) : tr("{name} didn’t arrive", ["name": name]), ok ? tr("From {from} · Files › TwinDesk › Received", ["from": from]) : tr("From {from}", ["from": from]))
    }

    func filesOut(_ name: String, ok: Bool, to: String) {
        guard UIApplication.shared.applicationState != .active else { return }
        post("files.out." + UUID().uuidString, ok ? tr("Sent {name}", ["name": name]) : tr("{name} wasn’t sent", ["name": name]), ok ? tr("To {to}", ["to": to]) : tr("To {to}", ["to": to]))
    }

    // ---- delegate ----

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        // In front: the app shows these itself; the computer's own notifications still show, and the
        // laptop battery alert is worth a banner even while another page is open.
        let id = notification.request.identifier
        if id == Self.laptopID {
            // Only the current owner's request is presented; a retired one stays silent.
            let owner = UInt64(notification.request.content.userInfo["laptop.owner"] as? String ?? "") ?? 0
            guard laptopCurrent(owner) else { return done([]) }
            var options: UNNotificationPresentationOptions = [.banner, .list]
            if notification.request.content.sound != nil { options.insert(.sound) }
            return done(options)
        }
        if id.hasPrefix("n.") { done([.banner, .sound, .list]) } else { done([]) }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let core = Core.shared
        switch (response.notification.request.content.categoryIdentifier, response.actionIdentifier) {
        case (Cat.clipIn, "copy"), (Cat.clipIn, UNNotificationDefaultActionIdentifier):
            if let t = info["text"] as? String { core.clip.write(t) }
        case (Cat.clipOut, "send"), (Cat.clipOut, UNNotificationDefaultActionIdentifier):
            // In front now: the clipboard can be read (iOS may ask Allow Paste).
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { core.clip.sendCurrent(force: true) }
        case (Cat.fclip, "save"), (Cat.fclip, UNNotificationDefaultActionIdentifier):
            core.fclip.save(info["id"] as? String)
        case (Cat.screen, _):
            core.screen.autoOpen = true
            core.changed()
        case (Cat.drop, _):
            DispatchQueue.main.async { AppUI.shared.open(.drop) }
        case (Cat.sign, _):
            core.signer.tappedNotification(app: info["app"] as? String, update: info["update"] as? String)
        case (Cat.invite, _):
            if let f = core.invite { core.pair(f) }
        case (_, UNNotificationDefaultActionIdentifier) where response.notification.request.identifier == "update":
            core.updates.open() // a new release (Updates.swift): its IPA or page in Safari
        default: break
        }
        done()
    }
}
