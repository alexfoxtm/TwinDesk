#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# python3 ios/test/run-ui-hot-paths.py [--benchmark 063d108410be6c1360b105d70cfc0fc8caaa2a36]
"""Run the production search and Messages row helpers on macOS, without UIKit."""
import argparse
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def extract(file, start, end, revision=None):
    path = 'ios/TwinDesk/UI/' + file
    text = (subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
            if revision else (root / path).read_text())
    i = text.index(start)
    return text[i:text.index(end, i)]


source = 'import Foundation\n' + extract('RootView.swift', 'enum Page:', '    var icon:') + '}\n'
source += extract('SearchView.swift', '@MainActor final class SearchMatch', '// The search page:')
source += extract('PeerViews.swift', '@MainActor final class PeerThreadDates', 'struct PeerThreadView:')
if base:
    source += extract('SearchView.swift', 'enum SearchMatch', '// The search page:', base).replace(
        'enum SearchMatch', 'enum OriginalSearch')
    source += extract('PeerViews.swift', 'func when(', 'struct PeerThreadView:', base)

with tempfile.TemporaryDirectory(prefix='td-ui-') as folder:
    helpers = Path(folder) / 'Helpers.swift'
    helpers.write_text(source)
    exe = Path(folder) / 'ui'
    flags = ['-D', 'BENCHMARK'] if base else []
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', *flags, helpers,
                    'ios/TwinDesk/Core/SearchIndex.swift', 'ios/test/ui-hot-paths.swift',
                    '-o', exe], cwd=root, check=True)
    subprocess.run([exe], cwd=root, check=True)
