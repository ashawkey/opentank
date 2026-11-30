"""Event-expansion relic glyphs (v3). Named zz_ so existing atlas indices stay stable."""


def _pad(rows):
    w = max(len(r) for r in rows)
    return [r.ljust(w, '.') for r in rows]


GLYPHS = {k: _pad(v) for k, v in {
    # small courier radio mast with signal arcs
    'courier_beacon': [
        ".......++.......",
        "......+BB+......",
        "......+BB+......",
        ".....+BBBB+.....",
        "....+B+BB+B+....",
        "...+B..BB..B+...",
        "..+B...BB...B+..",
        ".+B....BB....B+.",
        "..+B...BB...B+..",
        "...+B..BB..B+...",
        "....+B+BB+B+....",
        ".....+BBBB+.....",
        ".......BB.......",
        ".......BB.......",
        "......+BB+......",
        ".....+BBBB+....."
    ],
    # ration tin with a green cross
    'field_rations': [
        "..YYYYYYYYYYYY..",
        ".YCCCCCCCCCCCCY.",
        ".YCWWWWWWWWWWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWGGGGGGGGWCY.",
        ".YCWWWWWWWWWWCY.",
        ".YCCCCCCCCCCCCY.",
        "..YYYYYYYYYYYY..",
        "....SS....SS....",
        "....SS....SS....",
        "....SS....SS....",
        "................"
    ],
    # wax seal with a ribbon
    'quartermaster_seal': [
        ".....RRRRRR.....",
        "...RRYYYYYYRR...",
        "..RYYYYYYYYYYR..",
        ".RYYYRRRRRRYYYR.",
        ".RYYRWWWWWWRYYR.",
        ".RYYRWYRRYWRYYR.",
        ".RYYRWYRRYWRYYR.",
        ".RYYRWWWWWWRYYR.",
        ".RYYYRRRRRRYYYR.",
        "..RYYYYYYYYYYR..",
        "...RRYYYYYYRR...",
        ".....RRRRRR.....",
        "......RRRR......",
        ".....RR..RR.....",
        "....RR....RR....",
        "................"
    ],
    # beacon with radiating arcs
    'relay_beacon': [
        "....B....B....B.",
        ".....B..B..B....",
        "......BBBB......",
        ".....BBBBBB.....",
        "....BB+BB+BB....",
        "....BBBkkBBB....",
        "....BB+BB+BB....",
        ".....BBBBBB.....",
        "......BBBB......",
        "......BBBB......",
        ".....BBBBBB.....",
        "....BBBBBBBB....",
        "...BBBBBBBBBB...",
        "..BBBBBBBBBBBB..",
        "................",
        "................"
    ],
    # signed contract with a gold seal
    'promise_broker': [
        "..CCCCCCCCCCCC..",
        ".CYYYYYYYYYYYYC.",
        ".CYWWWWWWWWWWYC.",
        ".CYWkkkkkkkkWYC.",
        ".CYWkYYYYYYkWYC.",
        ".CYWkYkkkkYkWYC.",
        ".CYWkYYYYYYkWYC.",
        ".CYWkkkkkkkkWYC.",
        ".CYWWWWWWWWWWYC.",
        ".CYYYYYYYYYYYYC.",
        "..CCCCCCCCCCCC..",
        "....R......R....",
        "...RRR....RRR...",
        "..RRRR....RRRR..",
        "................",
        "................"
    ],
    # armored fire-control core
    'command_core': [
        ".....DDDDDD.....",
        "...DDBBBBBBDD...",
        "..DBBB+BB+BBBD..",
        ".DBBBBBBBBBBBBD.",
        ".DBB+BBBBBB+BBBD",
        ".DBBBBBkkBBBBBD.",
        ".DBBBBBkkBBBBBD.",
        ".DBB+BBBBBB+BBBD",
        ".DBBBBBBBBBBBBD.",
        "..DBBB+BB+BBBD..",
        "...DDBBBBBBDD...",
        ".....DDDDDD.....",
        "....D......D....",
        "...DD......DD...",
        "................",
        "................"
    ],
    # war chest with gold filling
    'war_chest': [
        "..DDDDDDDDDDDD..",
        ".DYYYYYYYYYYYYD.",
        ".DYOOOOOOOOOOYD.",
        ".DYOYYYYYYYYOYD.",
        ".DYOYkkkkkkYOOD.",
        ".DYOYYYYYYYYOYD.",
        ".DYOOOOOOOOOOYD.",
        ".DYYYYYYYYYYYYD.",
        ".DDDDDDDDDDDDDD.",
        ".DYYYYYYYYYYYYD.",
        ".DYOOOOOOOOOOYD.",
        ".DYOYYYYYYYYOYD.",
        ".DYOYYYYYYYYOYD.",
        ".DYOOOOOOOOOOYD.",
        ".DDDDDDDDDDDDDD.",
        "................"
    ],
    # cursed ledger with red eye
    'cursed_magpie_ledger': [
        "..PPPPPPPPPPPP..",
        ".PYYYYYYYYYYYYP.",
        ".PYWWWWWWWWWWYP.",
        ".PYWkkkkkkkkWYP.",
        ".PYWkRRRRRRkWYP.",
        ".PYWkRWWWWRkWYP.",
        ".PYWkRWWWWRkWYP.",
        ".PYWkRRRRRRkWYP.",
        ".PYWkkkkkkkkWYP.",
        ".PYWWWWWWWWWWYP.",
        ".PYYYYYYYYYYYYP.",
        "..PPPPPPPPPPPP..",
        "....R......R....",
        "...RRR....RRR...",
        "................",
        "................"
    ],
}.items()}
