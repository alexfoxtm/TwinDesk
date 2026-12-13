// TwinDesk — GPL-3.0, see LICENSE.
// The ReplayKit surface the Broadcast extension uses, built as a module named ReplayKit for the
// macOS fixture (ios/test/broadcast-session.swift): no screen capture, no device. The extension's
// own source then compiles unchanged, and finishBroadcastWithError is recorded per handler instead
// of ending a real broadcast.
import Foundation
import CoreMedia
@_exported import ImageIO

public final class RPRecorder {
    public static let shared = RPRecorder()
    private let lock = NSLock()
    private var ends: [ObjectIdentifier: [String]] = [:]

    private init() {}

    public func record(_ owner: AnyObject, _ end: String) {
        lock.lock()
        ends[ObjectIdentifier(owner), default: []].append(end)
        lock.unlock()
    }

    public func ends(_ owner: AnyObject) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return ends[ObjectIdentifier(owner)] ?? []
    }
}

open class RPBroadcastSampleHandler: NSObject {
    public override init() { super.init() }

    open func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {}
    open func broadcastFinished() {}

    open func finishBroadcastWithError(_ error: Error) {
        let e = error as NSError
        RPRecorder.shared.record(self, "\(e.domain)/\(e.code)")
    }

    open func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {}
}

public enum RPSampleBufferType: Int { case video = 1, audioApp, audioMic }
public let RPVideoSampleOrientationKey: String = "RPVideoSampleOrientationKey"
