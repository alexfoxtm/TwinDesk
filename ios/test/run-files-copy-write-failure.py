#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production Files.copy (incoming fast-file staging) without an iOS device. Files.swift
# imports UIKit and a Core, so only that one function is taken and wrapped in a bare Files type;
# disposable storage and a read-only handle supply the write failure.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Files.swift').read_text()
start = source.index('    private static func copy(_ from: URL, into: FileHandle)')
end_marker = '        return (h, n)\n    }\n'
end = source.index(end_marker, start) + len(end_marker)
test = (repo / 'ios/test/files-copy-write-failure.swift').read_text()
# Same file as the type, so the extension reaches its private copy.
wrapped = test + '\nenum Files {\n' + source[start:end] + '}\n'

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-files-copy-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'FilesCopy.swift').write_text(wrapped)
    executable = work / 'files-copy'
    subprocess.run(['swiftc', '-swift-version', '5', '-parse-as-library', str(work / 'FilesCopy.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
