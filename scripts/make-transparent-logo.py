#!/usr/bin/env python3
"""Regenerate public/Ascent_Logo.png as a transparent-background RGBA.

The shipped logo's background is near-white (254) but baked into an RGB
PNG. This flood-fills near-white from the borders (interior artwork
whites are enclosed by saturated colours and survive), also holes
enclosed near-white components up to 200px (the "A" counter), feathers
the boundary by unmultiplying against the background colour, and writes
an RGBA PNG. The desktop-icon source (public/Ascent_Favicon.png) stays
opaque on purpose: .icns expects an opaque icon.

Usage: python3 scripts/make-transparent-logo.py [source] [dest]
Defaults: source = the current public logo is NOT reusable (already
transparent), so pass the original opaque export explicitly.
"""

import sys
from pathlib import Path

from PIL import Image

BG_MIN = 235  # traversable when every channel >= BG_MIN (bg is 254/255)
BG = 254.0
HOLE_MAX_PX = 200


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("public/Ascent_Logo.png")
    dest = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("public/Ascent_Logo.png")
    im = Image.open(src).convert("RGB")
    w, h = im.size
    px = im.load()

    def near_white(x: int, y: int) -> bool:
        r, g, b = px[x, y]
        return r >= BG_MIN and g >= BG_MIN and b >= BG_MIN

    label = bytearray(w * h)
    transparent = bytearray(w * h)
    comp = 0
    for sy in range(h):
        for sx in range(w):
            start = sy * w + sx
            if label[start] or not near_white(sx, sy):
                continue
            comp += 1
            stack = [(sx, sy)]
            label[start] = comp
            cells: list[tuple[int, int]] = []
            touches = False
            while stack:
                x, y = stack.pop()
                cells.append((x, y))
                if x in (0, w - 1) or y in (0, h - 1):
                    touches = True
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    j = ny * w + nx
                    if 0 <= nx < w and 0 <= ny < h and not label[j] and near_white(nx, ny):
                        label[j] = comp
                        stack.append((nx, ny))
            if touches or len(cells) <= HOLE_MAX_PX:
                for x, y in cells:
                    transparent[y * w + x] = 1

    out = Image.new("RGBA", (w, h))
    op = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if transparent[y * w + x]:
                op[x, y] = (255, 255, 255, 0)
                continue
            edge = any(
                0 <= nx < w and 0 <= ny < h and transparent[ny * w + nx]
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
            )
            if not edge:
                op[x, y] = (r, g, b, 255)
                continue
            a = max(0.0, min(1.0, (BG_MIN - min(r, g, b)) / (BG_MIN - 110)))
            if a >= 1.0:
                op[x, y] = (r, g, b, 255)
            elif a <= 0.0:
                op[x, y] = (255, 255, 255, 0)
            else:
                inv = 1 - a
                op[x, y] = (
                    *[max(0, min(255, round((c - BG * inv) / a))) for c in (r, g, b)],
                    round(a * 255),
                )
    out.save(dest, optimize=True)
    print(f"wrote {dest}")


if __name__ == "__main__":
    main()
