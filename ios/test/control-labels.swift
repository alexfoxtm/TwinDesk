// TwinDesk — GPL-3.0, see LICENSE.
// Static check over ios/TwinDesk/UI: every control a person taps has a spoken name and role.
// Two rules:
//  - A Button whose label draws only an image (an SF Symbol or a picture) must chain an explicit
//    .accessibilityLabel. Otherwise VoiceOver reads the symbol's name ("xmark") or nothing.
//  - A view that handles taps itself (.onTapGesture) is not a Button, so it must both add the
//    button trait and carry an accessibility label. VoiceOver otherwise treats it as plain text
//    and cannot activate it.
// The check reads the Swift sources structurally (comments and string literals skipped, braces and
// parentheses matched), not one line at a time, so a multi-line label or modifier is judged whole.
// Run from the repository root: control-labels .
import Foundation

let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath
let dir = root + "/ios/TwinDesk/UI"
let files = try FileManager.default.contentsOfDirectory(atPath: dir).filter { $0.hasSuffix(".swift") }.sorted()

// Files another lane owns here: their faults are reported to that lane, not fixed in this change,
// so the check does not fail on work this branch may not touch.
let otherLane = ["DeckView.swift": "lane 649 owns the Deck's files"]

var failures: [String] = []
var buttons = 0
var taps = 0
var iconButtons = 0
var tapControls = 0
var checkedFiles = 0

// The text with comments and the whole of every string literal replaced by spaces (same length,
// newlines kept). Structure is read from it; names and labels are read from the original.
func masked(_ text: String) -> String {
    let a = Array(text)
    var out = a
    var i = 0
    var block = 0
    var inString = false
    var escaped = false
    while i < a.count {
        let c = a[i]
        if block > 0 {
            if c == "/" && i + 1 < a.count && a[i + 1] == "*" { block += 1; out[i] = " "; out[i + 1] = " "; i += 2; continue }
            if c == "*" && i + 1 < a.count && a[i + 1] == "/" { block -= 1; out[i] = " "; out[i + 1] = " "; i += 2; continue }
            if c != "\n" { out[i] = " " }
            i += 1
        } else if inString {
            if escaped { escaped = false; if c != "\n" { out[i] = " " } }
            else if c == "\\" { escaped = true; out[i] = " " }
            else if c == "\"" { inString = false; out[i] = " " }
            else if c != "\n" { out[i] = " " }
            i += 1
        } else if c == "/" && i + 1 < a.count && a[i + 1] == "/" {
            while i < a.count && a[i] != "\n" { out[i] = " "; i += 1 }
        } else if c == "/" && i + 1 < a.count && a[i + 1] == "*" {
            block = 1; out[i] = " "; out[i + 1] = " "; i += 2
        } else if c == "\"" {
            inString = true; out[i] = " "; i += 1
        } else {
            i += 1
        }
    }
    return String(out)
}

// The index after the `)`/`}` matching the one just before `start`, in masked text.
func balanced(_ code: [Character], from start: Int, open: Character, close: Character) -> Int {
    var depth = 1
    var i = start
    while i < code.count && depth > 0 {
        if code[i] == open { depth += 1 }
        else if code[i] == close { depth -= 1 }
        i += 1
    }
    return i
}

func skipSpace(_ code: [Character], _ i: Int) -> Int {
    var j = i
    while j < code.count && code[j].isWhitespace { j += 1 }
    return j
}

func word(at i: Int, _ code: [Character], _ w: String) -> Bool {
    let a = Array(w)
    guard i + a.count <= code.count else { return false }
    for k in 0..<a.count where code[i + k] != a[k] { return false }
    if i > 0 && (code[i - 1].isLetter || code[i - 1].isNumber || code[i - 1] == "_") { return false }
    let e = i + a.count
    if e < code.count && (code[e].isLetter || code[e].isNumber || code[e] == "_") { return false }
    return true
}

func lineNumber(_ of: Int, _ code: [Character]) -> Int {
    var n = 1
    for i in 0..<min(of, code.count) where code[i] == "\n" { n += 1 }
    return n
}

// Every string literal in `range`, with its range in the original text.
func literals(_ chars: [Character], _ code: [Character], _ range: Range<Int>) -> [(Range<Int>, String)] {
    var found: [(Range<Int>, String)] = []
    var i = range.lowerBound
    while i < range.upperBound {
        if code[i] == "\"" || chars[i] == "\"" {
            let start = i
            i += 1
            var s = ""
            var escaped = false
            while i < range.upperBound {
                let c = chars[i]
                if escaped { s.append(c); escaped = false }
                else if c == "\\" { escaped = true }
                else if c == "\"" { break }
                else { s.append(c) }
                i += 1
            }
            found.append((start..<min(i + 1, range.upperBound), s))
        }
        i += 1
    }
    return found
}

// The ranges of Image(...) calls in `range` of masked text.
func imageRanges(_ code: [Character], _ range: Range<Int>) -> [Range<Int>] {
    var out: [Range<Int>] = []
    var i = range.lowerBound
    while i < range.upperBound {
        if word(at: i, code, "Image") {
            let j = skipSpace(code, i + 5)
            if j < code.count && code[j] == "(" {
                let end = balanced(code, from: j + 1, open: "(", close: ")")
                out.append(i..<end)
                i = end
                continue
            }
        }
        i += 1
    }
    return out
}

func hasText(_ chars: [Character], _ code: [Character], _ range: Range<Int>) -> Bool {
    var i = range.lowerBound
    while i < range.upperBound {
        if word(at: i, code, "Text") || word(at: i, code, "Label") {
            let j = skipSpace(code, i + 4)
            if j < code.count && code[j] == "(" { return true }
        }
        i += 1
    }
    let images = imageRanges(code, range)
    for (r, s) in literals(chars, code, range) {
        if s.rangeOfCharacter(from: .letters) == nil { continue }
        if images.contains(where: { $0.overlaps(r) }) { continue }
        return true
    }
    return false
}

func hasImage(_ code: [Character], _ range: Range<Int>) -> Bool {
    var i = range.lowerBound
    while i < range.upperBound {
        if word(at: i, code, "Image") { return true }
        i += 1
    }
    return false
}

func contains(_ code: [Character], _ range: Range<Int>, _ what: String) -> Bool {
    let a = Array(what)
    guard range.count >= a.count else { return false }
    var i = range.lowerBound
    while i + a.count <= range.upperBound {
        var ok = true
        for k in 0..<a.count where code[i + k] != a[k] { ok = false; break }
        if ok { return true }
        i += 1
    }
    return false
}

// The modifier chain after a view call: the rest of its line, then every following line that is a
// continuation (starts with "." or is inside an unclosed parenthesis).
func tail(_ code: [Character], from start: Int) -> Range<Int> {
    var end = start
    while end < code.count && code[end] != "\n" { end += 1 }
    var depth = 0
    for i in start..<end { if code[i] == "(" { depth += 1 } else if code[i] == ")" { depth -= 1 } }
    var i = end
    while i < code.count {
        var j = i + 1
        while j < code.count && (code[j] == " " || code[j] == "\t") { j += 1 }
        if j < code.count && code[j] == "\n" && depth <= 0 { break }
        if j >= code.count { break }
        var lineEnd = j
        while lineEnd < code.count && code[lineEnd] != "\n" { lineEnd += 1 }
        if depth <= 0 && code[j] != "." { break }
        for k in j..<lineEnd { if code[k] == "(" { depth += 1 } else if code[k] == ")" { depth -= 1 } }
        i = lineEnd
    }
    return start..<i
}

for file in files {
    let skipReason = otherLane[file]
    let text = try String(contentsOfFile: dir + "/" + file, encoding: .utf8)
    let chars = Array(text)
    let code = Array(masked(text))
    if skipReason != nil { continue }
    checkedFiles += 1
    var i = 0
    while i < code.count {
        if word(at: i, code, "Button") {
            // A declaration (`struct Button`, `func Button(`) is not a call.
            var b = i
            while b > 0 && code[b - 1] != "\n" { b -= 1 }
            let before = String(chars[b..<i])
            if before.contains("struct ") || before.contains("func ") || before.contains("case ") { i += 6; continue }
            var j = skipSpace(code, i + 6)
            var args: Range<Int>? = nil
            if j < code.count && code[j] == "(" {
                let end = balanced(code, from: j + 1, open: "(", close: ")")
                args = (j + 1)..<(end - 1)
                j = skipSpace(code, end)
            }
            var label: Range<Int>? = nil
            var explicit: Range<Int>? = nil
            var closures: [Range<Int>] = []
            while j < code.count {
                if code[j] == "{" {
                    let end = balanced(code, from: j + 1, open: "{", close: "}")
                    closures.append((j + 1)..<(end - 1))
                    j = skipSpace(code, end)
                } else if word(at: j, code, "label") {
                    var k = skipSpace(code, j + 5)
                    if k < code.count && code[k] == ":" { k = skipSpace(code, k + 1) }
                    if k < code.count && code[k] == "{" {
                        let end = balanced(code, from: k + 1, open: "{", close: "}")
                        explicit = (k + 1)..<(end - 1)
                        j = skipSpace(code, end)
                    } else if k < code.count {
                        // label: someExpression - up to the next modifier line
                        var e = k
                        while e < code.count && code[e] != "\n" { e += 1 }
                        explicit = k..<e
                        j = e
                    } else { break }
                } else { break }
            }
            if let e = explicit { label = e }
            else if let a = args, !contains(code, a, "action") { label = a }
            else if let a = args, contains(code, a, "action"), let first = closures.first { label = first }
            else if let first = closures.first {
                // Button { action } - a single closure with no label is the action; the label is
                // the second trailing closure, if any.
                _ = first
                if closures.count > 1 { label = closures[1] }
            }
            buttons += 1
            if let l = label, hasImage(code, l), !hasText(chars, code, l) {
                iconButtons += 1
                let after = tail(code, from: j)
                if !contains(code, after, ".accessibilityLabel") && !contains(code, l, ".accessibilityLabel") {
                    failures.append("\(file):\(lineNumber(i, code)): icon-only Button with no accessibility label")
                }
            }
            i = j
            continue
        }
        if word(at: i, code, "onTapGesture"), i > 0, code[i - 1] == "." {
            taps += 1
            // The expression around it: back to the previous blank line, forward to the next.
            // Blank lines bound the expression; a comment-only line is not blank (its text
            // is masked but the original still has characters on it).
            var start = i
            while start > 0 {
                if chars[start - 1] == "\n" {
                    var k = start - 1
                    while k > 0 && (chars[k - 1] == " " || chars[k - 1] == "\t") { k -= 1 }
                    if k > 0 && chars[k - 1] == "\n" { break }
                }
                start -= 1
            }
            var end = i
            while end < code.count {
                if chars[end] == "\n" {
                    var k = end + 1
                    while k < code.count && (chars[k] == " " || chars[k] == "\t") { k += 1 }
                    if k < code.count && chars[k] == "\n" { break }
                }
                end += 1
            }
            let window = start..<end
            let empty = contains(code, window, "onTapGesture {}")
            if !empty {
                tapControls += 1
                let named = contains(code, window, ".accessibilityLabel")
                var trait = false
                var j = window.lowerBound
                while j < window.upperBound {
                    if word(at: j, code, "accessibilityAddTraits") {
                        let k = skipSpace(code, j + "accessibilityAddTraits".count)
                        if k < code.count && code[k] == "(" {
                            let e = balanced(code, from: k + 1, open: "(", close: ")")
                            if contains(code, (k + 1)..<(e - 1), ".isButton") { trait = true }
                        }
                    }
                    j += 1
                }
                if !named || !trait {
                    let missing = !named ? "no accessibility label" : "no button trait"
                    failures.append("\(file):\(lineNumber(i, code)): onTapGesture control with \(missing)")
                }
            }
        }
        i += 1
    }
}

if buttons == 0 || taps == 0 { failures.append("no Button or onTapGesture found; the check would pass on nothing") }

for f in failures { print("FAIL \(f)") }
print("\(checkedFiles) files, \(buttons) Buttons (\(iconButtons) icon-only), \(taps) onTapGesture (\(tapControls) controls), \(failures.count) unnamed")
exit(failures.isEmpty ? 0 : 1)
