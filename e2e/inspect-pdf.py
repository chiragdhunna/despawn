"""Inspect a printed PDF from stdin without creating a file. --red also measures the red area."""

import json
import sys

import pymupdf

DPI = 150


def red_mm(page):
    """Width and height in millimetres of the bounding box of strongly red pixels."""
    pix = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csRGB)
    data, xs, ys = pix.samples, [], []
    for y in range(pix.height):
        row = data[y * pix.stride : y * pix.stride + pix.width * 3]
        hits = [x for x in range(pix.width) if row[x * 3] > 150 and row[x * 3 + 1] < 110 and row[x * 3 + 2] < 110]
        if hits:
            xs += (hits[0], hits[-1])
            ys.append(y)
    if not ys:
        return None
    return [(max(v) - min(v) + 1) * 25.4 / DPI for v in (xs, ys)]


with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as pdf:
    print(json.dumps([
        {
            "width": page.mediabox.width,
            "height": page.mediabox.height,
            "images": len(page.get_image_info()),
            "hasText": bool(page.get_text().strip()),
            "white": min(page.get_pixmap(matrix=pymupdf.Matrix(.1, .1), colorspace=pymupdf.csGRAY).samples) == 255,
            **({"redMm": red_mm(page)} if "--red" in sys.argv else {}),
        }
        for page in pdf
    ]))
