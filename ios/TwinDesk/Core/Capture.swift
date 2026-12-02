// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera › Take a photo and Camera › Scan document, asked by the computer (cam.capture; the
// computer's shared/phonephoto.js, Android's CaptureActivity.kt). A photo goes back as a JPEG, a
// scan as one PDF made from the system's document camera (VisionKit: edges found, straightened,
// cleaned up). Both go as an ordinary Send (Files.send). Back/Cancel tells the computer
// cam.capture {on: false}; the computer ending it closes the camera here.
// Announced to the computer as 'capture' in phone.info caps (older apps don't answer cam.capture).
// Nothing is loaded or kept until the computer asks.
import Foundation
import UIKit
import PDFKit
#if canImport(VisionKit) && !targetEnvironment(macCatalyst)
import VisionKit
#endif

// The person takes the photo or accepts the document scan on this phone. Pending requests and
// asynchronous PDF results belong to the exact connection that asked.
final class Capture: Feature, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    static let T = "cam.capture"

    private struct Request {
        let id = UUID()
        let route: Link.FileRoute
        let scan: Bool
        let batch: String?
        let until = ProcessInfo.processInfo.systemUptime + 300
    }
    private var request: Request?
    private var offered: String?
    private weak var shown: UIViewController?
    private var observer: NSObjectProtocol?
    private var expiry: DispatchWorkItem?

    static var canPhoto: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }
    static var canScan: Bool {
        #if canImport(VisionKit) && !targetEnvironment(macCatalyst)
        return VNDocumentCameraViewController.isSupported
        #else
        return false
        #endif
    }

    static var capabilities: [String] {
        let modes = (canPhoto ? ["capture.photo"] : []) + (canScan ? ["capture.scan"] : [])
        return modes.isEmpty ? [] : ["capture", "capture.bound"] + modes
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Self.T else { return false }
        guard let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) else { return true }
        let batch = m["request"] as? String
        if m["request"] != nil && batch.flatMap({ UUID(uuidString: $0) }) == nil { return true }
        if !m.bool("on") {
            if request?.route == route && request?.batch == batch { close() }
            return true
        }
        close()
        let next = Request(route: route, scan: m.str("mode", max: 10) == "scan", batch: batch)
        request = next
        guard Modules.isOn(.camera, core.store), next.scan ? Self.canScan : Self.canPhoto else {
            close(tell: true, failed: true)
            return true
        }
        let expiry = DispatchWorkItem { [weak self] in
            guard self?.request?.id == next.id else { return }
            self?.close(tell: true, failed: true)
        }
        self.expiry = expiry
        DispatchQueue.main.asyncAfter(deadline: .now() + 300, execute: expiry)
        if UIApplication.shared.applicationState == .active {
            open(next)
        } else {
            observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.open(next)
            }
            Notifier.shared.fromComputer(id: "td.capture", app: "TwinDesk", title: next.scan ? tr("Scan document") : tr("Take a photo"),
                                         body: tr("Open TwinDesk to use the camera"), computer: core.link.host?.name ?? tr("the computer"))
        }
        return true
    }

    override func onClosed() { close() }
    func routeChanged() {
        if let r = request, !core.link.fileRouteCurrent(r.route) { close() }
    }

    func moduleChanged() { if !Modules.isOn(.camera, core.store) { close(tell: true) } }

    private func current(_ r: Request) -> Bool {
        request?.id == r.id && ProcessInfo.processInfo.systemUptime < r.until &&
            Modules.isOn(.camera, core.store) && core.link.fileRouteCurrent(r.route)
    }

    private func open(_ r: Request) {
        guard request?.id == r.id, shown == nil else { return }
        if let observer { NotificationCenter.default.removeObserver(observer); self.observer = nil }
        guard current(r), let top = Self.top(), !top.isBeingDismissed else { close(tell: true); return }
        let vc: UIViewController
        #if canImport(VisionKit) && !targetEnvironment(macCatalyst)
        if r.scan {
            let camera = VNDocumentCameraViewController()
            camera.delegate = self
            vc = camera
        } else {
            vc = picker()
        }
        #else
        vc = picker()
        #endif
        vc.modalPresentationStyle = .fullScreen
        shown = vc
        top.present(vc, animated: true)
    }

    private func picker() -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera
        p.cameraCaptureMode = .photo
        p.delegate = self
        return p
    }

    private func close(tell: Bool = false, failed: Bool = false) {
        let last = request
        request = nil
        if let batch = offered {
            offered = nil
            core.files.cancel(batch)
        }
        expiry?.cancel()
        expiry = nil
        if let observer { NotificationCenter.default.removeObserver(observer); self.observer = nil }
        let vc = shown
        shown = nil
        vc?.dismiss(animated: false)
        if tell, let last {
            var reply = msg(Self.T, ["on": false])
            if let batch = last.batch { reply["request"] = batch }
            if failed { reply["ok"] = false }
            core.link.sendFile(reply, route: last.route)
        }
    }

    private static func top() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        guard var vc = windows.first(where: { $0.isKeyWindow })?.rootViewController else { return nil }
        while let p = vc.presentedViewController { vc = p }
        return vc
    }

    private func sendFile(_ data: Data?, request r: Request, ext: String) {
        guard request?.id == r.id else { return }
        guard current(r), let data, !data.isEmpty else { close(tell: true, failed: true); return }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("capture-\(r.id)", isDirectory: true)
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.dateFormat = "yyyyMMdd_HHmmss"
        let url = dir.appendingPathComponent("TwinDesk_\(r.scan ? "Scan" : "Photo")_\(date.string(from: Date())).\(ext)")
        let cleanup: () -> Void = { try? FileManager.default.removeItem(at: dir) }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
            try data.write(to: url, options: .atomic)
            let batch = r.batch ?? r.id.uuidString
            guard current(r), core.files.send([url], route: r.route, batchID: batch, deadline: r.until, cleanup: cleanup) else {
                cleanup()
                close(tell: true, failed: true)
                return
            }
            offered = batch
            let vc = shown
            shown = nil
            vc?.dismiss(animated: false)
        } catch {
            cleanup()
            close(tell: true, failed: true)
        }
    }

    func fileFinished(_ batch: String, ok: Bool) {
        guard offered == batch else { return }
        offered = nil
        close(tell: !ok, failed: !ok)
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        guard shown === picker, let r = request else { return }
        let data = (info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9)
        sendFile(data, request: r, ext: "jpg")
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        if shown === picker { close(tell: true) }
    }
}

#if canImport(VisionKit) && !targetEnvironment(macCatalyst)
extension Capture: VNDocumentCameraViewControllerDelegate {
    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        guard shown === controller, let r = request else { return }
        guard current(r) else { close(); return }
        shown = nil
        controller.dismiss(animated: true)
        guard (1...60).contains(scan.pageCount) else { close(tell: true); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let pdf = PDFDocument()
            for i in 0..<scan.pageCount {
                guard let page = PDFPage(image: scan.imageOfPage(at: i)) else { break }
                pdf.insert(page, at: i)
            }
            let data = pdf.pageCount == scan.pageCount ? pdf.dataRepresentation() : nil
            DispatchQueue.main.async { self.sendFile(data, request: r, ext: "pdf") }
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        if shown === controller { close(tell: true) }
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
        if shown === controller { close(tell: true) }
    }
}
#endif
