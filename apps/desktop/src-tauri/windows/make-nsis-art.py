"""Build the NSIS sidebar (164x314) and header (150x57) bitmaps (spec 7.2)
from the app icon, on the Otter background #FAFAF7. Re-run after the icon
master changes:
  python3 -m venv /tmp/so-art && /tmp/so-art/bin/pip install pillow==11.3.0
  /tmp/so-art/bin/python -I make-nsis-art.py ../icons/icon.png
"""

import sys
from pathlib import Path

from PIL import Image

BACKGROUND = (0xFA, 0xFA, 0xF7)
HERE = Path(__file__).resolve().parent


def place(
    icon: Image.Image, size: tuple[int, int], box: int, at: tuple[int, int]
) -> Image.Image:
    canvas = Image.new("RGB", size, BACKGROUND)
    mark = icon.convert("RGBA").resize((box, box), Image.LANCZOS)
    canvas.paste(mark, at, mark)
    return canvas


def main() -> None:
    icon = Image.open(sys.argv[1])
    # NSIS wants 24-bit BMPs.
    place(icon, (164, 314), 112, (26, 40)).save(HERE / "nsis-sidebar.bmp", format="BMP")
    place(icon, (150, 57), 45, (99, 6)).save(HERE / "nsis-header.bmp", format="BMP")


if __name__ == "__main__":
    main()
