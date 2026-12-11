# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Run with python3 shared/icon/test-make-tray.py using the generator's Pillow dependency.
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image


def main():
    with tempfile.TemporaryDirectory(prefix="twindesk-tray-") as directory:
        root = Path(directory)
        art = root / "shared" / "icon"
        art.mkdir(parents=True)
        generator = art / "make-tray.py"
        shutil.copyfile(Path(__file__).with_name(generator.name), generator)

        subprocess.run([sys.executable, generator], env={**os.environ, "PREVIEW": "1"}, check=True)
        for host in ("windows", "linux"):
            assert not (root / host).exists(), f"tray generator recreated the retired {host} tree"
        assert {p.name for p in art.glob("*.png")} == {
            "trayTemplate.png", "trayTemplate@2x.png", "tray-preview.png",
        }
        for name, size in (("trayTemplate.png", 18), ("trayTemplate@2x.png", 36)):
            with Image.open(art / name) as tray:
                assert tray.size == (size, size) and tray.mode == "RGBA"
                assert tray.getchannel("A").getextrema() == (0, 255)
        print("tray artwork: Mac templates and preview only")


if __name__ == "__main__":
    main()
