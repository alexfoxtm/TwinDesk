// TwinDesk — GPL-3.0, see LICENSE.
// Static check over ios/TwinDesk/UI: every switch in the settings screens is named for VoiceOver.
// A Toggle names itself from a non-empty label, or from an explicit .accessibilityLabel when its
// label is a view (ToggleRow) or hidden. A ToggleRow's title is the name it passes on, so it may
// not be empty. Run from the repository root: switch-labels .
import Foundation

let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath
let dir = root + "/ios/TwinDesk/UI"
let files = try FileManager.default.contentsOfDirectory(atPath: dir).filter { $0.hasSuffix(".swift") }.sorted()

var failures: [String] = []
var toggles = 0
var rows = 0

for file in files {
    let lines = try String(contentsOfFile: dir + "/" + file, encoding: .utf8).components(separatedBy: "\n")
    for (index, line) in lines.enumerated() {
        if line.contains("ToggleRow(") && !line.contains("struct ToggleRow") {
            rows += 1
            if line.contains("title: \"\"") || line.contains("title: tr(\"\")") {
                failures.append("\(file):\(index + 1): ToggleRow with an empty title")
            }
        }
        var search = line.startIndex
        while let range = line.range(of: "Toggle(", range: search..<line.endIndex) {
            search = range.upperBound
            let rest = line[range.upperBound...]
            toggles += 1
            let literal = rest.hasPrefix("\"") || rest.hasPrefix("tr(")
            let empty = rest.hasPrefix("\"\"") || rest.hasPrefix("tr(\"\")")
            if literal && !empty { continue }
            // A label view or a hidden label: the name must be set explicitly, before the next Toggle.
            var named = false
            for next in (index + 1)..<min(index + 15, lines.count) {
                if lines[next].contains("Toggle(") { break }
                if lines[next].contains(".accessibilityLabel(") { named = true; break }
            }
            if !named {
                failures.append("\(file):\(index + 1): Toggle has no name for VoiceOver: \(line.trimmingCharacters(in: .whitespaces))")
            }
        }
    }
}

if rows == 0 { failures.append("ToggleRow not found; the check would pass on nothing") }
for failure in failures { print("FAIL \(failure)") }
print("\(toggles) Toggle calls, \(rows) ToggleRow calls, \(failures.count) unnamed")
exit(failures.isEmpty ? 0 : 1)
