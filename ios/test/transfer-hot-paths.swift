// TwinDesk — GPL-3.0, see LICENSE.
// Compiled by run-transfer-hot-paths.py with production Swift slices.
import Foundation

@main
enum TransferPaths {
    // Thread CPU time in milliseconds, with one warmup outside the seven samples.
    static func median(_ work: () -> Void) -> Double {
        work()
        return (0..<7).map { _ -> Double in
            let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
            work()
            return Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6
        }.sorted()[3]
    }

    static func main() {
        let mode = CommandLine.arguments[1]
        let photo = PHAsset(localIdentifier: "photo", mediaType: .image)
        let movie = PHAsset(localIdentifier: "movie", mediaType: .video)
        let hub = Hub()
        precondition(hub.wireId(photo) == "i1" && hub.wireId(movie) == "v2")
        precondition(hub.wireId(photo) == "i1" && hub.ids["v2"] == movie.localIdentifier)
        hub.reset()
        precondition(hub.ids.isEmpty && hub.wireId(photo) == "i3" && hub.ids["i3"] == photo.localIdentifier)

        let raw = Data(repeating: 42, count: Drop.maxFile)
        let data = raw.base64EncodedString()
        let file: JSON = ["data": data, "size": raw.count]
        let item: JSON = ["file": file]
        let oversized: JSON = ["data": data + "AAAA", "size": raw.count]
        precondition(Drop.withinLimit(file) && !Drop.withinLimit(oversized))
        precondition(Drop.fits(file) && !Drop.fits(oversized))
        precondition(Drop.size(item, text: "") == (Drop.maxFile + 2) / 3 * 4)
        precondition(Drop.size([:], text: "🙂") == 201)

        let clip = Clip()
        let per = Proto.clipImagePartBytes, total = Proto.clipImageMaxBytes
        let count = total / per
        let chunks = (0..<count).map { Data(repeating: UInt8($0), count: per) }
        let encoded = chunks.map { $0.base64EncodedString() }
        func begin() { clip.pic = ("image", 1, 1, total, count, 0, Data(capacity: total), Date()) }
        begin()
        clip.part(["id": "other", "i": 0, "data": encoded[0]])
        precondition(clip.pic?.got == 0)
        clip.part(["id": "image", "i": 1, "data": encoded[1]])
        precondition(clip.pic == nil && clip.received == nil)
        begin()
        // Inspect only between calls, never retain the buffer across an append.
        var previous: UInt?, moves = 0
        for i in 0..<count {
            clip.part(["id": "image", "i": i, "data": encoded[i]])
            let address = (clip.pic?.data ?? clip.received!).withUnsafeBytes { UInt(bitPattern: $0.baseAddress!) }
            if let previous, previous != address { moves += 1 }
            previous = address
        }
        precondition(clip.pic == nil && clip.received == Data(chunks.joined()))

        print("PASS \(mode) clipboard assembly buffers: \(moves + 1) over \(count) parts")
        guard mode != "test" else { return }

        let page = (0..<1000).map { PHAsset(localIdentifier: "asset-\($0)/L0/001", mediaType: .image) }
        let photoMS = median {
            let h = Hub()
            for a in page { _ = h.wireId(a) }
            for a in page { precondition(h.ids[h.wireId(a)] == a.localIdentifier) }
        }
        let sizing = median {
            for _ in 0..<8 {
                precondition(Drop.withinLimit(file) && Drop.size(item, text: "") == (Drop.maxFile + 2) / 3 * 4)
            }
        }
        let inbound = median { precondition(Drop.fits(file)) }
        let outbound = median {
            let wire: JSON = ["file": ["data": raw.base64EncodedString()] as JSON]
            precondition(Drop.size(wire, text: "") == (Drop.maxFile + 2) / 3 * 4)
        }
        print("\(mode) Photos index + revisit 1000 assets: \(photoMS) ms")
        print("\(mode) Drop 8 x 5 MiB inbound and outbound size checks: \(sizing) ms")
        print("\(mode) Drop 5 MiB validation + decode: \(inbound) ms, encode + sizing: \(outbound) ms")
    }
}
