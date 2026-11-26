"""Regenerate with `python3 scripts/gen_rl_ui_kit.py` (needs Pillow). Generates Iron Protocol pixel UI kit from the native StageScore.png palette.

Outputs into public/assets/sprites/rl/ (all consumed by ui/styles.ts):
  frame_<tone>.png      thick 9-slice panel border (StageScore bevel, 16px slice)
  card_<tone>.png       thin 9-slice card border (8px slice)
  well_<tone>.png       icon-well / map-node border (5px slice)
  btn[_hot|_gold|_off|_red].png   pixel button 9-slice (4px slice)
  pip_s_<kind>.png      5x9 hull / shield / empty capsules
  dither.png            2x2 black checker (50% darken)
  coin.png              8x8 gold coin
  bar.png               native orange-yellow divider (cropped from StageScore.png)
  arrow_down.png        7x4 select arrow (main menu screens, src/style.css)
"""
import colorsys
import math
import os

from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(ROOT, '..'))
OUT = os.path.join(REPO, 'public', 'assets', 'sprites', 'rl')
os.makedirs(OUT, exist_ok=True)

SRC = Image.open(os.path.join(REPO, 'public', 'assets', 'sprites', 'StageScore.png')).convert('RGBA')

# Exact bevel profile sampled from StageScore.png (outer -> inner)
THICK = [(56, 43, 14), (99, 77, 25), (154, 120, 39), (197, 153, 49), (227, 176, 57), (242, 188, 61),
         (242, 188, 62), (228, 178, 62), (201, 158, 59), (168, 135, 59), (131, 109, 58), (108, 94, 59)]
THIN = [(99, 77, 25), (197, 153, 49), (242, 188, 62), (228, 178, 62), (168, 135, 59), (108, 94, 59)]
BTN = [(56, 43, 14), (242, 188, 62), (131, 109, 58)]
WELL = [(56, 43, 14), (227, 176, 57), (154, 120, 39), (56, 43, 14)]

TONES = {
    'gold': None,
    'silver': (0.0, 0.04, 1.02),
    'blue': (0.56, 0.75, 1.0),
    'red': (0.99, 0.80, 1.0),
    'jade': (0.22, 0.65, 1.0),
    'hot': (0.15, 0.30, 1.18),
    'lav': (0.80, 0.55, 1.08),
}


def tone(rgb, t):
    if t is None:
        return rgb
    h, s, v = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
    nh, sat_mul, v_mul = t
    r, g, b = colorsys.hsv_to_rgb(nh, min(1, s * sat_mul), min(1, v * v_mul))
    return (round(r * 255), round(g * 255), round(b * 255))


def rounded_frame(profile, radius, mid, interior, t, gap=1):
    """Build a 9-slice image: size = 2*radius + mid (mid px repeat region)."""
    size = radius * 2 + mid
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    px = img.load()
    n = len(profile)
    for y in range(size):
        for x in range(size):
            cx, cy = x + 0.5, y + 0.5
            # distance from outer rounded-rect boundary (positive inside)
            kx = min(cx, size - cx)
            ky = min(cy, size - cy)
            if kx < radius and ky < radius:
                d = radius - math.hypot(radius - kx, radius - ky)
            else:
                d = min(kx, ky)
            if d < 0:
                continue
            i = int(d)
            if i < n:
                px[x, y] = tone(profile[i], t) + (255,)
            elif i < n + gap:
                continue
            else:
                c = interior(x, y)
                if c:
                    px[x, y] = c
    return img


def checker(a, b):
    return lambda x, y: a if (x + y) % 2 == 0 else b


def save(img, name):
    img.save(os.path.join(OUT, name))



for name, t in TONES.items():
    none = lambda x, y: None
    save(rounded_frame(THICK, 16, 2, none, t), f'frame_{name}.png')
    save(rounded_frame(THIN, 8, 2, none, t), f'card_{name}.png')
    save(rounded_frame(WELL, 5, 2, none, t), f'well_{name}.png')

# Buttons (square corners with 1px notch, 3px bevel)
def button(fill_a, fill_b, t=None):
    size = 10
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    px = img.load()
    for y in range(size):
        for x in range(size):
            d = min(x, y, size - 1 - x, size - 1 - y)
            corner = (x in (0, size - 1)) and (y in (0, size - 1))
            if corner:
                continue
            if d < 3:
                px[x, y] = tone(BTN[d], t) + (255,)
            else:
                px[x, y] = fill_a if (x + y) % 2 == 0 else fill_b
    return img

save(button((52, 48, 39, 255), (30, 28, 22, 255)), 'btn.png')
save(button((96, 87, 60, 255), (60, 55, 40, 255), TONES['hot']), 'btn_hot.png')
save(button((242, 188, 62, 255), (227, 176, 57, 255)), 'btn_gold.png')
save(button((40, 40, 40, 255), (24, 24, 24, 255), TONES['silver']), 'btn_off.png')
save(button((92, 30, 30, 255), (62, 20, 20, 255), TONES['red']), 'btn_red.png')

# Dither (50% black checker)
d = Image.new('RGBA', (2, 2), (0, 0, 0, 0))
d.putpixel((0, 0), (0, 0, 0, 255))
d.putpixel((1, 1), (0, 0, 0, 255))
save(d, 'dither.png')

# Coin 8x8
COIN = [
    '..XXXX..',
    '.XYYYYX.',
    'XYWYYYOX',
    'XYYOOYOX',
    'XYYOOYOX',
    'XYYYYOOX',
    '.XOOOOX.',
    '..XXXX..',
]
pal = {'X': (120, 72, 10, 255), 'Y': (250, 204, 21, 255), 'W': (255, 250, 200, 255), 'O': (214, 150, 30, 255)}
coin = Image.new('RGBA', (8, 8), (0, 0, 0, 0))
for y, row in enumerate(COIN):
    for x, ch in enumerate(row):
        if ch in pal:
            coin.putpixel((x, y), pal[ch])
save(coin, 'coin.png')

# Native orange divider bar from StageScore.png: locate rows with the bar's orange core at x=132
rows = [y for y in range(200, 300) if SRC.getpixel((132, y))[0] > 180 and SRC.getpixel((132, y))[2] < 40]
y0, y1 = min(rows) - 1, max(rows) + 4
bar = SRC.crop((24, y0, 240, y1))
save(bar, 'bar.png')
print('bar rows', y0, y1, 'saved to', OUT)

# Small 5x9 capsule pips for DOM status bars & canvas HUD
PIP = ['.XXX.', 'XWHHX', 'XHHHX', 'XHHHX', 'XHHHX', 'XHHDX', 'XHHDX', 'XDDDX', '.XXX.']
def pip(pal):
    img = Image.new('RGBA', (5, 9), (0, 0, 0, 0))
    for y, row in enumerate(PIP):
        for x, ch in enumerate(row):
            if ch in pal:
                img.putpixel((x, y), pal[ch] + (255,))
    return img
save(pip({'X': (56, 43, 14), 'W': (255, 250, 210), 'H': (242, 188, 62), 'D': (168, 120, 30)}), 'pip_s_hull.png')
save(pip({'X': (8, 40, 70), 'W': (224, 247, 255), 'H': (56, 189, 248), 'D': (14, 116, 144)}), 'pip_s_shield.png')
save(pip({'X': (60, 10, 10), 'W': (255, 210, 210), 'H': (239, 68, 68), 'D': (153, 27, 27)}), 'pip_s_red.png')
save(pip({'X': (20, 19, 15), 'W': (60, 56, 46), 'H': (44, 41, 33), 'D': (34, 32, 26)}), 'pip_s_empty.png')

# 9x9 green check badge for visited map nodes
CHECK = ['.........', '.......XX', '......XGX', '.X...XGX.', 'XGX.XGX..', '.XGXGX...', '..XGX....', '...X.....', '.........']
chk = Image.new('RGBA', (9, 9), (0, 0, 0, 0))
for y, row in enumerate(CHECK):
    for x, ch in enumerate(row):
        if ch == 'X':
            chk.putpixel((x, y), (20, 40, 10, 255))
        elif ch == 'G':
            chk.putpixel((x, y), (163, 230, 53, 255))
save(chk, 'pip_check.png')

# 7x4 gold drop-down arrow for <select> controls in the main menu screens (src/style.css)
ARROW = ['XXXXXXX', '.XXXXX.', '..XXX..', '...X...']
arrow = Image.new('RGBA', (7, 4), (0, 0, 0, 0))
for y, row in enumerate(ARROW):
    for x, ch in enumerate(row):
        if ch == 'X':
            arrow.putpixel((x, y), (242, 188, 62, 255))
save(arrow, 'arrow_down.png')
