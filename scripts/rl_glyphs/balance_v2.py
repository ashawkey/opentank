"""Balance v2 relic glyphs (magazine / mortar relics). Same ASCII-mask format as gen_rl_icons.RELICS."""


def _pad(rows):
    w = max(len(r) for r in rows)
    return [r.ljust(w, '.') for r in rows]


GLYPHS = {k: _pad(v) for k, v in {
    # fat round drum magazine, shell bases visible around the rim
    'extended_drum': [
        ".....DDDDDD.....",
        "...DDYYDDYYDD...",
        "..DYYDDDDDDYYD..",
        ".DYDDSSSSSSDDYD.",
        ".DDDSSSSSSSSDDD.",
        "DYDSSSDDDDSSSDYD",
        "DYDSSDDkkDDSSDYD",
        "DDDSSDkkkkDSSDDD",
        "DDDSSDkkkkDSSDDD",
        "DYDSSDDkkDDSSDYD",
        "DYDSSSDDDDSSSDYD",
        ".DDDSSSSSSSSDDD.",
        ".DYDDSSSSSSDDYD.",
        "..DYYDDDDDDYYD..",
        "...DDYYDDYYDD...",
        ".....DDDDDD.....",
    ],
    # one big red-tipped slug towering over a row of small shells
    'last_round': [
        "........RR........",
        ".......RRRR.......",
        ".......RRRR.......",
        "......RRRRRR......",
        "......YYYYYY......",
        "......YYYYYY......",
        "SS.SS.YYYYYY.SS.SS",
        "YY.YY.YYYYYY.YY.YY",
        "YY.YY.YYYYYY.YY.YY",
        "YY.YY.YYYYYY.YY.YY",
        "YY.YY.YYYYYY.YY.YY",
        "yy.yy.yyyyyy.yy.yy",
    ],
    # box magazine inside a burst shock ring
    'reload_shock': [
        "....B...BB...B....",
        ".B...BBB..BBB...B.",
        "..BBB........BBB..",
        "..B....DDDD....B..",
        ".B.....DYYD.....B.",
        "BB.....DDDD.....BB",
        "B.....DDDDDD.....B",
        "B.....DSSSSD.....B",
        "B.....DSSSSD.....B",
        "BB....DSSSSD....BB",
        ".B....DSSSSD....B.",
        "..B...DDDDDD...B..",
        "..BBB........BBB..",
        ".B...BBB..BBB...B.",
        "....B...BB...B....",
    ],
    # single glowing hot shell with a spark at the tip
    'first_round': [
        "..........Y.....",
        "...........Y..Y.",
        ".......WW...YY..",
        "......WWWW.YYYY.",
        "......OWWO...YY.",
        ".....OOWWOO.Y..Y",
        ".....OOOOOO.....",
        ".....OOOOOO.....",
        ".....YYYYYY.....",
        ".....YYYYYY.....",
        ".....YYYYYY.....",
        ".....YYYYYY.....",
        ".....YYYYYY.....",
        ".....YYYYYY.....",
        "....OOOOOOOO....",
        "....oooooooo....",
    ],
    # box magazine with a green plus
    'quick_top_off': [
        "..DDDD............",
        "..DYYD.....GGG....",
        "..DDDD.....GGG....",
        ".DDDDDD..GGGGGGG..",
        ".DSSSSD..GGGGGGG..",
        ".DSSSSD..GGGGGGG..",
        ".DSSSSD....GGG....",
        ".DSSSSD....GGG....",
        ".DSSSSD...........",
        ".DSSSSD...........",
        ".DSSSSD...........",
        ".DDDDDD...........",
    ],
    # stubby mortar tube, dashed lob arc, target ring
    'mortar_battery': [
        "........WW.WW.......",
        "......W.......W.....",
        "....W...........W...",
        "....................",
        "..DDDDD..........W..",
        "..DkkkD.............",
        "..DDDDD.............",
        "..DDDDD........RRR..",
        "...DDD........RRRRR.",
        "...DDD.......RR...RR",
        ".NNNNNNN.....RR.R.RR",
        ".nnnnnnn.....RR...RR",
        "..............RRRRR.",
        "...............RRR..",
    ],
}.items()}
