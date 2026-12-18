#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production Drop header and selection policy without an iPhone: the real
# DropPolicy.swift is compiled as it is. The fixture checks a valid relayed incoming item,
# explicit recipients and own history, and refuses a wrong recipient, a malformed origin,
# an invalid time and an unknown device choice.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-drop-policy-', dir=scratch) as folder:
    work = Path(folder)
    executable = work / 'drop-policy'
    subprocess.run(['swiftc', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/DropPolicy.swift'),
                    str(repo / 'ios/test/drop-policy.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
