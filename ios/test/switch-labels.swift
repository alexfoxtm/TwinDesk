// TwinDesk — GPL-3.0, see LICENSE.
// Static check over ios/TwinDesk/UI: every switch in the settings screens is named for VoiceOver.
// A Toggle names itself from a non-empty label, or from an explicit .accessibilityLabel when its
// label is a view (ToggleRow) or hidden. A ToggleRow's title is the name it passes on, so it may
// not be empty, and its label must carry the detail: one row per saved Mac shares the title, and
// a title-only label makes them all announce the same, so the wrong Mac's choice can be turned
// off. Two rows with one title but different details may not announce the same label. Run from
// the repository root: switch-labels .
import Foundation

let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath
let dir = root + "/ios/TwinDesk/UI"
let files = try FileManager.default.contentsOfDirectory(atPath: dir).filter { $0.hasSuffix(".swift") }.sorted()

var failures: [String] = []
var toggles = 0
var rows = 0

// The argument text of `name(...)` calls in `text`, parentheses matched and string literals
// (including their interpolations) skipped. A declaration line is not a call.
func callArguments(_ name: String, in text: String) -> [String] {
    var found: [String] = []
    var search = text.startIndex
    while let range = text.range(of: name + "(", range: search..<text.endIndex) {
        search = range.upperBound
        let lineStart = text[text.startIndex..<range.lowerBound].lastIndex(of: "\n").map { text.index(after: $0) } ?? text.startIndex
        let prefix = text[lineStart..<range.lowerBound]
        if prefix.contains("struct ") || prefix.contains("func ") { continue }
        found.append(balanced(from: range.upperBound, in: text))
    }
    return found
}

// Text up to the `)` matching a `(` just before `start`, string literals skipped.
func balanced(from start: String.Index, in text: String) -> String {
    var depth = 1
    var i = start
    var body = ""
    var inString = false
    var escaped = false
    while i < text.endIndex && depth > 0 {
        let c = text[i]
        if inString {
            body.append(c)
            if escaped { escaped = false }
            else if c == "\\" { escaped = true }
            else if c == "\"" { inString = false }
        } else if c == "\"" {
            inString = true
            body.append(c)
        } else if c == "(" {
            depth += 1
            body.append(c)
        } else if c == ")" {
            depth -= 1
            if depth > 0 { body.append(c) }
        } else {
            body.append(c)
        }
        i = text.index(after: i)
    }
    return body
}

// The top-level comma-separated arguments of a call's body.
func arguments(_ body: String) -> [String] {
    var parts: [String] = []
    var current = ""
    var depth = 0
    var inString = false
    var escaped = false
    for c in body {
        if inString {
            current.append(c)
            if escaped { escaped = false }
            else if c == "\\" { escaped = true }
            else if c == "\"" { inString = false }
        } else if c == "\"" {
            inString = true
            current.append(c)
        } else if "([{".contains(c) {
            depth += 1
            current.append(c)
        } else if ")]}".contains(c) {
            depth -= 1
            current.append(c)
        } else if c == "," && depth == 0 {
            parts.append(current)
            current = ""
        } else {
            current.append(c)
        }
    }
    if !current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { parts.append(current) }
    return parts
}

func argument(_ name: String, in args: [String]) -> String? {
    for arg in args {
        let text = arg.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix(name + ":") {
            return String(text.dropFirst(name.count + 1)).trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
    return nil
}

func oneLine(_ text: String) -> String {
    text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
}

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

// ToggleRow's own label, read from its struct body.
var labelExpression: String?
for file in files {
    let text = try String(contentsOfFile: dir + "/" + file, encoding: .utf8)
    guard let start = text.range(of: "struct ToggleRow")?.lowerBound else { continue }
    let block = String(text[start..<(text[start...].range(of: "\n}")?.upperBound ?? text.endIndex)])
    if let open = block.range(of: ".accessibilityLabel(") {
        labelExpression = oneLine(balanced(from: open.upperBound, in: block))
    }
}

if let label = labelExpression {
    if !label.contains("title") { failures.append("ToggleRow's accessibility label drops the title") }
    if !label.contains("detail") { failures.append("ToggleRow's accessibility label drops the detail; rows for different Macs announce the same") }
} else {
    failures.append("ToggleRow's accessibility label not found")
}

// No two call sites with one title and different details may announce the same label.
// A duplicate with the same title and the same detail is one row drawn in two branches that
// never show together (the photos row), so it needs no distinction.
let includesDetail = labelExpression?.contains("detail") ?? false
var announced: [String: Set<String>] = [:]
for file in files {
    let text = try String(contentsOfFile: dir + "/" + file, encoding: .utf8)
    for body in callArguments("ToggleRow", in: text) {
        let args = arguments(body)
        guard let title = argument("title", in: args) else { continue }
        let detail = argument("detail", in: args).map(oneLine) ?? ""
        let label = includesDetail ? oneLine(title) + " · " + detail : oneLine(title)
        announced[label, default: []].insert(detail)
    }
}
for (label, details) in announced.sorted(by: { $0.key < $1.key }) where details.count > 1 {
    failures.append("ToggleRow rows announce the same label \(label) with \(details.count) different details")
}

for failure in failures { print("FAIL \(failure)") }
print("\(toggles) Toggle calls, \(rows) ToggleRow calls, \(announced.count) ToggleRow labels, \(failures.count) unnamed")
exit(failures.isEmpty ? 0 : 1)
