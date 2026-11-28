"""Iron Protocol enemy tank sheet (Mortar / Arc / Frost), derived from Tank.exe's Tank.png hulls.

Run: python3 scripts/gen_rl_tanks.py   (needs Pillow)

Construction:
  * Each new tank starts from a vanilla enemy cell (same facing row), so outline darkness,
    tread texture and per-facing lighting come straight from Tank.png.
  * The cell is un-rotated into the "facing up" frame, the vanilla barrel is erased
    (pixels outside the hull removed, pixels on the hull in-painted from neighbouring columns),
    then the hull is palette-shifted by luminance (keeping a little of the original chroma).
  * Turret details are ASCII material masks authored facing up; they are rotated to the
    facing and bevel-shaded in screen space (top-left light, like scripts/gen_rl_icons.py).
  * Hit-flash rows 4..7 reuse the base column's own flash relationship: a luminance -> flash
    color lookup learned from vanilla rows 0..3 vs 4..7, applied to the new pixels.

Outputs:
  public/assets/sprites/RlTank.png   384x256, 12 cols x 8 rows of 32x32 (rows as in Tank.png)
  public/assets/manifest.json        sprites.RlTank (merged)
  .ene/scratch/rltank_preview.png    4x preview on mid-grey
"""
import json
import os

from PIL import Image

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SPRITES = os.path.join(REPO, 'public', 'assets', 'sprites')
CELL = 32

# Tank.png transform from the "up" cell to each facing row (row 1 right, 2 down, 3 left)
TO_FACING = [None, Image.ROTATE_270, Image.ROTATE_180, Image.ROTATE_90]
FROM_FACING = [None, Image.ROTATE_90, Image.ROTATE_180, Image.ROTATE_270]


def to_screen(r, x, y):
    """Up-frame pixel -> screen pixel for facing row r (matches TO_FACING)."""
    return [(x, y), (31 - y, x), (31 - x, 31 - y), (y, 31 - x)][r]


def lum(p):
    return (p[0] * 30 + p[1] * 59 + p[2] * 11) // 100


# ---------------------------------------------------------------- hull palettes
# luminance stops -> color (dark end stays near-black so outlines keep their weight)
HULL_PALETTES = {
    'mortar': [(0, (10, 10, 4)), (40, (46, 44, 22)), (80, (86, 82, 44)), (130, (130, 122, 72)),
               (180, (176, 164, 106)), (240, (222, 212, 152))],
    'arc':    [(0, (6, 8, 14)), (40, (36, 44, 58)), (80, (72, 84, 102)), (130, (118, 134, 152)),
               (180, (168, 184, 200)), (240, (220, 232, 244))],
    'frost':  [(0, (14, 22, 34)), (40, (60, 86, 108)), (80, (120, 156, 180)), (130, (176, 210, 228)),
               (180, (214, 236, 246)), (240, (246, 252, 255))],
}
CHROMA_KEEP = 0.25
# vanilla red marker lamps (heavy hull) become a per-kind accent lamp
LAMP = {'mortar': (255, 150, 40), 'arc': (90, 240, 255), 'frost': (150, 220, 255)}


def hull_color(kind, p):
    L = lum(p)
    if p[0] - max(p[1], p[2]) > 50:
        k = min(1.0, 0.55 + L / 200)
        return tuple(round(c * k) for c in LAMP[kind])
    stops = HULL_PALETTES[kind]
    for (l0, c0), (l1, c1) in zip(stops, stops[1:]):
        if L <= l1:
            t = (L - l0) / (l1 - l0)
            break
    else:
        (l0, c0), (l1, c1), t = stops[-2], stops[-1], 1.0
    base = [c0[i] + (c1[i] - c0[i]) * t for i in range(3)]
    return tuple(max(0, min(255, round(base[i] + CHROMA_KEEP * (p[i] - L)))) for i in range(3))


# ---------------------------------------------------------------- detail materials
# [highlight, base, mid, dark]; lowercase letter = forced dark tone of that ramp
RAMPS = {
    'T': [(176, 170, 124), (110, 106, 76), (76, 74, 52), (42, 42, 30)],      # mortar tube (olive steel)
    'N': [(218, 174, 104), (160, 114, 58), (118, 80, 38), (72, 46, 20)],     # ammo crate
    'C': [(238, 224, 172), (198, 180, 126), (158, 140, 92), (106, 92, 58)],  # sandbags
    'M': [(255, 240, 170), (214, 196, 112), (160, 144, 76), (96, 86, 42)],   # mortar muzzle rim (brass)
    'A': [(240, 255, 255), (110, 236, 255), (36, 184, 240), (16, 104, 168)], # tesla orb
    'D': [(170, 178, 192), (104, 110, 126), (70, 74, 90), (38, 40, 52)],     # coil / prong metal
    'I': [(255, 255, 255), (206, 244, 255), (150, 212, 240), (84, 148, 192)],  # ice
    'F': [(236, 248, 255), (176, 214, 236), (124, 170, 204), (70, 108, 140)],  # radiator fins
}
FIXED = {'k': (16, 14, 10), 'b': (0, 0, 0), 'c': (96, 240, 255), 'W': (255, 255, 255), 'x': (30, 40, 60),
         'p': (196, 216, 232)}


def mask(ox, oy, rows):
    return [(ox, oy, rows)]


# Mortar: fat stubby tube near rear-centre (ring with dark bore), sandbags up front, ammo crate at the rear
MORTAR_LIGHT = (
    mask(11, 10, [
        "..kkkkkk..",
        "..kTTTTk..",
        "..kTTTTk..",
        "...kkkk...",
        ".kkMMMMkk.",
        ".kMMMMMMk.",
        "kMMkkkkMMk",
        "kMMkbbkMMk",
        "kMMkbbkMMk",
        "kMMkkkkMMk",
        ".kMMMMMMk.",
        ".kkMMMMkk.",
        "...kkkk...",
    ])
    + mask(7, 6, [
        "kkkkk..kkkkk",
        "kCCkk..kkCCk",
        "kCCCk..kCCCk",
        "kkkkk..kkkkk",
    ])
    + mask(19, 24, [
        "kkkkk",
        "kNNNk",
        "knNnk",
        "kNNNk",
        "kkkkk",
    ])
)
MORTAR_HEAVY = (
    mask(9, 7, [
        "...kkkkkkkk...",
        "...kTTTTTTk...",
        "...kTTTTTTk...",
        "...kTTTTTTk...",
        "..kkkkkkkkkk..",
        ".kkMMMMMMMMkk.",
        "kkMMMMMMMMMMkk",
        "kMMMkkkkkkMMMk",
        "kMMkkbbbbkkMMk",
        "kMMkbbbbbbkMMk",
        "kMMkbbbbbbkMMk",
        "kMMkkbbbbkkMMk",
        "kMMMkkkkkkMMMk",
        "kkMMMMMMMMMMkk",
        ".kkMMMMMMMMkk.",
        "...kkkkkkkk...",
    ])
    + mask(4, 4, [
        "kkkkkkk..........kkkkkkk",
        "kCCkCCk..........kCCkCCk",
        "kCCkCCk..........kCCkCCk",
        "kkkkkkk..........kkkkkkk",
    ])
    + mask(20, 23, [
        "kkkkkk",
        "kNNNNk",
        "knNNnk",
        "kNnnNk",
        "kNNNNk",
        "kkkkkk",
    ])
)

# Arc: cyan orb on a coil, two short antenna prongs pointing forward, cyan vents on the hull
ARC_LIGHT = (
    mask(12, 1, [
        "kWk..kWk",
        "kck..kck",
        "kpk..kpk",
        "kpk..kpk",
        "kpk..kpk",
        "kpk..kpk",
        "kpk..kpk",
        "kpk..kpk",
        "kpkkkkpk",
        "kppppppk",
    ])
    + mask(11, 11, [
        "..kkkkkk..",
        ".kDDDDDDk.",
        "kDDAAAADDk",
        "kDAAAAAADk",
        "kDAAAAAADk",
        "kDAAAAAADk",
        "kDAAAAAADk",
        "kDDAAAADDk",
        ".kDDDDDDk.",
        "..kkkkkk..",
    ])
    + mask(9, 23, ["cc"])
    + mask(9, 25, ["c"])
    + mask(21, 23, ["cc"])
    + mask(22, 25, ["c"])
)
ARC_HEAVY = (
    mask(11, 0, [
        "kWk....kWk",
        "kck....kck",
        "kpk....kpk",
        "kpk....kpk",
        "kpk....kpk",
        "kpk....kpk",
        "kpk....kpk",
        "kpk....kpk",
        "kpkkkkkkpk",
        "kppppppppk",
    ])
    + mask(10, 9, [
        "...kkkkkk...",
        "..kDDDDDDk..",
        ".kDDAAAADDk.",
        "kDDAAAAAADDk",
        "kDAAAAAAAADk",
        "kDAAAAAAAADk",
        "kDAAAAAAAADk",
        "kDAAAAAAAADk",
        "kDDAAAAAADDk",
        ".kDDAAAADDk.",
        "..kDDDDDDk..",
        "...kkkkkk...",
    ])
    + mask(8, 25, ["ccc"])
    + mask(8, 27, ["c"])
    + mask(21, 25, ["ccc"])
    + mask(23, 27, ["c"])
)

# Frost: keep the vanilla barrel, frost its tip; radiator fins along both hull sides
def frost_tip(cx):
    return mask(cx - 2, 0, [
        ".IWI.",
        "IIIII",
        ".IWI.",
        ".kIk.",
        ".kIk.",
        "..I..",
    ])


def fins(xl, xr, y0, n):
    rows = []
    for i in range(n):
        rows.append("FFF" if i % 2 == 0 else "xxx")
    return mask(xl, y0, rows) + mask(xr, y0, rows)


FROST_LIGHT = fins(7, 22, 13, 9)
FROST_HEAVY = fins(7, 22, 13, 11)

# ---------------------------------------------------------------- hull bases
# per hull: vanilla columns (even, odd), barrel erase zone, in-paint rows
HULLS = {
    'light': {'cols': (4, 5), 'clear': (13, 19, 0, 5), 'paint_y': (7, 13), 'shift': 3},
    'heavy': {'cols': (22, 23), 'clear': (11, 20, 0, 1), 'paint_y': (2, 9), 'shift': 4},
}

GROUPS = [  # (kind, hull, details)
    ('mortar', 'light', MORTAR_LIGHT), ('mortar', 'heavy', MORTAR_HEAVY),
    ('arc', 'light', ARC_LIGHT), ('arc', 'heavy', ARC_HEAVY),
    ('frost', 'light', FROST_LIGHT), ('frost', 'heavy', FROST_HEAVY),
]


def barrel_xs(up):
    """Opaque x positions of the vanilla barrel above the hull (row y=0/1)."""
    for y in (0, 1):
        xs = [x for x in range(CELL) if up.getpixel((x, y))[3]]
        if xs:
            return xs
    return []


def prepare_hull(up, hull, keep_barrel):
    """Erase the vanilla barrel in an up-frame cell (unless keep_barrel)."""
    if keep_barrel:
        return up.copy()
    out = up.copy()
    xs = barrel_xs(up)
    x0, x1, y0, y1 = hull['clear']
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            out.putpixel((x, y), (0, 0, 0, 0))
    if xs:
        cx = (min(xs) + max(xs)) / 2
        lo, hi = hull['paint_y']
        bx = range(min(xs) - 1, max(xs) + 2) if hull is HULLS['heavy'] else range(15, 18)
        s = hull['shift']
        for y in range(lo, hi + 1):
            for x in bx:
                src = x - s if x <= cx else x + s
                out.putpixel((x, y), up.getpixel((src, y)))
    return out


def details_for(details, kind, up_vanilla):
    if kind == 'frost':
        xs = barrel_xs(up_vanilla)
        cx = (min(xs) + max(xs) + 1) // 2
        return details + frost_tip(cx)
    return details


def shade_grid(grid):
    """{(x, y): material} in screen space -> {(x, y): rgb} with top-left bevel per region."""
    def at(x, y):
        return grid.get((x, y), '.')
    out = {}
    for (x, y), c in grid.items():
        if c in FIXED:
            out[(x, y)] = FIXED[c]
            continue
        ramp = RAMPS[c.upper()]
        tl = at(x, y - 1) != c or at(x - 1, y) != c
        if c.islower():
            out[(x, y)] = ramp[2] if tl else ramp[3]
            continue
        br = at(x, y + 1) != c or at(x + 1, y) != c
        if tl and br:
            col = ramp[2]
        elif br:
            col = ramp[3]
        elif tl:
            col = ramp[0]
        else:
            col = ramp[1]
        out[(x, y)] = col
    return out


def flash_lut(col, tank):
    """Luminance -> hit-flash color, learned from a vanilla column's rows 0..3 vs 4..7."""
    sums = {}
    for r in range(4):
        for y in range(CELL):
            for x in range(CELL):
                p = tank.getpixel((col * CELL + x, r * CELL + y))
                q = tank.getpixel((col * CELL + x, (r + 4) * CELL + y))
                if p[3] and q[3]:
                    s = sums.setdefault(lum(p), [0, 0, 0, 0])
                    for i in range(3):
                        s[i] += q[i]
                    s[3] += 1
    known = sorted((L, tuple(round(s[i] / s[3]) for i in range(3))) for L, s in sums.items())
    lut = []
    for L in range(256):
        lo = max((k for k in known if k[0] <= L), default=known[0])
        hi = min((k for k in known if k[0] >= L), default=known[-1])
        if hi[0] == lo[0]:
            lut.append(lo[1])
        else:
            t = (L - lo[0]) / (hi[0] - lo[0])
            lut.append(tuple(round(lo[1][i] + (hi[1][i] - lo[1][i]) * t) for i in range(3)))
    return lut


def build_cell(tank, col, r, kind, hull, details):
    cell = tank.crop((col * CELL, r * CELL, col * CELL + CELL, r * CELL + CELL))
    up = cell if r == 0 else cell.transpose(FROM_FACING[r])
    base = prepare_hull(up, hull, keep_barrel=(kind == 'frost'))
    if r:
        base = base.transpose(TO_FACING[r])
    out = Image.new('RGBA', (CELL, CELL), (0, 0, 0, 0))
    for y in range(CELL):
        for x in range(CELL):
            p = base.getpixel((x, y))
            if p[3]:
                out.putpixel((x, y), hull_color(kind, p) + (255,))
    grid = {}
    for ox, oy, rows in details_for(details, kind, up):
        for dy, row in enumerate(rows):
            for dx, ch in enumerate(row):
                if ch != '.':
                    grid[to_screen(r, ox + dx, oy + dy)] = ch
    for (x, y), rgb in shade_grid(grid).items():
        if 0 <= x < CELL and 0 <= y < CELL:
            out.putpixel((x, y), rgb + (255,))
    return out


def main():
    tank = Image.open(os.path.join(SPRITES, 'Tank.png')).convert('RGBA')
    sheet = Image.new('RGBA', (12 * CELL, 8 * CELL), (0, 0, 0, 0))
    luts = {}
    layout = []
    for g, (kind, hname, details) in enumerate(GROUPS):
        hull = HULLS[hname]
        for k, src in enumerate(hull['cols']):
            dst = (g // 2) * 4 + (g % 2) * 2 + k
            layout.append((dst, kind, hname, src))
            lut = luts.setdefault(src, flash_lut(src, tank))
            for r in range(4):
                img = build_cell(tank, src, r, kind, hull, details)
                sheet.alpha_composite(img, (dst * CELL, r * CELL))
                flash = Image.new('RGBA', (CELL, CELL), (0, 0, 0, 0))
                for y in range(CELL):
                    for x in range(CELL):
                        p = img.getpixel((x, y))
                        if p[3]:
                            flash.putpixel((x, y), lut[lum(p)] + (255,))
                sheet.alpha_composite(flash, (dst * CELL, (r + 4) * CELL))
    sheet.save(os.path.join(SPRITES, 'RlTank.png'))

    man_path = os.path.join(REPO, 'public', 'assets', 'manifest.json')
    with open(man_path, encoding='utf-8') as f:
        manifest = json.load(f)
    manifest['sprites']['RlTank'] = {
        'index': 103, 'file': 'RlTank.png', 'width': sheet.width, 'height': sheet.height,
        'patternWidth': CELL, 'patternHeight': CELL, 'cols': 12, 'rows': 8, 'count': 96,
        'transparent': True, 'transparentColorRGB': [248, 0, 248],
    }
    with open(man_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write('\n')

    scratch = os.path.join(REPO, '.ene', 'scratch')
    os.makedirs(scratch, exist_ok=True)
    preview = Image.new('RGBA', sheet.size, (128, 128, 128, 255))
    preview.alpha_composite(sheet)
    preview.resize((sheet.width * 4, sheet.height * 4), Image.NEAREST).save(
        os.path.join(scratch, 'rltank_preview.png'))
    for dst, kind, hname, src in sorted(layout):
        print(f'col {dst:2d}: {kind:6s} {hname:5s} <- Tank.png col {src} (archetype {src - 4})')


if __name__ == '__main__':
    main()
