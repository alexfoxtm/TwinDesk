#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production iOS update source without an iOS device. Only UIKit is replaced
# (Updates opens a URL through it); GitHub is never reached: the fixture checks the
# version, build-tag, download and link rules directly.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Updates.swift').read_text()
source = source.replace('import UIKit\n', '')
scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-updates-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Updates.swift').write_text(source)
    executable = work / 'updates-fork'
    subprocess.run(['xcrun', 'swiftc', '-swift-version', '5',
                    str(work / 'Updates.swift'), str(repo / 'ios/test/updates-fork.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
