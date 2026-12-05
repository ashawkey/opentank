"""Iron Protocol pixel icons, drawn to match the native Cookie.png style.

Run: python3 scripts/gen_rl_icons.py   (needs Pillow)

Construction rules copied from Tank.exe's Cookie.png:
  * 22x22 glyph area (Cookie.png's interior); the UI draws the rarity-colored pixel frame around it.
  * Each color region gets a top-left-lit bevel (highlight / base / mid / dark),
    then a 1px near-black outline and a 1px bottom-right drop shadow.

Glyphs are hand-authored ASCII masks. Material letters (uppercase = auto-bevel,
lowercase = forced dark tone of that material):
  Y gold  S steel  W white  D gunmetal  R red  O orange  B blue  G green
  P purple  N brown  C cream  A glass
Fixed colors: '+' white specular, 'k' ink black, '.' empty.

Outputs:
  public/assets/sprites/RlGlyphs.png  22px frameless glyphs: relics, main guns, plus every native
                                      Cookie.png glyph as `cookie_<n>` (so UI wells share one sheet)
  public/assets/sprites/RlNodes.png   20px frameless cells (sector map nodes)
  src/mods/builtin/roguelike/render/iconAtlas.ts   generated index tables
  public/assets/manifest.json         sprite-sheet entries (merged)
"""
import json
import os

from PIL import Image

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SPRITES = os.path.join(REPO, 'public', 'assets', 'sprites')

RAMPS = {
    'Y': [(255, 251, 200), (248, 232, 52), (214, 176, 36), (140, 104, 24)],
    'S': [(252, 252, 252), (204, 204, 210), (150, 150, 160), (88, 88, 100)],
    'W': [(255, 255, 255), (240, 240, 236), (204, 204, 196), (150, 150, 140)],
    'D': [(190, 190, 200), (112, 112, 124), (74, 74, 86), (44, 44, 54)],
    'R': [(255, 196, 190), (240, 82, 70), (190, 40, 40), (112, 20, 24)],
    'O': [(255, 244, 176), (255, 172, 40), (230, 104, 20), (150, 52, 10)],
    'B': [(224, 246, 255), (84, 192, 250), (32, 132, 214), (16, 70, 140)],
    'G': [(222, 255, 190), (124, 222, 80), (60, 162, 50), (24, 92, 30)],
    'P': [(250, 214, 255), (222, 124, 250), (160, 72, 204), (92, 32, 124)],
    'N': [(240, 202, 140), (182, 122, 62), (132, 82, 40), (80, 46, 20)],
    'C': [(255, 255, 236), (242, 232, 192), (202, 186, 140), (142, 126, 90)],
    'A': [(240, 255, 255), (150, 240, 246), (80, 190, 212), (30, 110, 140)],
}
FIXED = {'+': (255, 255, 255), 'k': (24, 22, 18)}
OUTLINE = (24, 22, 18)
SHADOW = (30, 29, 23)

# ---------------------------------------------------------------- glyph art

RELICS = {
    'reactive_armor': [
        "..SSSSSSSSSSSSS..",
        ".SSSSSSSSSSSSSSS.",
        ".S+SSSSSSSSSSS+S.",
        ".SSSSSSGGGSSSSSS.",
        ".SSSSSSGGGSSSSSS.",
        ".SSSSGGGGGGGSSSS.",
        ".SSSSGGGGGGGSSSS.",
        ".SSSSGGGGGGGSSSS.",
        ".SSSSSSGGGSSSSSS.",
        ".SSSSSSGGGSSSSSS.",
        ".S+SSSSSSSSSSS+S.",
        ".SSSSSSSSSSSSSSS.",
        "..SSSSSSSSSSSSS..",
    ],
    'turbo_tracks': [
        "......DSDSDSDSDSD.",
        ".....DDDDDDDDDDDDD",
        "....DDddddddddddDD",
        "OOO.DdSSddSSddSSdD",
        "....DdSSddSSddSSdD",
        "OOOODddddddddddddD",
        "....DdSSddSSddSSdD",
        "OO..DdSSddSSddSSdD",
        "....DDddddddddddDD",
        ".....DDDDDDDDDDDDD",
        "......DSDSDSDSDSD.",
    ],
    'autoloader': [
        "......DDDDD......",
        "....DDDDDDDDD....",
        "...DDYYDDDYYDD...",
        "..DDYYYYDYYYYDD..",
        "..DDYyYYDYYyYDD..",
        ".DDDDDDDDDDDDDDD.",
        ".DYYDDDDDDDDDYYD.",
        ".DYYYDDSSSDDYYYD.",
        ".DYyYDDS+SDDYyYD.",
        ".DDDDDDSSSDDDDDD.",
        "..DDYYDDDDDYYDD..",
        "..DDYYYYDYYYYDD..",
        "...DDYyYDYyYDD...",
        "....DDDDDDDDD....",
        "......DDDDD......",
    ],
    'high_velocity': [
        "........yYYYYSS....",
        "AAA.....yYYYYSSS...",
        "........yYYYYSSSS..",
        "AAAAAA..yYYYYSSSSS.",
        "........yYYYYSSSSSS",
        "AAAAAA..yYYYYSSSSS.",
        "........yYYYYSSSS..",
        "AAA.....yYYYYSSS...",
        "........yYYYYSS....",
    ],
    'ammo_scavenger': [
        "........SS......",
        ".......SSSS.....",
        ".......YYYY.....",
        ".......YYYY.....",
        "NNNNNNNYYYYNNNNN",
        "NnnnnnnyyyynnnnN",
        "NnNNNNNNNNNNNNnN",
        "NNnNNNNNNNNNNnNN",
        "NNNnNNNNNNNNnNNN",
        "NNNNnNNNNNNnNNNN",
        "NNNNNnNNNNnNNNNN",
        "NNNNNNnNNnNNNNNN",
        "NNNNNnNNNNnNNNNN",
        "NnnnnnnnnnnnnnnN",
        "NNNNNNNNNNNNNNNN",
    ],
    'scrap_magnet': [
        "....RRRRRRR....",
        "..RRRRRRRRRRR..",
        ".RRRR.....RRRR.",
        "RRRR.......RRRR",
        "RRR.........RRR",
        "RRR.........RRR",
        "RRR.........RRR",
        "SSS.........SSS",
        "SSS...YYY...SSS",
        "SSS..YYYYY..SSS",
        ".....YYyYY.....",
        "+.+..YYyYY..+.+",
        "......YYY......",
    ],
    'repair_nanites': [
        "...k.......k...",
        "....k.....k....",
        ".....GGGGG.....",
        "...GGGGGGGGG...",
        "..GG+GGGGG+GG..",
        "kGGGGGGgGGGGGGk",
        "..GGGGGgGGGGG..",
        "kGGGGGGgGGGGGGk",
        "..GGGGGgGGGGG..",
        "kGGGGGGgGGGGGGk",
        "...GGGGgGGGGG..",
        ".....GGGGG.....",
    ],
    'incendiary_tip': [
        "...O...",
        "..OOO..",
        ".OOROO.",
        "OORRROO",
        "ORRYRRO",
        ".ORYRO.",
        "..SSS..",
        ".SSSSS.",
        ".YYYYY.",
        ".YYYYY.",
        ".YYYYY.",
        ".YYYYY.",
        ".YYYYY.",
        ".yyyyy.",
        "YYYYYYY",
        "yyyyyyy",
    ],
    'asbestos_plating': [
        "BBBBBBBBBBBBBBB",
        "BBBBBBBBBBBBBBB",
        "BBBBBBBOBBBBBBB",
        "BBBBBBOOOBBBBBB",
        "BBBBBOOROOBBBBB",
        "BBBBBORRROBBBBB",
        "BBBBOORYROOBBBB",
        "BBBBORRYRROBBBB",
        "BBBBBORRROBBBBB",
        ".BBBBBOOOBBBBB.",
        ".BBBBBBBBBBBBB.",
        "..BBBBBBBBBBB..",
        "...BBBBBBBBB...",
        "....BBBBBBB....",
        ".....BBBBB.....",
        "......BBB......",
    ],
    'tactical_blueprint': [
        "CCCCCCCCCCCCCCCCC",
        "CCCCCCCCCCcCCCCCC",
        "CCCCRCCCCCCCkkkkC",
        "CCCRRRCCCCcCCCCCC",
        ".RRRRRRRCCCCkkkk.",
        "..RRRRRCCCcCCCC..",
        ".CCRRRCCCCCCkkkk.",
        "CCRRCRRCCCcCCCCCC",
        "CCRCCCRCCCCCkkkkC",
        "CCCCCCCCCCcCCCCCC",
        "CCCCCCCCCCCCCCCCC",
    ],
    'bounty_ledger': [
        "NNNNNNNNNNNNNC.",
        "NNNNNNNNNNNNNCC",
        "NNNNNYYYYNNNNCC",
        "NNNNYYYYYYNNNCC",
        "NNNNYYyyYYNNNCC",
        "NNNNYYyyYYNNNCC",
        "NNNNYYYYYYNNNCC",
        "NNNNNYYYYNNNNCC",
        "NNNNNNNNNNNNNCC",
        "NNRRRRRRRRRNNCC",
        "NNNNNNNNNNNNNCC",
        "nnnnnnnnnnnnnCC",
        ".CCCCCCCCCCCCCC",
    ],
    'capacitor_cell': [
        "...SSSS...",
        "BBBBBBBBBB",
        "BBBBBBBBBB",
        "BBBBBYBBBB",
        "BBBBYYBBBB",
        "BBBYYBBBBB",
        "BBYYYYYYBB",
        "BBBBBYYBBB",
        "BBBBYYBBBB",
        "BBBBYBBBBB",
        "BBBBBBBBBB",
        "BBBBBBBBBB",
        "BBBBBBBBBB",
        "bbbbbbbbbb",
    ],
    'shield_regenerator': [
        "BBBBBBBBBBBBBBB",
        "BBBBBBBBBBBBBBB",
        "BBBBBWWWWBWBBBB",
        "BBBBWWBBBBWWBBB",
        "BBBWWBBBBWWWWBB",
        "BBBWBBBBBBBBBBB",
        "BBBWBBBBBBBBWBB",
        "BBBWBBBBBBBBWBB",
        "BBBWWBBBBBBWWBB",
        ".BBBWWBBBBWWBB.",
        ".BBBBWWWWWWBBB.",
        "..BBBBBBBBBBB..",
        "...BBBBBBBBB...",
        "....BBBBBBB....",
        ".....BBBBB.....",
        "......BBB......",
    ],
    'shield_discharge': [
        "Y...............Y",
        ".Y.............Y.",
        "..YY.........YY..",
        "...Y...BBB...Y...",
        "....YBBBBBBBY....",
        "....BBBBBBBBB....",
        "...BB+BBBBBBBB...",
        "...B++BBBBBBBB...",
        "...BBBBBBBBBBB...",
        "...BBBBBBBBBBB...",
        "...BBBBBBBBBBB...",
        "....BBBBBBBBB....",
        "....YBBBBBBBY....",
        "...Y...BBB...Y...",
        "..YY.........YY..",
        ".Y.............Y.",
        "Y...............Y",
    ],
    'cryo_capacitor': [
        "........A........",
        "......A.A.A......",
        ".......AAA.......",
        "..A.....A.....A..",
        "...A...SSS...A...",
        "AAAAA.SBBBS.AAAAA",
        "...A..BBBBB..A...",
        "..A...BB+BB...A..",
        "......BBBBB......",
        "......BBYBB......",
        "......BYYBB......",
        "......BBYBB......",
        "......BBBBB......",
        "......bbbbb......",
        ".......SSS.......",
    ],
    'shockwave_amplifier': [
        "O.......O.......O",
        ".O......O......O.",
        "..O....YYY....O..",
        "......YYYYY......",
        "....RRRRRRRRR....",
        "...RRRRRRRRRRR...",
        "..RR+RRRRRRRRRR..",
        "..R++RRRRRRRRRR..",
        "OOOROOORROOOROOOO",
        "..RRRRRRRRRRRRR..",
        "..RRRRRRRRRRRRR..",
        "...RRRRRRRRRRR...",
        "....rrrrrrrrr....",
        "..O....DDD....O..",
        ".O.....DDD.....O.",
        "O......DDD......O",
    ],
    'explosive_fuse': [
        "..........O.O..",
        "...........Y...",
        "..........OYO..",
        ".........NN....",
        "........NN.....",
        ".....DDDDDD....",
        "...DDDDDDDDDD..",
        "..DD+DDDDDDDDD.",
        "..D++DDDDDDDDD.",
        ".DD+DDDDDDDDDDD",
        ".DDDDDDDDDDDDDD",
        ".DDDDDDDDDDDDDD",
        ".DDDDDDDDDDDDDD",
        "..DDDDDDDDDDDD.",
        "..DDDDDDDDDDDD.",
        "...DDDDDDDDDD..",
        ".....DDDDDD....",
    ],
    'shrapnel_pierce': [
        "SS.......S.......SS",
        "SSS......S......SSS",
        ".SSS.....S.....SSS.",
        "..S.....OOO.....S..",
        "......OOYYYOO......",
        ".....OYYYYYYYO.....",
        ".....OYYY+YYYO.....",
        "SSSSOYYYYYYYYYOSSSS",
        ".....OYYYYYYYO.....",
        ".....OYYYYYYYO.....",
        "......OOYYYOO......",
        "..S.....OOO.....S..",
        ".SSS.....S.....SSS.",
        "SSS......S......SSS",
        "SS.......S.......SS",
    ],
    'static_sniper': [
        "......DDDDD......",
        "....DDDDDDDDD....",
        "...DDD..S..DDD...",
        "..DD....S....DD..",
        ".DD.....S.....DD.",
        ".DD.....S.....DD.",
        "DD......R......DD",
        "DD.....RRR.....DD",
        "DDSSSSRR+RRSSSSDD",
        "DD.....RRR.....DD",
        "DD......R......DD",
        ".DD.....S.....DD.",
        ".DD.....S.....DD.",
        "..DD....S....DD..",
        "...DDD..S..DDD...",
        "....DDDDDDDDD....",
        "......DDDDD......",
    ],
    'pyro_detonator': [
        "........R........",
        "...R....R....R...",
        "....R..RRR..R....",
        ".....RRRRRRR.....",
        "....RRROOORRR....",
        "..RRRROOYOORRRR..",
        "RRRRROOYYYOORRRRR",
        "..RRRROOYOORRRR..",
        "....RRROOORRR....",
        ".....RRRRRRR.....",
        "....R..RRR..R....",
        "...R....R....R...",
        "........R........",
    ],
    'mine_magnetizer': [
        "....Y.....Y....",
        ".....Y...Y.....",
        "..Y...YYY...Y..",
        "...Y.YYYYY.Y...",
        "......RRR......",
        ".....RR+RR.....",
        ".....RRRRR.....",
        "......SSS......",
        "..GGGGGGGGGGG..",
        ".GGGGGGGGGGGGG.",
        "GGgGGgGGgGGgGGG",
        ".ggggggggggggg.",
        "...NNNNNNNNN...",
        ".NNNNNNNNNNNNN.",
    ],
    'salvage_plating': [
        ".......RRRR.......",
        "...RR..RRRR..RR...",
        "..RRRRRRRRRRRRRR..",
        "..RRRRRRRRRRRRRR..",
        "...RRRRWWWWRRRR...",
        "RRRRRRWWWWWWRRRRRR",
        "RRRRRWWWGGWWWRRRRR",
        "RRRRRWWGGGGWWRRRRR",
        "RRRRRWWGGGGWWRRRRR",
        "RRRRRWWWGGWWWRRRRR",
        "RRRRRRWWWWWWRRRRRR",
        "...RRRRWWWWRRRR...",
        "..RRRRRRRRRRRRRR..",
        "..RRRRRRRRRRRRRR..",
        "...RR..RRRR..RR...",
        ".......RRRR.......",
    ],
    'flag_auto_iron': [
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        ".................",
        "SSSSS...Y...SSSSS",
        "SSSSS..YYY..SSSSS",
        "SSSSS.YYYYY.SSSSS",
        "SSSSS..YYY..SSSSS",
        "SSSSS...Y...SSSSS",
        ".................",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
        "SSSSS.SSSSS.SSSSS",
    ],
    'kinetic_penetrator': [
        "........SSS........",
        "........SSS........",
        ".....+..SSS........",
        "SS....+.SSS........",
        "SSS.....SSS........",
        "WWWWWWWWWWWWWWDD...",
        "WWWWWWWWWWWWWWDDDD.",
        "WWWWWWWWWWWWWWDD...",
        "SSS.....SSS........",
        "SS....+.SSS........",
        ".....+..SSS........",
        "........SSS........",
        "........SSS........",
    ],
    'boss_hyper_overclock': [
        "....YYYYYYY....",
        "..YYYYYYYYYYY..",
        ".YYYWWWWWWWYYY.",
        ".YYWWWWkWWWWYY.",
        "YYWWWWWkWWWWWYY",
        "YYWWWWWkWWWWWYY",
        "YYWWWWWkWWWWWYY",
        "YYWWWWWkkkkWWYY",
        "YYWWWWWWWWWWWYY",
        "YYWWWWWWWWWWWYY",
        ".YYWWWWWWWWWYY.",
        ".YYYWWWWWWWYYY.",
        "..YYYYYYYYYYY..",
        "....YYYYYYY....",
        "..OO.......OO..",
    ],
    'boss_orbital_strike': [
        "BBBB.........BBBB",
        "BBBB..SSSSS..BBBB",
        "BBBBSSSSSSSSSBBBB",
        "BBBB..SSSSS..BBBB",
        "BBBB...SSS...BBBB",
        "........S........",
        "........R........",
        ".......RRR.......",
        ".......RRR.......",
        "......RRRRR......",
        "......RRRRR......",
        "....OOOOOOOOO....",
        "...OOYYYYYYYOO...",
        "....OOOOOOOOO....",
    ],
    'boss_modular_turret': [
        "....SS...SS....",
        "....SS...SS....",
        "....SS...SS....",
        "....SS...SS....",
        "....SS...SS....",
        "..SSSSSSSSSSS..",
        ".SSSSSSSSSSSSS.",
        ".SSSSSYYYSSSSS.",
        ".SSSSYYYYYSSSS.",
        ".SSSSSYYYSSSSS.",
        ".SSSSSSSSSSSSS.",
        "..SSSSSSSSSSS..",
        "...DDDDDDDDD...",
        "..DDDDDDDDDDD..",
    ],
    'cursed_glass_cannon': [
        "...AA...",
        "..AAAA..",
        ".AAAkAA.",
        ".AAAAkA.",
        ".AAkAAA.",
        ".AkAAAA.",
        ".AAkAAA.",
        ".AAAkkA.",
        ".AAAAAk.",
        ".AAAAkA.",
        ".AAAkAA.",
        ".AAAAAA.",
        ".aaaaaa.",
        "AAAAAAAA",
        "aaaaaaaa",
    ],
    'cursed_blood_gold': [
        ".............R.",
        "....YYYYYY..RRR",
        "..YYYYYYYYYYRRR",
        ".YYYyyyyyyYYYR.",
        ".YYyYYYYYYyYY..",
        "YYyYYYYYYYYyYY.",
        "YYyYYYRRYYYyYY.",
        "YYyYYRRRRYYyYY.",
        "YYyYYRRRRYYyYY.",
        "YYyYYYRRYYYyYY.",
        "YYyYYYYYYYYyYY.",
        ".YYyYYYYYYyYY..",
        ".YYYyyyyyyYYY..",
        "..YYYYYYYYYY...",
        "....YYYYYY.....",
    ],
    'cursed_berserk_engine': [
        "..R...O...R...",
        ".RRO.OOO.ORR..",
        ".ROO.ORO.OOR..",
        "..SS..SS..SS..",
        "SSSSSSSSSSSSSS",
        "S+SSSSSSSSSS+S",
        "SSSSSDDDDSSSSS",
        "SSSSDDRRDDSSSS",
        "SSSSDDRRDDSSSS",
        "SSSSSDDDDSSSSS",
        "SSSSSSSSSSSSSS",
        "sssssssssssss.",
        "SS..........SS",
    ],
    'adrenaline_injector': [
        ".............SS.",
        "............S+SS",
        "...........SSSS.",
        "..........WWS...",
        ".........WGGW...",
        "........WGGGW...",
        ".......WGGGW....",
        "......WGGGW.....",
        ".....WGGGW......",
        "....WGGGW.......",
        "...SWGGW........",
        "..SSSWW.........",
        ".SSS.S..........",
        "SS..............",
        "S...............",
    ],
    'gyro_stabilizer': [
        ".....BBBBBB.....",
        "...BBb....bBB...",
        "..Bb..SSSS..bB..",
        ".Bb.SS....SS.bB.",
        ".B.S..YYYY..S.B.",
        "B.S..YY++YY..S.B",
        "B.S..YYYYYY..S.B",
        "B.S..YYYYYY..S.B",
        "B.S..YYyyYY..S.B",
        ".B.S..YYYY..S.B.",
        ".Bb.SS....SS.bB.",
        "..Bb..SSSS..bB..",
        "...BBb....bBB...",
        ".....BBBBBB.....",
    ],
    'boss_overdrive_engine': [
        "......RRRRRR......",
        "....RRWWWWWWRR....",
        "...RWWWWWWWWWWR...",
        "..RWWYWWWWWWWRWR..",
        ".RWWWWWWWWWWkkWWR.",
        ".RWYWWWWWWWkkWWWR.",
        "RWWWWWWWWWkkWWWRWR",
        "RWWWWWWWDDDWWWWWWR",
        "RWWWWWWWDDDWWWWWWR",
        "RRRRRRRRRRRRRRRRRR",
        "..OO..OOOO..OO....",
        "...O...OO....O....",
    ],
    'cursed_lead_tracks': [
        "....DDDDDDDDDDDD.",
        "...DDddddddddddDD",
        "...DdSSddSSddSSdD",
        "...DdSSddSSddSSdD",
        "...DDddddddddddDD",
        "....DDDDDDDDDDDD.",
        "........SS.......",
        ".......S..S......",
        "........SS.......",
        "......PPPPPP.....",
        ".....PPPPPPPP....",
        "....PP+PPPPPPP...",
        "....PPPPPPPPPP...",
        "....PPPPPPPPPP...",
        ".....PPPPPPPP....",
        "......pppppp.....",
    ],
    'extended_barrel': [
        "DDDDD.............",
        "DDDDDSSSSSSSSSSSS.",
        "DDDDDS+++++++++SSS",
        "DDDDDssssssssssss.",
        "DDDDD.............",
        "..................",
        "..............Y...",
        "..............YY..",
        "YYYYYYYYYYYYYYYYY.",
        "..............YY..",
        "..............Y...",
    ],
    'quick_breech': [
        "...SSSS..........",
        "..SS+SSS.........",
        "..S+SSSS..G...G..",
        "..YYYYYY..GG..GG.",
        "..Y+YYYY..GGG.GGG",
        "..Y+YYYY..GG..GG.",
        "..YYYYYY..G...G..",
        "..YYYYYY.........",
        "..yyyyyy.........",
        ".YYYYYYYY........",
    ],
    'double_tap': [
        "....SS..........",
        "...SSSS.........",
        "...S+SS.....SS..",
        "...YYYY....SSSS.",
        "...DDDD....S+SS.",
        "....OO.....YYYY.",
        "...........DDDD.",
        "....SS......OO..",
        "...SSSS.........",
        "...S+SS.....RR..",
        "...YYYY....R..R.",
        "...DDDD......R..",
        "....OO......R...",
        "...........RRRR.",
    ],
    'sabot_rounds': [
        "......W.......",
        "......W.......",
        ".....WSW......",
        "..N..SSS..N...",
        ".NN..S+S..NN..",
        "NN...S+S...NN.",
        "N....SSS....N.",
        ".....SSS......",
        ".....SSS......",
        "....SSSSS.....",
        "...SS.S.SS....",
        "......O.......",
        "......O.......",
    ],
    'boss_heavy_breech': [
        ".....RRRR.....",
        "....RRRRRR....",
        "...RR+RRRRR...",
        "...RRRRRRRR...",
        "...SSSSSSSS...",
        "...S+SSSSSS...",
        "...S+SSSSSS...",
        "...SSSSSSSS...",
        "..YYYYYYYYYY..",
        "..YYYYYYYYYY..",
        "..yyyyyyyyyy..",
        "DDDDDDDDDDDDDD",
        "DdDdDdDdDdDdDd",
    ],
    'cursed_sawn_off': [
        "DDDDDSSSS.P......",
        "DDDDDS+SSS..P....",
        "DDDDDSSSS.P...P..",
        "DDDDDssss.P......",
        "..........P..P...",
        "...........P.....",
        "..OO.OO.OO.......",
        ".OYYOOYYOOYYO....",
        "..OO.OO.OO.......",
    ],
    'medic_beacon': [
        "..YYYY.....YYYY..",
        ".YYYYYY...YYYYYY.",
        "YY+YYYYY.YYYYYYYY",
        "Y++YYYYYYYYYYYYYY",
        "YYYYYYYWWWYYYYYYY",
        "YYYYYYYWRWYYYYYYY",
        "YYYYYWWWRWWWYYYYY",
        ".YYYYWRRRRRWYYYY.",
        ".YYYYWWWRWWWYYYY.",
        "..YYYYYWRWYYYYY..",
        "...YYYYWWWYYYY...",
        "....YYYYYYYYY....",
        ".....YYYYYYY.....",
        "......YYYYY......",
        ".......yyy.......",
        "........y........",
    ],
    'aegis_extender': [
        "......SSSSS......",
        "....SSSSSSSSS....",
        "...SS+SSSSSSSS...",
        "..SS++SSSSSSSSS..",
        "..SSSSSSSSSSSSS..",
        ".SSSSSSSSSSSSSSS.",
        ".SSSSSSSSSSSSSSS.",
        "SSSSSSSSSSSSSSSSS",
        "sssssssssssssssss",
        ".......YYYYY.....",
        "......YYWWWYY....",
        ".....YYWWkWWYY...",
        ".....YWWWkWWWY...",
        ".....YWWWkkkWY...",
        ".....YYWWWWWYY...",
        "......YYWWWYY....",
        ".......YYYYY.....",
    ],
    'ricochet_alloy': [
        "SSS..............",
        "S+S..............",
        "SSS......YY......",
        "SSS.....YYYY.....",
        "SSS....YY..YY....",
        "SSS...YY....YY...",
        "SSS..YY......YY..",
        "SSS.YY........YY.",
        "SSSYY..........Y.",
        "SSSY.............",
        "SSS..............",
        "S+S..............",
        "SSS..............",
        "sss..............",
    ],
    'extended_mag': [
        "....DDDDDDDDD....",
        "...DDSSSSSSSDD...",
        "..DDS+YYYYYSSDD..",
        "..DSSYYYYYYYSSD..",
        "..DSSYYYYYYYSSD..",
        "..DSSyyyyyyySSD..",
        "..DSSYYYYYYYSSD..",
        "..DSSYYYYYYYSSD..",
        "..DSSyyyyyyySSD..",
        "..DSSYYYYYYYSSD..",
        "..DSSYYYYYYYSSD..",
        "..DDSSSSSSSSSDD..",
        "...DDDDDDDDDDD...",
        "......GGGGG......",
        ".....GG+GGGG.....",
        "......GGGGG......",
    ],
    'scrap_crane': [
        "..OOOOOOOOOOOOOO.",
        "..OoOoOoOoOoOoOO.",
        "..OO..........S..",
        "..OO..........S..",
        "..OO..........S..",
        "..OO.........SSS.",
        "..OO.........S.S.",
        "..OO..........YY.",
        "..OO.........YYYY",
        "..OO.........Y+YY",
        "..OO.........YYYY",
        ".DDDD.........yy.",
        "DDDDDD...........",
        "dddddd...........",
    ],
    'field_toolkit': [
        ".....SSSSSSS.....",
        "....SS.....SS....",
        "....S.......S....",
        "RRRRRRRRRRRRRRRRR",
        "RR+RRRRRRRRRRRRRR",
        "RRRRRRRSSSRRRRRRR",
        "RRRRRRRS+SRRRRRRR",
        "RRRRRRRSSSRRRRRRR",
        "RRRRRRRRRRRRRRRRR",
        "RRRRRRRRRRRRRRRRR",
        "rrrrrrrrrrrrrrrrr",
    ],
    'breacher_warhead': [
        "NN.NN.......Y....",
        "NNNNN......YYY...",
        "...NN.....YYYYY..",
        "NN........Y+YYY..",
        "NNNNN.....YYYYY..",
        "NN.......SSSSSSS.",
        "...NN....S+SSSSS.",
        "NN.NN....SSSSSSS.",
        ".........SSSSSSS.",
        "NN.NN....SSSSSSS.",
        "NNNNN....sssssss.",
        "...NN.....OOOOO..",
        "NN.NN......OOO...",
        "............O....",
    ],
    'pressure_chamber': [
        "......DDDDD......",
        ".....DDSSSDD.....",
        "....DDSSSSSDD....",
        "...DDSSS+SSSDD...",
        "..DDSSSkSSSSSDD..",
        "..DSSSSSkSSSSSD..",
        "..DSSSSSSkSSSSD..",
        "..DSSSSSSSOSSSD..",
        "..DSSSSSSSSSSSD..",
        "..DDSSSSSSSSSDD..",
        "...DDSSSSSSSDD...",
        "....DDDDDDDDD....",
        ".....RR...RR.....",
        "....RRR...RRR....",
    ],
    'hunter_protocol': [
        "........R........",
        "......RRRRR......",
        "....RR..R..RR....",
        "...R....R....R...",
        "...R....R....R...",
        "..R.....R.....R..",
        "..R....RRR....R..",
        "RRRRRRRRWRRRRRRRR",
        "..R....RRR....R..",
        "..R.....R.....R..",
        "...R....R....R...",
        "...R....R....R...",
        "....RR..R..RR....",
        "......RRRRR......",
        "........R........",
    ],
    'combo_feeder': [
        "..YY..YY..YY.....",
        "..YY..YY..YY.....",
        "..YY..YY..YY.....",
        "..YY..YY..YY.....",
        "..NN..NN..NN.....",
        ".SSSSSSSSSSSSSS..",
        ".S+SSSSSSSSSSSS..",
        ".SSSSSSSSSSSSSS..",
        ".ssssssssssssss..",
        "............G....",
        "............GG...",
        ".....GGGGGGGGGG..",
        "............GG...",
        "............G....",
    ],
    'salvo_core': [
        "...SS.....SS.....",
        "..SSSS...SSSS....",
        "..S+SS...S+SS....",
        "..YYYY...YYYY....",
        "..YYYY...YYYY....",
        "..YYYY...YYYY....",
        "..yyyy...yyyy....",
        "...OO.....OO.....",
        "........SS.......",
        ".......SSSS......",
        ".......S+SS......",
        ".......YYYY......",
        ".......YYYY......",
        ".......YYYY......",
        ".......yyyy......",
        "........OO.......",
    ],
    'auto_turret': [
        "........SSSSSSSSS",
        "........S+SSSSSSS",
        "........SSSSSSSSS",
        "....DDDDDDD......",
        "...DD+DDDDDD.....",
        "...DDDDBBDDD.....",
        "...DDDBBBBDD.....",
        "...DDDDBBDDD.....",
        "...DDDDDDDDD.....",
        "..SSSSSSSSSSSS...",
        ".SS+SSSSSSSSSSS..",
        ".SSSSSSSSSSSSSS..",
        ".sssssssssssssss.",
        "..DD.DD.DD.DD....",
    ],
}

GUNS = {
    # Main guns are drawn as their SHELLS in flight (shape, count, trajectory), not as barrels.
    # Every shell uses the native B_Normal look: steel slug, brass band, orange exhaust.
    'standard': [
        # One clean shell from the barrel center
        "......SS......",
        ".....SSSS.....",
        ".....S+SS.....",
        "....SS+SSS....",
        "....SS+SSS....",
        "....SSSSSS....",
        "....SSSSSS....",
        "....YYYYYY....",
        "....DDDDDD....",
        ".....OYYO.....",
        "....OOYYOO....",
        ".....OYYO.....",
        "......OO......",
        "......OO......",
        ".......O......",
    ],
    'twin': [
        # Two parallel shells, staggered: left / right barrels ripple-fire
        "..SS..........",
        ".SSSS.........",
        ".S+SS.........",
        ".S+SS.....SS..",
        ".SSSS....SSSS.",
        ".YYYY....S+SS.",
        ".DDDD....S+SS.",
        ".OYYO....SSSS.",
        "..OO.....YYYY.",
        "..OO.....DDDD.",
        "...O.....OYYO.",
        "..........OO..",
        "..........OO..",
        "...........O..",
    ],
    'scatter': [
        # A short-range fan of pellets bursting from one muzzle flash
        "SS.......SS.......SS",
        "SS.......SS.......SS",
        "..O......OO......O..",
        "...O......O.....O...",
        "....O.....O....O....",
        ".....O....O...O.....",
        "......O...O..O......",
        "........YYYYY.......",
        ".......YYWWWYY......",
        "......OYWWWWWYO.....",
        ".......YYWWWYY......",
        "........YYYYY.......",
        ".........O.O........",
    ],
    'gatling': [
        # A swaying stream of small tracers (center, right, center, left...)
        "......SS......",
        "......YY......",
        "......OO......",
        "..........SS..",
        "..........YY..",
        "......SS..OO..",
        "......YY......",
        "..SS..OO......",
        "..YY..........",
        "..OO..SS......",
        "......YY......",
        "......OO..SS..",
        "..........YY..",
        "......SS..OO..",
        "......YY......",
        "......OO......",
    ],
    'ricochet': [
        # Shell bouncing off a brick wall
        ".SS...........NNN",
        "SSSS..........NNN",
        "S+SS..........nnn",
        "SSSS..........NNN",
        ".YY..O........NNN",
        "......O.......nnn",
        ".......O......NNN",
        "........O....YNNN",
        ".........OOYYYnnn",
        "........O....YNNN",
        ".......O......NNN",
        "......O.......nnn",
        ".....O........NNN",
        "....O.........NNN",
        "...O..........nnn",
    ],
    'tungsten': [
        # Heavy dark penetrator punching through a steel plate
        "..k...WW...k..",
        "...k..WW..k...",
        "SSSSSSWWSSSSSS",
        "ssssssWWssssss",
        ".....DDDD.....",
        ".....D+DD.....",
        ".....D+DD.....",
        ".....DDDD.....",
        ".....DDDD.....",
        "....YYYYYY....",
        "....DDDDDD....",
        "...DD.DD.DD...",
        "...D..OO..D...",
        "......OO......",
        ".......O......",
    ],
    'railgun': [
        # Hyper-velocity bolt streaking between magnetic rails
        "......WW......",
        ".....WWWW.....",
        "..DD.WAAW.DD..",
        "..DD.WAAW.DD..",
        "..DDB.AA.BDD..",
        "..DD..AA..DD..",
        "..DD..AA..DD..",
        "..DDB.AA.BDD..",
        "..DD..AA..DD..",
        "..DD..AA..DD..",
        "..DDB.AA.BDD..",
        "..DD..A...DD..",
        "..DD...A..DD..",
        "..DD..A...DD..",
    ],
}

# Sub-weapons (replace the framed weapon cookies in compact UI) + hull repair
SUBS = {
    'sub_rapid': [
        "...........RRR..",
        "......RRRRRRRRR.",
        "...........RRR..",
        "..O.............",
        "........RRR.....",
        "...RRRRRRRRR....",
        "........RRR.....",
        "O...............",
        "...........RRR..",
        "......RRRRRRRRR.",
        "...........RRR..",
    ],
    'sub_fire': [
        ".......R.....",
        "......RR...R.",
        ".R...RRR..RR.",
        ".RR..RORR.RR.",
        ".RRR.ROORRRR.",
        "RRORRROOORRRR",
        "RROORROYOORRR",
        "RROOOOOYYOORR",
        "RROOYYYYYOORR",
        ".RROYYWYYYOR.",
        ".RROOYWWYOOR.",
        "..RROOYYOORR.",
        "...RRRRRRRR..",
    ],
    'sub_armor': [
        "........SSS.....",
        "........SWWS....",
        "DDDDDDDDSWWWS...",
        "DDDDDDDDSWWWWS..",
        "DDDDDDDDSWWWWWS.",
        "DDDDDDDDSWWWWS..",
        "DDDDDDDDSWWWS...",
        "........SWWS....",
        "........SSS.....",
    ],
    'sub_explose': [
        "......Y......",
        ".Y....Y....Y.",
        "..Y..OOO..Y..",
        "...OOORROO...",
        "...ORRRRRO...",
        "YYOORRYRROOYY",
        "...ORRRRRO...",
        "...OOORROO...",
        "..Y..OOO..Y..",
        ".Y....Y....Y.",
        "......Y......",
    ],
    'sub_mine': [
        "......RR......",
        ".....R++R.....",
        ".....RRRR.....",
        "......SS......",
        "..GGGGGGGGGG..",
        ".GGGGGGGGGGGG.",
        "GGgGGgGGgGGgGG",
        "GGGGGGGGGGGGGG",
        ".gggggggggggg.",
    ],
    'sub_mortar': [
        "........WW.WW.......",
        "......W.......W.....",
        "....W...........W...",
        "....................",
        "..W..............W..",
        "....................",
        "NNN.................",
        "NNN............RRR..",
        "..............RRRRR.",
        ".............RR...RR",
        ".............RR.R.RR",
        ".............RR...RR",
        "..............RRRRR.",
        "...............RRR..",
    ],
    'sub_arc': [
        "..............WWW",
        "..............WWW",
        "...........AA.WWW",
        ".........AAAA....",
        "........AAA......",
        "......AAAAAAA....",
        ".........AAA.....",
        ".......AAAA......",
        ".....AAA.........",
        "WWW.AA...........",
        "WWW..............",
        "WWW..............",
    ],
    'sub_frost': [
        "......B......",
        "...B..W..B...",
        "....B.W.B....",
        ".....AWA.....",
        "B..B.AWA.B..B",
        ".BWWWWWWWWWB.",
        "B..B.AWA.B..B",
        ".....AWA.....",
        "....B.W.B....",
        "...B..W..B...",
        "......B......",
    ],
    'sub_laser': [
        ".............P..",
        "............PP..",
        ".DDD.......PPP..",
        "DDDDD....BBWWB..",
        "D+BBDBBBBBWWWWWW",
        "DBBBDBBBBWWWW+++",
        "D+BBDBBBBBWWWWWW",
        "DDDDD....BBWWB..",
        ".DDD.......PPP..",
        "............PP..",
        ".............P..",
    ],
    'repair_hull': [
        ".........SS.SS",
        "........SSS.SSS",
        "........SS...SS",
        "...GG...SSS.SSS",
        "...GG..SSSSSSS.",
        ".GGGGGGSSSSS...",
        ".GGGGGGSSS.....",
        "...GG.SSS......",
        "...GGSSS.......",
        ".....SSS.......",
        "....SSS........",
        "...SSS.........",
        "..SSS..........",
    ],
}

NODES = {
    'skirmish': [
        "S.............S",
        "SS...........SS",
        ".SS.........SS.",
        "..SS.......SS..",
        "...SS.....SS...",
        "....SS...SS....",
        ".....SS.SS.....",
        "......SSS......",
        ".....SS.SS.....",
        "....SS...SS....",
        "..YSS.....SSY..",
        "...YY.....YY...",
        "..YNY.....YNY..",
        ".NN.........NN.",
        "NN...........NN",
    ],
    'elite': [
        "R.............R",
        "RR...........RR",
        ".RR.WWWWWWW.RR.",
        "..RWWWWWWWWWR..",
        "..WWWWWWWWWWW..",
        ".WWWWWWWWWWWWW.",
        ".WWkkkWWWkkkWW.",
        ".WWkRkWWWkRkWW.",
        ".WWkkkWWWkkkWW.",
        ".WWWWWWkWWWWWW.",
        "..WWWWkkkWWWW..",
        "...WWWWWWWWW...",
        "...WkWkWkWkW...",
        "....WWWWWWW....",
    ],
    'blitz': [
        "......SSS......",
        ".......S.......",
        "....BBBBBBB....",
        "..BBWWWWWWWBB..",
        ".BBWWWWkWWWWBB.",
        ".BWWWWWkWWWWWB.",
        "BBWWWWWkWWWWWBB",
        "BWWWWWWkWWWWWWB",
        "BWWWWWWkkkkWWWB",
        "BWWWWWWWWWWWWWB",
        "BBWWWWWWWWWWWBB",
        ".BWWWWWWWWWWWB.",
        ".BBWWWWWWWWWBB.",
        "..BBWWWWWWWBB..",
        "....BBBBBBB....",
    ],
    'vault': [
        ".....YYY.YYY.....",
        "....YYYYYYYYY....",
        "..NNNNNNNNNNNNN..",
        ".NNNNNNNNNNNNNNN.",
        ".NNNNNNNNNNNNNNN.",
        "YYYYYYYYYYYYYYYYY",
        ".nnnnnnYYYnnnnnn.",
        ".NNNNNYYkYYNNNNN.",
        ".NNNNNNYkYNNNNNN.",
        ".NNNNNNYYYNNNNNN.",
        ".NNNNNNNNNNNNNNN.",
        "YYYYYYYYYYYYYYYYY",
    ],
    'event': [
        "...PPPPPPP...",
        "..PPPPPPPPP..",
        ".PPP.....PPP.",
        ".PPP.....PPP.",
        ".........PPP.",
        "........PPP..",
        ".......PPP...",
        "......PPP....",
        "......PPP....",
        "......PPP....",
        ".............",
        "......PPP....",
        "......PPP....",
    ],
    'depot': [
        "..........SS.SS",
        ".........SSS.SSS",
        ".........SS...SS",
        ".........SSS.SSS",
        "........SSSSSSS.",
        ".......SSSSSS...",
        "......SSSS......",
        ".....SSSS.......",
        "....SSSS........",
        "...SSSS.........",
        "..GGGG..........",
        ".GGGG...........",
        "GGGG............",
        "GGG.............",
        ".G..............",
    ],
    'shop': [
        "......NNN......",
        ".....NNNNN.....",
        "......YYY......",
        ".....NNNNN.....",
        "...NNNNNNNNN...",
        "..NNNNNNNNNNN..",
        ".NNNNNYYYNNNNN.",
        ".NNNNYYNNNNNNN.",
        "NNNNNNYYYNNNNNN",
        "NNNNNNNNNYYNNNN",
        "NNNNNNYYYYNNNNN",
        "NNNNNNNNYNNNNNN",
        ".NNNNNNNNNNNNN.",
        "..NNNNNNNNNNN..",
    ],
    'boss': [
        "Y.......Y.......Y",
        "YY.....YYY.....YY",
        "YYY...YYYYY...YYY",
        "YYYY.YYYYYYY.YYYY",
        "YYYYYYYYYYYYYYYYY",
        "YYYYYYYYYYYYYYYYY",
        "YYRRYYYYBBYYYYRRY",
        "YYRRYYYYBBYYYYRRY",
        "YYYYYYYYYYYYYYYYY",
        "yyyyyyyyyyyyyyyyy",
    ],
}

# ---------------------------------------------------------------- rendering


def normalize(rows):
    w = max(len(r) for r in rows)
    return [r.ljust(w, '.') for r in rows]


def shade(rows):
    """ASCII mask -> {(x, y): rgb} with per-region top-left bevel."""
    rows = normalize(rows)
    h, w = len(rows), len(rows[0])

    def at(x, y):
        if 0 <= x < w and 0 <= y < h:
            return rows[y][x]
        return '.'

    out = {}
    for y in range(h):
        for x in range(w):
            c = rows[y][x]
            if c == '.':
                continue
            if c in FIXED:
                out[(x, y)] = FIXED[c]
                continue
            ramp = RAMPS[c.upper()]
            if c.islower():
                tl = at(x, y - 1) != c or at(x - 1, y) != c
                out[(x, y)] = ramp[2] if tl else ramp[3]
                continue
            tl = at(x, y - 1) != c or at(x - 1, y) != c
            br = at(x, y + 1) != c or at(x + 1, y) != c
            br2 = at(x, y + 2) != c or at(x + 2, y) != c
            if tl and br:
                col = ramp[2]
            elif br:
                col = ramp[3]
            elif tl:
                col = ramp[0]
            elif br2:
                col = ramp[2]
            else:
                col = ramp[1]
            out[(x, y)] = col
    return out, w, h


def render_glyph(rows, box):
    """Shaded glyph + outline + drop shadow, centered in a box x box RGBA image."""
    px, w, h = shade(rows)
    img = Image.new('RGBA', (box, box), (0, 0, 0, 0))
    ox = (box - (w + 2)) // 2 + 1
    oy = (box - (h + 2)) // 2 + 1
    filled = {(x + ox, y + oy) for (x, y) in px}
    outline = set()
    for (x, y) in filled:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            q = (x + dx, y + dy)
            if q not in filled:
                outline.add(q)
    body = filled | outline
    for (x, y) in body:
        q = (x + 1, y + 1)
        if q not in body and 0 <= q[0] < box and 0 <= q[1] < box:
            img.putpixel(q, SHADOW + (255,))
    for (x, y) in outline:
        if 0 <= x < box and 0 <= y < box:
            img.putpixel((x, y), OUTLINE + (255,))
    for (x, y), col in px.items():
        img.putpixel((x + ox, y + oy), col + (255,))
    return img


# Aux-core relics reuse the native AmphiTank/AntiSkid/ShieldOfMoon/MemoryOfSea cookie glyphs
AUX_RELICS = {'aux_amphi': 5, 'aux_antiskid': 6, 'aux_moon_shield': 7, 'aux_memory_sea': 8}


def native_glyph(index):
    cookie = Image.open(os.path.join(SPRITES, 'Cookie.png')).convert('RGBA')
    cell = cookie.crop((index * 32, 0, index * 32 + 32, 32))
    glyph = Image.new('RGBA', (32, 32), (0, 0, 0, 0))
    for y in range(5, 27):
        for x in range(5, 27):
            glyph.putpixel((x, y), cell.getpixel((x, y)))
    return glyph


def load_extra_glyphs():
    """Expansion relic glyphs live in scripts/rl_glyphs/*.py (each defines GLYPHS = {relic_id: rows}),
    so content packs can add art without editing this file. Merged in filename order."""
    extra = {}
    folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rl_glyphs')
    if not os.path.isdir(folder):
        return extra
    for name in sorted(os.listdir(folder)):
        if not name.endswith('.py') or name.startswith('_'):
            continue
        scope = {}
        with open(os.path.join(folder, name), encoding='utf-8') as f:
            exec(compile(f.read(), name, 'exec'), scope)
        for k, v in scope.get('GLYPHS', {}).items():
            if k in RELICS or k in extra:
                raise SystemExit(f'duplicate glyph id {k} in {name}')
            extra[k] = v
    return extra


def main():
    # Frameless 22px glyphs (same art, no dashed frame) for small UI spots at integer scale
    glyphs = []
    for rid, cidx in AUX_RELICS.items():
        glyphs.append((rid, native_glyph(cidx).crop((5, 5, 27, 27))))
    for rid, rows in {**RELICS, **load_extra_glyphs()}.items():
        glyphs.append((rid, render_glyph(rows, 22)))
    for gid, rows in GUNS.items():
        glyphs.append((f'gun_{gid}', render_glyph(rows, 22)))
    for sid, rows in SUBS.items():
        glyphs.append((sid, render_glyph(rows, 22)))
    for n in range(25):
        glyphs.append((f'cookie_{n}', native_glyph(n).crop((5, 5, 27, 27))))
    gcols = 16
    grows = (len(glyphs) + gcols - 1) // gcols
    gsheet = Image.new('RGBA', (gcols * 22, grows * 22), (0, 0, 0, 0))
    glyph_index = {}
    for i, (key, img) in enumerate(glyphs):
        gsheet.alpha_composite(img, ((i % gcols) * 22, (i // gcols) * 22))
        glyph_index[key] = i
    gsheet.save(os.path.join(SPRITES, 'RlGlyphs.png'))

    node_keys = list(NODES.keys())
    nsheet = Image.new('RGBA', (len(node_keys) * 20, 20), (0, 0, 0, 0))
    node_index = {}
    for i, key in enumerate(node_keys):
        nsheet.alpha_composite(render_glyph(NODES[key], 20), (i * 20, 0))
        node_index[key] = i
    nsheet.save(os.path.join(SPRITES, 'RlNodes.png'))

    # Manifest entries (AssetLoader loads every sheet listed here)
    man_path = os.path.join(REPO, 'public', 'assets', 'manifest.json')
    with open(man_path, encoding='utf-8') as f:
        manifest = json.load(f)
    manifest['sprites']['RlGlyphs'] = {
        'index': 102, 'file': 'RlGlyphs.png', 'width': gsheet.width, 'height': gsheet.height,
        'patternWidth': 22, 'patternHeight': 22, 'cols': gcols, 'rows': grows, 'count': len(glyphs),
        'transparent': True, 'transparentColorRGB': [248, 0, 248],
    }
    manifest['sprites']['RlNodes'] = {
        'index': 101, 'file': 'RlNodes.png', 'width': nsheet.width, 'height': nsheet.height,
        'patternWidth': 20, 'patternHeight': 20, 'cols': len(node_keys), 'rows': 1, 'count': len(node_keys),
        'transparent': True, 'transparentColorRGB': [248, 0, 248],
    }
    with open(man_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write('\n')

    ts_path = os.path.join(REPO, 'src', 'mods', 'builtin', 'roguelike', 'render', 'iconAtlas.ts')
    with open(ts_path, 'w', encoding='utf-8') as f:
        f.write('// Generated by scripts/gen_rl_icons.py — do not edit by hand.\n\n')
        f.write(f'export const RL_GLYPHS_SHEET = {{ cell: 22, cols: {gcols}, width: {gsheet.width}, height: {gsheet.height} }} as const;\n')
        f.write(f'export const RL_NODES_SHEET = {{ cell: 20, cols: {len(node_keys)}, width: {nsheet.width}, height: {nsheet.height} }} as const;\n\n')
        f.write('/** RlGlyphs.png cell index by relic id / `gun_<MainGunId>` / `cookie_<CookieType>` */\n')
        f.write('export const RL_GLYPH: Readonly<Record<string, number>> = {\n')
        for k, v in glyph_index.items():
            f.write(f"  {k}: {v},\n")
        f.write('};\n\n')
        f.write('/** Glyph key per sub-weapon id (1 Rapid .. 5 Mine, 6 Mortar, 7 Arc, 8 Frost, 9 Laser) */\n')
        f.write("export const SUB_WEAPON_GLYPH: Readonly<Record<number, string>> = { 1: 'sub_rapid', 2: 'sub_fire', 3: 'sub_armor', 4: 'sub_explose', 5: 'sub_mine', 6: 'sub_mortar', 7: 'sub_arc', 8: 'sub_frost', 9: 'sub_laser' };\n\n")
        f.write('/** RlNodes.png cell index by sector NodeType */\n')
        f.write('export const RL_NODE_ICON: Readonly<Record<string, number>> = {\n')
        for k, v in node_index.items():
            f.write(f"  {k}: {v},\n")
        f.write('};\n')
    print(f'{len(glyphs)} glyphs, {len(node_keys)} nodes')


if __name__ == '__main__':
    main()
