#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production Job admission and failure block (Fx2.swift) without a device or network:
# Fx2RangeGate and the Job members from stop() through admit() are taken verbatim, wrapped in a
# stand-in Job with the same stored properties, and driven with disposable queues, connections and
# a real staging file.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Fx2.swift').read_text()

gate_start = source.index('final class Fx2RangeGate {')
gate_marker = '\n}\n\nenum Fx2 {'
gate_end = source.index(gate_marker, gate_start) + len('\n}\n')
gate = source[gate_start:gate_end]

job_start = source.index('        // The stop for a GET')
job_end = source.index('        private func open(_ r: Range)', job_start)
job = source[job_start:job_end]

test = (repo / 'ios/test/fx2-job-admit.swift').read_text()
for marker, body in (('// __FX2_RANGE_GATE__', gate), ('// __JOB_MEMBERS__', job)):
    if marker not in test:
        raise SystemExit('marker missing: ' + marker)
    test = test.replace(marker, body)

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-fx2-admit-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Fx2JobAdmit.swift').write_text(test)
    executable = work / 'fx2-job-admit'
    subprocess.run(['swiftc', '-swift-version', '5', '-parse-as-library', str(work / 'Fx2JobAdmit.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
