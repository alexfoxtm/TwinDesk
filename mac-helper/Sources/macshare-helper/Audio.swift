// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// System audio capture for "Mac sound on the PC" with ScreenCaptureKit (macOS 13+;
// needs only Screen Recording). Writes raw PCM — 48 kHz, stereo, float32 interleaved — to fd 3
// (a pipe main opened next to stdout), so audio never mixes with the JSON lines.
import Cocoa
import ScreenCaptureKit
import CoreMedia

final class AudioCapture: NSObject, SCStreamOutput, SCStreamDelegate {
  static let shared = AudioCapture()
  private var stream: SCStream?
  private let queue = DispatchQueue(label: "macshare.audio")
  private var scratch = [Float]()

  /// write(2) to fd 3; a closed pipe just drops audio (SIGPIPE is ignored in main.swift).
  private func put(_ p: UnsafeRawPointer, _ n: Int) {
    var off = 0
    while off < n {
      let w = Darwin.write(3, p + off, n - off)
      if w <= 0 { return }
      off += w
    }
  }

  // The audio queue owns scratch. Borrow it once per packet, including mono (same source twice).
  private func putStereo(_ left: UnsafePointer<Float>, _ right: UnsafePointer<Float>, frames: Int) {
    if scratch.count != frames * 2 { scratch = [Float](repeating: 0, count: frames * 2) }
    scratch.withUnsafeMutableBufferPointer { out in
      for i in 0..<frames {
        out[2 * i] = left[i]
        out[2 * i + 1] = right[i]
      }
      put(out.baseAddress!, out.count * MemoryLayout<Float>.stride)
    }
  }

  func set(on: Bool, done: @escaping (String?) -> Void) {
    if !on {
      stop()
      return done(nil)
    }
    if stream != nil { return done(nil) }
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, error in
      DispatchQueue.main.async {
        guard let display = content?.displays.first else {
          return done("no display to capture audio from: \(error?.localizedDescription ?? "Screen Recording?")")
        }
        let cfg = SCStreamConfiguration()
        cfg.capturesAudio = true
        cfg.excludesCurrentProcessAudio = true
        cfg.sampleRate = 48000
        cfg.channelCount = 2
        cfg.width = 2 // ScreenCaptureKit always captures video too: keep it tiny and slow
        cfg.height = 2
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        // TwinDesk's own processes left out (the app and its Electron helpers, which play the other
        // computer's sound): sharing sound both ways would otherwise send that sound straight back.
        let me = NSRunningApplication(processIdentifier: getppid())?.bundleIdentifier
        let ours = (content?.applications ?? []).filter { a in
          a.processID == getppid() || (me != nil && (a.bundleIdentifier == me! || a.bundleIdentifier.hasPrefix(me! + ".")))
        }
        let filter = SCContentFilter(display: display, excludingApplications: ours, exceptingWindows: [])
        let s = SCStream(filter: filter, configuration: cfg, delegate: self)
        do {
          try s.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.queue)
        } catch {
          return done("audio output: \(error.localizedDescription)")
        }
        s.startCapture { err in
          DispatchQueue.main.async {
            if let err = err { return done("audio capture: \(err.localizedDescription)") }
            self.stream = s
            log("audio capture on, leaving out \(ours.map { "\($0.bundleIdentifier) (\($0.processID))" })")
            done(nil)
          }
        }
      }
    }
  }

  func stop() {
    guard let s = stream else { return }
    stream = nil
    s.stopCapture { _ in }
    log("audio capture off")
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    DispatchQueue.main.async {
      self.stream = nil
      emit(["event": "audioStopped", "error": error.localizedDescription])
    }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .audio, sb.isValid else { return }
    let frames = CMSampleBufferGetNumSamples(sb)
    guard frames > 0 else { return }
    // Ask for the exact list size once, avoiding a failed single-buffer read on every planar packet.
    var size = 0
    guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
      sb, bufferListSizeNeededOut: &size, bufferListOut: nil, bufferListSize: 0,
      blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil) == noErr,
      size >= MemoryLayout<AudioBufferList>.size else { return }
    withUnsafeTemporaryAllocation(byteCount: size, alignment: 16) { storage in
      var block: CMBlockBuffer?
      let list = storage.baseAddress!.bindMemory(to: AudioBufferList.self, capacity: 1)
      guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
        sb, bufferListSizeNeededOut: nil, bufferListOut: list, bufferListSize: size,
        blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: &block) == noErr else { return }
      defer { withExtendedLifetime(block) {} }
      let bufs = UnsafeMutableAudioBufferListPointer(list)
      guard let first = bufs.first, let p = first.mData else { return }
      if bufs.count == 1 && first.mNumberChannels == 2 {
        put(p, Int(first.mDataByteSize))
      } else {
        let second = bufs.count > 1 ? bufs[1] : first
        guard let q = second.mData,
              frames <= Int(min(first.mDataByteSize, second.mDataByteSize)) / MemoryLayout<Float>.stride else { return }
        putStereo(p.assumingMemoryBound(to: Float.self), q.assumingMemoryBound(to: Float.self), frames: frames)
      }
    }
  }
}
