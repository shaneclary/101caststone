# Cuts a mantel surround out of its catalogue photo for the wall preview (src/data/wall-pieces.ts).
# A rough outline (read off a gridded view) is refined with GrabCut inside a narrow band around it, the opening is
# removed, the result is straightened (4 corners of the frame -> a rectangle) and saved as a PNG with transparency.
# usage: python3 cutout.py <spec.json> ; the spec gives image, outer polygon, opening polygon, frame corners, out path.
import json, sys
import cv2, numpy as np

spec = json.load(open(sys.argv[1]))
img = cv2.imread(spec["image"], cv2.IMREAD_COLOR)
H, W = img.shape[:2]
band = spec.get("band", 9)

def poly_mask(points):
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points, np.float32)).astype(np.int32)], 255)
    return m

outer = poly_mask(spec["outer"])
holes = np.zeros((H, W), np.uint8)
for hole in spec.get("holes", []):
    holes |= poly_mask(hole)
shape = cv2.bitwise_and(outer, cv2.bitwise_not(holes))

k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * band + 1, 2 * band + 1))
sure_fg = cv2.erode(shape, k)
sure_bg = cv2.bitwise_not(cv2.dilate(shape, k))
mask = np.full((H, W), cv2.GC_PR_BGD, np.uint8)
mask[shape > 0] = cv2.GC_PR_FGD
mask[sure_fg > 0] = cv2.GC_FGD
mask[sure_bg > 0] = cv2.GC_BGD

# Work on the region of interest only.
ys, xs = np.where(cv2.dilate(shape, k) > 0)
pad = 4 * band
x0, x1, y0, y1 = max(xs.min() - pad, 0), min(xs.max() + pad, W), max(ys.min() - pad, 0), min(ys.max() + pad, H)
roi, roi_mask = img[y0:y1, x0:x1].copy(), mask[y0:y1, x0:x1].copy()
if spec.get("grabcut", True):
    cv2.grabCut(roi, roi_mask, None, np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64), 6, cv2.GC_INIT_WITH_MASK)
fg = np.where((roi_mask == cv2.GC_FGD) | (roi_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
# Tidy: drop specks, close pinholes, keep the largest piece.
small = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
fg = cv2.morphologyEx(cv2.morphologyEx(fg, cv2.MORPH_OPEN, small), cv2.MORPH_CLOSE, small)
count, labels, stats, _ = cv2.connectedComponentsWithStats(fg)
if count > 2:
    keep = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    fg = np.where(labels == keep, 255, 0).astype(np.uint8)
alpha_full = np.zeros((H, W), np.uint8)
alpha_full[y0:y1, x0:x1] = fg
changed = int(np.count_nonzero((alpha_full > 0) != (shape > 0)))
print(f"refined outline differs from the rough one on {changed} px ({100 * changed / max(np.count_nonzero(shape), 1):.1f}% of its area)")

rgba = np.dstack([img, alpha_full])
# Straighten: the frame's four outer corners become a rectangle.
tl, tr, br, bl = [np.array(p, np.float32) for p in spec["frame"]]
fw = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
fh = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2
scale = spec.get("scale", 1.0)
margin = np.array(spec.get("margin", [0.25, 0.35, 0.25, 0.12]))  # left, top, right, bottom, as shares of the frame
ox, oy = margin[0] * fw * scale, margin[1] * fh * scale
dst = np.array([[ox, oy], [ox + fw * scale, oy], [ox + fw * scale, oy + fh * scale], [ox, oy + fh * scale]], np.float32)
M = cv2.getPerspectiveTransform(np.array([tl, tr, br, bl]), dst)
out_w, out_h = int(ox + fw * scale * (1 + margin[2])), int(oy + fh * scale * (1 + margin[3]))
warped = cv2.warpPerspective(rgba, M, (out_w, out_h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
a = np.ascontiguousarray(warped[:, :, 3])
# Flat feet and a straight shelf top: legs end on the frame's bottom line, nothing rises above the shelf's top line.
if spec.get("clip_bottom", True):
    a[int(round(dst[2][1])):, :] = 0
if "top" in spec:
    top = cv2.perspectiveTransform(np.array([spec["top"]], np.float32), M)[0]
    a[: int(round(float(top[:, 1].mean()))), :] = 0
for clear in spec.get("clear", []):  # regions known to be background, in photo coordinates
    region = cv2.perspectiveTransform(np.array([clear], np.float32), M)[0]
    cv2.fillPoly(a, [np.round(region).astype(np.int32)], 0)
shrink = spec.get("shrink", 2)
if shrink:
    a = cv2.erode(a, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * shrink + 1, 2 * shrink + 1)))
a = cv2.GaussianBlur(a, (0, 0), spec.get("feather", 1.0))
a = np.clip((a.astype(np.float32) - 30) * (255 / (255 - 60)), 0, 255).astype(np.uint8)  # tighten the soft edge
warped[:, :, 3] = a
ys, xs = np.where(a > 8)
bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
cut = warped[by0:by1, bx0:bx1]
cv2.imwrite(spec["out"], cut, [cv2.IMWRITE_PNG_COMPRESSION, 9])
frame_rect = [float(dst[0][0] - bx0), float(dst[0][1] - by0), float(dst[2][0] - bx0), float(dst[2][1] - by0)]
print(json.dumps({"out": spec["out"], "size": [int(cut.shape[1]), int(cut.shape[0])], "frame_rect": [round(v, 1) for v in frame_rect]}))
# A preview on a loud background, to judge the edge.
bg = np.zeros_like(cut[:, :, :3]); bg[:] = (200, 40, 200)
al = cut[:, :, 3:4].astype(np.float32) / 255
prev = (cut[:, :, :3].astype(np.float32) * al + bg.astype(np.float32) * (1 - al)).astype(np.uint8)
view = spec.get("preview_width", 1100)
prev = cv2.resize(prev, (view, round(prev.shape[0] * view / prev.shape[1])), interpolation=cv2.INTER_AREA)
cv2.imwrite(spec["out"].replace(".png", "-preview.jpg"), prev, [cv2.IMWRITE_JPEG_QUALITY, 88])
