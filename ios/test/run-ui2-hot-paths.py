#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift row checks. Add --benchmark be8d44a939be for paired thread CPU medians."""
import argparse
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def read(file, revision=None):
    path = 'ios/TwinDesk/UI/' + file
    if revision:
        return subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
    return (root / path).read_text()


def part(source, first, last):
    start = source.index(first)
    return source[start:source.index(last, start)]


def line(source, first):
    return part(source, first, '\n')


def rows(name, revision=None):
    tiles = read('Tiles.swift', revision)
    deck = read('DeckView.swift', revision)
    bar = part(deck, 'private func bar(_ c:', '// One app in the picker')
    index = line(tiles, 'var byId:') if revision else line(tiles, 'let byId =')
    showing = '' if revision else line(bar, 'let showing =')
    apps = part(bar, 'ForEach(', '.indices').split('(')[1]
    selected = '' if revision else line(bar, 'let selectedID =')
    history = read('HistoryView.swift', revision)
    # Freeze only the clock. Keep Foundation's real locale, calendar and time zone.
    dates = part(history, 'private func ago(', '\n}') if revision else ''
    return f'''
@MainActor struct {name} {{
    let defs: [TileDef], layout: TileLayout, editing: Bool
    let apps: [JSON], front: Int64, pref: [String: Int64]
    func tiles() -> [String] {{
        {index}
        {part(tiles, 'let auto =', '        VStack')}
        return shown.compactMap {{ byId[$0.id]?.label }}
    }}
    {line(deck, 'var showing: [JSON]')}
    func visible() -> [String] {{
        let c = self
        {showing}
        var names = [String]()
        names.reserveCapacity({apps}.count)
        for i in {apps}.indices {{ names.append({apps}[i].str("key")) }}
        return names
    }}
    {part(deck, 'private func windowOf(', '    private func same(')}
    func chips(_ one: JSON) -> [Bool] {{
        let c = self
        let windows = one["windows"] as! [JSON]
        {selected}
        return windows.map {{ x in
            {line(bar, 'let on = x.int64')}
            return on
        }}
    }}
    {dates.replace('relativeTo: Date()', 'relativeTo: now')}
    func history(_ stamps: [Double]) -> [String] {{
        {'' if revision else line(history, 'let dates = HistoryDates()')}
        return stamps.map {{ {'' if revision else 'dates.'}ago($0) }}
    }}
}}
'''


tiles = read('Tiles.swift')
swift = '''import SwiftUI
let now = Date(timeIntervalSince1970: 1741539600)
''' + part(tiles, 'struct TileItem:', '    static let key') + '}\n'
swift += part(tiles, 'struct TileDef {', 'struct TilesCard:') + rows('New')
swift += part(read('HistoryView.swift'), '@MainActor private final class HistoryDates',
              '// The History card').replace('relativeTo: Date()', 'relativeTo: now')
if base:
    swift += rows('Old', base)
swift += r'''
func tile(_ id: String, _ label: String, _ has: Bool = true) -> TileDef {
    TileDef(id: id, label: label, symbol: "star", color: .blue, has: has) {}
}

@main @MainActor struct Check {
    static func main() {
        let empty = New(defs: [], layout: TileLayout(rows: 1, items: []), editing: false, apps: [], front: 0, pref: [:])
        precondition(empty.tiles().isEmpty && empty.visible().isEmpty && empty.history([]).isEmpty)
        let defs = [tile("auto.save", "Save"), tile("é", "👩🏽‍💻"), tile("e\u{301}", "second"), tile("off", "مخفي", false)]
        let layout = TileLayout(rows: 2, items: ["off", "missing", "é"].map { TileItem(id: $0, size: "s") })
        let apps: [JSON] = [["key":"東京"], ["key":"hidden", "min":true], ["key":"", "min":false], ["key":"東京"]]
        let one: JSON = ["key":"東京", "windows":[["wid":1, "min":true], ["wid":2], ["wid":3]]]
        for edit in [false, true] {
            let view = New(defs: defs, layout: layout, editing: edit, apps: apps, front: 3, pref: edit ? ["東京":1] : [:])
            precondition(view.tiles() == [edit ? "مخفي" : "Save", "👩🏽‍💻"])
            precondition(view.visible() == ["東京", "", "東京"])
            precondition(view.chips(one) == [edit, false, !edit])
        }
        precondition(empty.chips(one) == [false, true, false])
        let stamps = [-86400.0, 0, 1, 59, 60, 3600, 82800, 86400, 604800, 31536000].map { now.timeIntervalSince1970 - $0 }
        // At this instant 23 hours crosses the spring DST change in New York only.
        let live = HistoryDates()
        var boundaries = Set<String>()
        for zone in ["America/New_York", "Asia/Kathmandu", "UTC"] {
            NSTimeZone.default = TimeZone(identifier: zone)!
            let expected = stamps.map { at in
                let f = RelativeDateTimeFormatter()
                f.unitsStyle = .short
                return f.localizedString(for: Date(timeIntervalSince1970: at), relativeTo: now)
            }
            precondition(empty.history(stamps).map { Array($0.utf8) } == expected.map { Array($0.utf8) })
            precondition(stamps.map(live.ago) == expected)
            boundaries.insert(live.ago(now.timeIntervalSince1970 - 82800))
        }
        precondition(boundaries.count == 2)
        precondition(Locale.current.identifier.hasPrefix(CommandLine.arguments[2]))
        print("PASS tiles, apps, window choices and history in three time zones", Locale.current.identifier)
        #if BENCHMARK
        let actions = (0..<28).map { tile("tile.\($0)", "Action \($0)") }
        let grid = TileLayout(rows: 2, items: actions.prefix(12).map { TileItem(id: $0.id, size: "s") })
        let running: [JSON] = (0..<24).map { ["key":"App \($0)", "min":$0 % 4 == 0] }
        let selected: JSON = ["key":"App 1", "windows":(1...12).map { ["wid":$0] }]
        let times = (0..<40).map { now.timeIntervalSince1970 - Double($0 * 3900) }
        let old = Old(defs: actions, layout: grid, editing: false, apps: running, front: 11, pref: [:])
        let new = New(defs: actions, layout: grid, editing: false, apps: running, front: 11, pref: [:])
        compare("Tiles 28 defs / 12 actions", 100, old.tiles, new.tiles)
        compare("Deck 24 apps / 18 visible", 100, old.visible, new.visible)
        compare("Deck 12 window chips", 100, { old.chips(selected) }, { new.chips(selected) })
        compare("History 40 dates", 5, { old.history(times) }, { new.history(times) })
        #endif
    }

    static func compare<T: Equatable>(_ label: String, _ count: Int, _ before: () -> T, _ after: () -> T) {
        func timed(_ run: () -> T) -> (Double, [T]) {
            let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
            let result = (0..<count).map { _ in run() }
            return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
        }
        var old = [Double](), new = [Double]()
        for i in 0...11 {
            autoreleasepool {
                let a: (Double, [T]), b: (Double, [T])
                if i % 2 == 0 { a = timed(before); b = timed(after) }
                else { b = timed(after); a = timed(before) }
                precondition(a.1 == b.1)
                if i > 0 { old.append(a.0); new.append(b.0) }
            }
        }
        let a = old.sorted()[5], b = new.sorted()[5]
        print(label, count, String(format: "renders median CPU ms %.3f -> %.3f (%.2fx)", a, b, a / b),
              zip(old, new).filter { $0 > $1 }.count, "wins of 11")
    }
}
'''

with tempfile.TemporaryDirectory(prefix='td-ui2-') as folder:
    source = Path(folder) / 'Rows.swift'
    exe = Path(folder) / 'ui2'
    source.write_text(swift)
    flags = ['-D', 'BENCHMARK'] if base else []
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors', *flags,
                    root / 'ios/TwinDesk/Core/Proto.swift', source, '-o', exe], check=True)
    for locale in ['en_US', 'de_DE', 'ar_EG']:
        subprocess.run([exe, '-AppleLocale', locale, '-AppleLanguages', '(' + locale[:2] + ')'], check=True)
