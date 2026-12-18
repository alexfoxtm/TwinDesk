#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production file share target filtering without an iPhone: the real
# FileShareTarget.swift is compiled as it is. The fixture checks that distinct eligible
# computer names are kept, trimmed and deduplicated, and that malformed, oversized or
# untrusted advertisements are refused.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-file-share-targets-', dir=scratch) as folder:
    work = Path(folder)
    executable = work / 'file-share-targets'
    subprocess.run(['swiftc', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/FileShareTarget.swift'),
                    str(repo / 'ios/test/file-share-targets.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
