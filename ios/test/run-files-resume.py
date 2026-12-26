#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production Fx2 resume helpers without an iPhone: the real Proto.swift and Fx2.swift are
# compiled as they are. The fixture supplies Link (it never connects) and checks a resumed send
# starts after the checked ranges, a resumed receive is written at the answered offset, and
# anything that does not check out starts at 0.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-files-resume-', dir=scratch) as folder:
    work = Path(folder)
    executable = work / 'files-resume'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/Proto.swift'),
                    str(repo / 'ios/TwinDesk/Core/Fx2.swift'),
                    str(repo / 'ios/test/files-resume.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
