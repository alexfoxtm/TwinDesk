#!/usr/bin/env python3
"""Run the Broadcast extension's completion/cancel fixture on macOS.

Builds the substituted ReplayKit module (ios/test/replaykit-stub.swift), then the fixture with the
production SampleHandler, and runs it. The fixture's exit code is the run's: 0 only when every
matrix cell holds. No screen capture, signing, install or device.
"""
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def run(cmd):
    print("+", " ".join(cmd))
    p = subprocess.run(cmd)
    if p.returncode != 0:
        print("exit:", p.returncode)
        sys.exit(p.returncode)


def main():
    work = tempfile.mkdtemp(prefix="twindesk-broadcast-")
    mod = os.path.join(work, "mod")
    os.makedirs(mod)
    run(["xcrun", "swiftc", "-emit-module", "-emit-library", "-module-name", "ReplayKit",
         os.path.join(ROOT, "ios/test/replaykit-stub.swift"),
         "-emit-module-path", os.path.join(mod, "ReplayKit.swiftmodule"),
         "-o", os.path.join(mod, "libReplayKit.dylib")])
    binary = os.path.join(work, "broadcast-session")
    run(["xcrun", "swiftc", "-swift-version", "5",
         "-I", mod, "-L", mod, "-lReplayKit",
         "-Xlinker", "-rpath", "-Xlinker", mod,
         "-o", binary,
         os.path.join(ROOT, "ios/Broadcast/SampleHandler.swift"),
         os.path.join(ROOT, "ios/test/broadcast-session.swift")])
    p = subprocess.run([binary])
    print("exit:", p.returncode)
    sys.exit(p.returncode)


if __name__ == "__main__":
    main()
