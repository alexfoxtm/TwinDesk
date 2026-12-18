#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the share extension's staging and ending logic without an iPhone: the real
# ShareSession.swift is compiled as it is. The fixture supplies disposable directories and checks
# that one completion, cancel or timeout ends a session, and that a late callback writes or cleans
# nothing of a newer session's.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-share-session-', dir=scratch) as folder:
    work = Path(folder)
    executable = work / 'share-session'
    subprocess.run(['swiftc', '-swift-version', '5',
                    str(repo / 'ios/Share/ShareSession.swift'),
                    str(repo / 'ios/test/share-session.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
