# Draws a labelled pixel grid over a region of a photo, for reading an outline's points off it (see README.md).
# usage: python3 grid.py <image> <out.png> <x0> <y0> <x1> <y1> [view_width=1150] [step=50]
import sys
from PIL import Image, ImageDraw
path, out, x0, y0, x1, y1 = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7])
view_w = int(sys.argv[7]) if len(sys.argv) > 7 else 1150
step = int(sys.argv[8]) if len(sys.argv) > 8 else 50
im = Image.open(path).convert("RGB").crop((x0, y0, x1, y1))
s = view_w / im.size[0]
im = im.resize((view_w, round(im.size[1] * s)), Image.LANCZOS)
d = ImageDraw.Draw(im, "RGBA")
for x in range((x0 // step + 1) * step, x1, step):
    major = x % (step * 2) == 0
    d.line([((x - x0) * s, 0), ((x - x0) * s, im.size[1])], fill=(255, 0, 0, 150 if major else 70), width=1)
    if major: d.text(((x - x0) * s + 2, 2), str(x), fill=(255, 255, 0, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
for y in range((y0 // step + 1) * step, y1, step):
    major = y % (step * 2) == 0
    d.line([(0, (y - y0) * s), (im.size[0], (y - y0) * s)], fill=(0, 200, 255, 150 if major else 70), width=1)
    if major: d.text((2, (y - y0) * s + 2), str(y), fill=(255, 255, 0, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
im.save(out); print(out, im.size, "scale", round(s, 3))
