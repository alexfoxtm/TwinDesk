#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production BLE guard decisions without an iPhone: the real BleGuard.swift is compiled
# as it is. The fixture checks that a reverse invitation is accepted only for the saved computer
# while nothing is linked, and that a stale timeout cannot cancel a later connect attempt.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-ble-guard-', dir=scratch) as folder:
    work = Path(folder)
    executable = work / 'ble-guard'
    subprocess.run(['swiftc', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/BleGuard.swift'),
                    str(repo / 'ios/test/ble-guard.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
