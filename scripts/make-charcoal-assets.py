# Turns the artist's drawings of Lilith into everything the app draws her with:
#   src/renderer/src/assets/expressions.png   her 28 expressions from the expression sheet
#                                             (art/lilith-expressions.jpeg), lined up, as
#                                             charcoal darkness in a 4 x 7 atlas
#   src/renderer/src/assets/paper-grain.png   a seamless swatch of the sheet's grain
#   resources/icon.png, build/icon.icns       the app icon: her eye behind the crossed strokes,
#                                             from the photo of the drawing (art/lilith-charcoal-2.jpeg)
#   resources/trayTemplate(@2x).png           the menu bar eye
# Usage: npm run icons   (needs Python 3 with numpy, opencv-python and Pillow)
import sys, os, subprocess, tempfile
import numpy as np, cv2
from PIL import Image, ImageOps, ImageDraw, ImageFilter
srcs = sys.argv[1:2] or ['art/lilith-charcoal-2.jpeg']
sheet_src = sys.argv[2] if len(sys.argv) > 2 else 'art/lilith-expressions.jpeg'
outdir = 'src/renderer/src/assets'
WORK = 1800                            # working width in pixels
f = WORK / 1200.0                      # pixels per unit of the 1200-wide frame
S = 1.25                               # texture pixels per frame unit

def load(path):
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGB')
    im = im.resize((WORK, round(im.size[1] * WORK / im.size[0])), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255.0

def ink_of(rgb):
    """How dark the charcoal is (0 paper .. 1 black), with the photo's uneven light removed."""
    L = rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    H, W = L.shape
    small = cv2.resize(L, (W // 8, H // 8), interpolation=cv2.INTER_AREA)
    bg = cv2.morphologyEx(small, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    bg = cv2.resize(cv2.GaussianBlur(bg, (0, 0), 10), (W, H), interpolation=cv2.INTER_LINEAR)
    ink = np.clip(1.0 - L / np.maximum(bg, 1e-3), 0, 1)
    return np.clip((ink - 0.02) / 0.8, 0, 1) ** 0.85, L

ink, L = ink_of(load(srcs[0]))

# ---------- her expressions: the 28 drawings on the artist's expression sheet ----------
# The sheet (art/lilith-expressions.jpeg) is a 4 x 7 grid of the same drawing with the eyes
# and brows changed. Each drawing is lined up on the first one by the strokes they share,
# cut to the part every drawing has, and stored as charcoal darkness in one atlas, in the
# sheet's order (see EXPRESSIONS in src/renderer/src/stage/expressions.ts).
SHEET_ROWS = [(0, 395), (430, 772), (815, 1072), (1110, 1368), (1408, 1662), (1705, 1952), (2000, 2242)]
SHEET_COLS = [(14, 448), (458, 862), (868, 1272), (1278, 1716)]
sheet = cv2.imread(sheet_src, cv2.IMREAD_GRAYSCALE)
assert sheet is not None and sheet.shape == (2304, 1728), f'{sheet_src}: expected the 1728 x 2304 expression sheet'
cells = [(c, r) for r in SHEET_ROWS for c in SHEET_COLS]
(rx0, rx1), (ry0, ry1) = cells[0]
ref = sheet[ry0:ry1, rx0:rx1]
orb = cv2.ORB_create(10000)
kr, dr = orb.detectAndCompute(ref, None)
lined, covered = [], []
for i, ((x0, x1), (y0, y1)) in enumerate(cells):
    cell = sheet[y0:y1, x0:x1]
    body = (cv2.GaussianBlur(cell, (0, 0), 3) < 238).astype(np.uint8)   # the drawing, not the white margin
    ys, xs = np.where(body)
    inside = np.zeros_like(cell)
    inside[ys.min() + 6:ys.max() - 6, xs.min() + 6:xs.max() - 6] = 1
    Hm = np.eye(3)
    if i:
        k, d = orb.detectAndCompute(cell, None)
        m = sorted(cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(d, dr), key=lambda m: m.distance)[:800]
        Hm, inl = cv2.findHomography(np.float32([k[x.queryIdx].pt for x in m]), np.float32([kr[x.trainIdx].pt for x in m]), cv2.RANSAC, 3.0)
        scale = np.sqrt(abs(np.linalg.det(Hm[:2, :2])))
        assert inl.sum() > 60 and 0.85 < scale < 1.15 and abs(Hm[2, 0]) + abs(Hm[2, 1]) < 1e-3, f'expression {i}: could not line it up'
    size = (ref.shape[1], ref.shape[0])
    lined.append(cv2.warpPerspective(cell, Hm, size, flags=cv2.INTER_CUBIC, borderValue=255))
    covered.append(cv2.warpPerspective(inside, Hm, size, flags=cv2.INTER_NEAREST, borderValue=0))
common = np.logical_and.reduce(covered)
ys, xs = np.where(common)
y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
while not common[y0:y1, x0:x1].all():      # shrink the worst edge until every drawing covers the box
    edges = [(common[y0, x0:x1].mean(), 0), (common[y1 - 1, x0:x1].mean(), 1), (common[y0:y1, x0].mean(), 2), (common[y0:y1, x1 - 1].mean(), 3)]
    side = min(edges)[1]
    y0, y1, x0, x1 = y0 + (side == 0), y1 - (side == 1), x0 + (side == 2), x1 - (side == 3)
cw, ch = x1 - x0, y1 - y0
atlas = np.zeros((ch * 7, cw * 4), np.uint8)
for i, im in enumerate(lined):
    g = im[y0:y1, x0:x1].astype(np.float32) / 255
    white = np.percentile(g, 97)                          # each drawing's own paper, so none flashes lighter
    e = np.clip((1.0 - g / white - 0.02) / 0.85, 0, 1) ** 0.85
    r, c = divmod(i, 4)
    atlas[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] = (e * 255).astype(np.uint8)
cv2.imwrite(f'{outdir}/expressions.png', atlas, [cv2.IMWRITE_PNG_COMPRESSION, 9])
print(f'expressions: 28 drawings, {cw} x {ch} each (aspect {cw / ch:.4f})')

# Paper grain: a clean patch, flattened and made seamless by cross-fading a half-shifted copy.
px0, py0, ps = 40, 1180, 360
patch = L[int(py0 * f):int((py0 + ps) * f), int(px0 * f):int((px0 + ps) * f)]
patch = patch / cv2.GaussianBlur(patch, (0, 0), 9)
n = 512
patch = cv2.resize(patch, (n, n), interpolation=cv2.INTER_AREA)
shift = np.roll(np.roll(patch, n // 2, 0), n // 2, 1)
yy, xx = np.mgrid[0:n, 0:n] / (n - 1)
w = np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy)) * 2
w = np.clip(w * 3, 0, 1)
tile = patch * w + shift * (1 - w)
tile = (tile - tile.mean()) / (tile.std() + 1e-6)
grain = np.clip(0.5 + tile * 0.11, 0, 1)
cv2.imwrite(f'{outdir}/paper-grain.png', (grain * 255).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])

# ---------- app icon: her eye on your right, behind the crossed strokes, as drawn ----------
def levels(x):
    """Ink 0..1 to the app's paper and charcoal."""
    paper_c, coal = np.array([0xde, 0xd9, 0xd4]) / 255, np.array([0x12, 0x11, 0x12]) / 255
    return paper_c[None, None, :] * (1 - x[..., None]) + coal[None, None, :] * x[..., None]

cx, cy, half = 800, 720, 290
eye = ink[int((cy - half) * f):int((cy + half) * f), int((cx - half) * f):int((cx + half) * f)]
eye = cv2.resize(eye, (824, 824), interpolation=cv2.INTER_AREA)
grain = cv2.imread(f'{outdir}/paper-grain.png', 0).astype(np.float32) / 255
g = np.tile(grain, (2, 2))[:824, :824]
tile = levels(np.clip(eye * 1.05, 0, 1)) * (0.96 + 0.08 * g[..., None])
tile = Image.fromarray((np.clip(tile, 0, 1) * 255).astype(np.uint8)).convert('RGBA')
mask = Image.new('L', (824, 824), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, 823, 823), radius=185, fill=255)
icon = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
shadow = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
shadow.paste((0, 0, 0, 115), (100, 110), mask)
icon.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(14)))
tile.putalpha(mask)
icon.alpha_composite(tile, (100, 100))
icon.save('resources/icon.png')
with tempfile.TemporaryDirectory() as tmp:
    iconset = os.path.join(tmp, 'icon.iconset')
    os.mkdir(iconset)
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            name = f'icon_{size}x{size}' + ('@2x' if scale == 2 else '') + '.png'
            icon.resize((size * scale, size * scale), Image.LANCZOS).save(os.path.join(iconset, name))
    os.makedirs('build', exist_ok=True)
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', 'build/icon.icns'], check=True)

# ---------- menu bar: an eye with heavy lashes (black on clear; macOS tints it) ----------
for size, name in ((18, 'trayTemplate.png'), (36, 'trayTemplate@2x.png')):
    k = 16  # draw large, then shrink, for clean edges
    S = size * k
    u = S / 18
    im = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(im)
    # Almond: upper and lower lid arcs.
    d.arc((1.5 * u, 4.5 * u, 16.5 * u, 19.5 * u), 200, 340, fill=255, width=int(1.6 * u))
    d.arc((1.5 * u, -1.0 * u, 16.5 * u, 14.0 * u), 30, 150, fill=255, width=int(1.1 * u))
    # Iris and pupil.
    d.ellipse((6.4 * u, 6.9 * u, 11.6 * u, 12.1 * u), fill=255)
    d.ellipse((7.4 * u, 7.7 * u, 8.6 * u, 8.9 * u), fill=0)
    # Lashes as in the drawing: short heavy bars over the lid.
    for i, (x0, y0, x1, y1) in enumerate(((2.6, 4.9, 5.6, 3.4), (6.8, 2.9, 10.0, 2.3), (11.2, 2.4, 14.6, 3.0))):
        d.line((x0 * u, y0 * u, x1 * u, y1 * u), fill=255, width=int(1.3 * u))
    a = im.resize((size, size), Image.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.putalpha(a)
    out.save(f'resources/{name}')
print('charcoal assets, icons and tray icons written')
