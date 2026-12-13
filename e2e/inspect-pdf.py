"""Inspect Chromium's PDF from stdin without creating a file."""

import json
import sys

import pymupdf


with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as pdf:
    print(json.dumps([
        {
            "width": page.mediabox.width,
            "height": page.mediabox.height,
            "images": len(page.get_image_info()),
            "hasText": bool(page.get_text().strip()),
            "white": min(page.get_pixmap(matrix=pymupdf.Matrix(.1, .1), colorspace=pymupdf.csGRAY).samples) == 255,
        }
        for page in pdf
    ]))
