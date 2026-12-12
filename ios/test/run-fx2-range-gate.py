#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production Fx2RangeGate (one fx2 range's file writer) without a device or network:
# Fx2.swift's class is taken verbatim and driven with real concurrent writes on a serial queue.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Fx2.swift').read_text()
start = source.index('final class Fx2RangeGate {')
end_marker = '\n}\n\nenum Fx2 {'
end = source.index(end_marker, start) + len('\n}\n')
body = source[start:end]
test = (repo / 'ios/test/fx2-range-gate.swift').read_text()
wrapped = test + '\n' + body

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-fx2-gate-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Fx2RangeGate.swift').write_text(wrapped)
    executable = work / 'fx2-range-gate'
    subprocess.run(['swiftc', '-swift-version', '5', '-parse-as-library', str(work / 'Fx2RangeGate.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
