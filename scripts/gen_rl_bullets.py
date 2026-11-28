"""Iron Protocol shell sprites (Frost shell), in the layout of Tank.exe's 8-frame bullet sheets.

Run: python3 scripts/gen_rl_bullets.py   (needs Pillow)

Layout matches B_Normal.png / B_Repid.png: 16x16 frames [Up0, Up1, Right0, Right1, Down0, Down1, Left0, Left1]
(renderer getBulletSpriteFrame). Each frame is authored facing up (shell on top, trail below) and rotated.

Frost shell: an ice-crystal shard (dark-blue outline, cyan body, white glint) trailing frost sparkles
where vanilla shells trail orange sparks. The two animation frames twinkle the glint and the sparkles.

Outputs:
  public/assets/sprites/RlBullet.png   128x16 (row 0 = Frost shell)
  public/assets/manifest.json          sprites.RlBullet (merged)
  .ene/scratch/rlbullet_preview.png    8x preview on mid-grey
"""
import json
import os

from PIL import Image

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SPRITES = os.path.join(REPO, 'public', 'assets', 'sprites')
CELL = 16

PALETTE = {
    'O': (18, 38, 72),     # outline
    'D': (48, 104, 168),   # deep ice
    'M': (110, 186, 232),  # mid ice
    'L': (192, 238, 255),  # light ice
    'W': (255, 255, 255),  # glint
    'S': (150, 222, 255),  # frost sparkle
    'C': (88, 160, 220),   # dim sparkle
}

FROST_UP = [
    [
        '................',
        '.......OO.......',
        '......OWLO......',
        '.....OWLMDO.....',
        '.....OLMMDO.....',
        '....OLLMMDDO....',
        '.....OLMMDO.....',
        '.....OMMDDO.....',
        '......OMDO......',
        '.......OO.......',
        '................',
        '......S..W......',
        '........C.......',
        '.....W....S.....',
        '................',
        '.......C........',
    ],
    [
        '................',
        '.......OO.......',
        '......OLWO......',
        '.....OLWMDO.....',
        '.....OLMMDO.....',
        '....OLLMWDDO....',
        '.....OLMMDO.....',
        '.....OMMDDO.....',
        '......OMDO......',
        '.......OO.......',
        '................',
        '.......W.S......',
        '......C.........',
        '........S.W.....',
        '......C.........',
        '........W.......',
    ],
]


def frame(rows):
    im = Image.new('RGBA', (CELL, CELL), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        assert len(row) == CELL, row
        for x, ch in enumerate(row):
            if ch != '.':
                im.putpixel((x, y), PALETTE[ch] + (255,))
    return im


def main():
    # Up -> Right / Down / Left: clockwise quarter turns (vanilla Right frames trail to the left)
    turns = [None, Image.ROTATE_270, Image.ROTATE_180, Image.ROTATE_90]
    sheet = Image.new('RGBA', (CELL * 8, CELL), (0, 0, 0, 0))
    for d in range(4):
        for a in range(2):
            f = frame(FROST_UP[a])
            if turns[d] is not None:
                f = f.transpose(turns[d])
            sheet.paste(f, ((d * 2 + a) * CELL, 0))
    sheet.save(os.path.join(SPRITES, 'RlBullet.png'))

    man_path = os.path.join(REPO, 'public', 'assets', 'manifest.json')
    with open(man_path, encoding='utf-8') as fh:
        manifest = json.load(fh)
    manifest['sprites']['RlBullet'] = {
        'index': 104, 'file': 'RlBullet.png', 'width': sheet.width, 'height': sheet.height,
        'patternWidth': CELL, 'patternHeight': CELL, 'cols': 8, 'rows': 1, 'count': 8,
        'transparent': True, 'transparentColorRGB': [248, 0, 248],
    }
    with open(man_path, 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write('\n')

    scratch = os.path.join(REPO, '.ene', 'scratch')
    os.makedirs(scratch, exist_ok=True)
    preview = Image.new('RGBA', sheet.size, (90, 90, 90, 255))
    preview.alpha_composite(sheet)
    preview.resize((sheet.width * 8, sheet.height * 8), Image.NEAREST).save(os.path.join(scratch, 'rlbullet_preview.png'))


if __name__ == '__main__':
    main()
