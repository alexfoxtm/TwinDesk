// TwinDesk — GPL-3.0, see LICENSE.
// Stand in for the app's language switch without touching preferences.
import Foundation

final class I18n {
    static let shared = I18n()
    var lang = "en"
    let german = try! JSONDecoder().decode([String: String].self,
        from: Data(contentsOf: URL(fileURLWithPath: "ios/TwinDesk/Lang/de.json")))
}

func tr(_ key: String) -> String {
    I18n.shared.lang == "de" ? I18n.shared.german[key] ?? key : key
}

@main @MainActor struct UIHotPaths {
    static func main() {
        let search = SearchMatch(), pages = Page.allCases
        let audio = "share pc audio to phone"
        precondition(search.match(audio, pages: pages).first?.dir == "c2p")
        precondition(search.match("phone audio on pc", pages: pages).first?.dir == "p2c")
        precondition(search.match(audio, pages: pages.filter { $0 != .audio }).allSatisfy { $0.page != "audio" })
        precondition(search.match("the to", pages: pages).isEmpty)
        precondition(search.match("zwischenablage", pages: pages).isEmpty)
        I18n.shared.lang = "de"
        precondition(search.match("zwischenablage", pages: pages).contains { $0.title == "Verlauf der Zwischenablage" })
        I18n.shared.lang = "en"
        precondition(search.match("zwischenablage", pages: pages).isEmpty)

        let dates = PeerThreadDates()
        for value: Any? in [nil, "123", 0, -1] { precondition(dates.when(value).isEmpty) }
        let now = Date()
        let stamps = (0..<80).map { i -> NSNumber in
            let date = i % 4 == 0 ? now : now.addingTimeInterval(-Double(i) * 86400)
            return NSNumber(value: date.timeIntervalSince1970 * 1000)
        }
        for ms in stamps {
            let d = Date(timeIntervalSince1970: ms.doubleValue / 1000)
            let today = Calendar.current.isDateInToday(d)
            let f = DateFormatter()
            f.doesRelativeDateFormatting = true
            f.dateStyle = today ? .none : .short
            f.timeStyle = today ? .short : .none
            precondition(dates.when(ms) == f.string(from: d))
        }
        print("PASS search direction, visibility, language and message dates")
        #if BENCHMARK
        let queries = ["d", "da", "dar", "dark", "dark mode", "send a file", audio, "phone audio on pc"]
        for lang in ["de", "en"] {
            I18n.shared.lang = lang
            for q in queries + ["", "the", "fiLes", "Übersicht", "zwischenablage"] {
                let old = OriginalSearch.match(q, OriginalSearch.items(pages))
                precondition(search.match(q, pages: pages).map(\.id) == old.map(\.id))
            }
        }
        compare("search, first query including index", before: {
            OriginalSearch.match("d", OriginalSearch.items(pages)).map(\.id)
        }, after: {
            SearchMatch().match("d", pages: pages).map(\.id)
        })
        compare("search, 8 queries reusing index", before: {
            queries.flatMap { OriginalSearch.match($0, OriginalSearch.items(pages)).prefix(20).map(\.id) }
        }, after: {
            queries.flatMap { search.match($0, pages: pages).prefix(20).map(\.id) }
        })
        compare("messages, 80 rows", before: {
            stamps.map { when($0) }
        }, after: {
            let render = PeerThreadDates()
            return stamps.map { render.when($0) }
        })
        #endif
    }

    #if BENCHMARK
    static func compare(_ label: String, before: () -> [String], after: () -> [String]) {
        let expected = before()
        func measure(_ run: () -> [String]) -> Double {
            let start = DispatchTime.now().uptimeNanoseconds
            let output = run()
            let elapsed = DispatchTime.now().uptimeNanoseconds - start
            precondition(output == expected)
            return Double(elapsed) / 1e6
        }
        var old = [Double](), new = [Double]()
        for _ in 0..<11 {
            autoreleasepool {
                old.append(measure(before))
                new.append(measure(after))
            }
        }
        let a = old.sorted()[5], b = new.sorted()[5]
        print(label, String(format: "median %.3f ms -> %.3f ms (%.1fx)", a, b, a / b))
    }
    #endif
}
