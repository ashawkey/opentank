"""Charge Laser & Prism Striker relic glyphs. Same ASCII-mask format as gen_rl_icons.RELICS."""


def _pad(rows):
    w = max(len(r) for r in rows)
    return [r.ljust(w, '.') for r in rows]


GLYPHS = {k: _pad(v) for k, v in {
    # tall glowing purple/cyan capacitor cell with twin charge bars
    'laser_overcharge_cap': [
        ".....SSSSSS.....",
        "....SDDDDDDS....",
        "....SBBBBBBBS...",
        "...SDPPPPPPDS...",
        "...SDPW++WPDS...",
        "...SDPPPPPPDS...",
        "...SDDDDDDDDS...",
        "...SDBBBBBBDS...",
        "...SDBW++WBDS...",
        "...SDBBBBBBDS...",
        "...SDDDDDDDDS...",
        "...SDPPPPPPDS...",
        "...SDPW++WPDS...",
        "....SDDDDDDS....",
        ".....SSSSSS.....",
    ],
    # twin forward cyan/gold chevrons over a compact coil
    'laser_quick_charge': [
        "....AA....YY....",
        ".....AA....YY...",
        "......AA....YY..",
        "..DDD..AA....YY.",
        ".D+BBDAWAA..Y+YY",
        ".DBBBDAWWAA.YYYY",
        ".D+BBDAWAA..Y+YY",
        "..DDD..AA....YY.",
        "......AA....YY..",
        ".....AA....YY...",
        "....AA....YY....",
    ],
    # steel lens ring with a bright converging beam passing through
    'laser_focus_lens': [
        "......SSSS......",
        "....SSAAAASS....",
        "...SA+AAA+AS....",
        "..SAA......AAS..",
        "..SA........AS..",
        "BBSAWWWWWWWWASPP",
        "WWSA+WWWWWW+ASWW",
        "BBSAWWWWWWWWASPP",
        "..SA........AS..",
        "..SAA......AAS..",
        "...SA+AAA+AS....",
        "....SSAAAASS....",
        "......SSSS......",
    ],
    # triangular crystal prism splitting a beam into 3 rays
    'laser_prism_split': [
        ".......WW.......",
        "......WAAW......",
        ".....WA++AW...PP",
        "....WAA..AAW.PP.",
        "...WAA....AAWP..",
        "BBBWAA....AAWWWW",
        "WWWWAA....AAW+++",
        "BBBWAA....AAWWWW",
        "...WAA....AAWP..",
        "....WAA..AAW.PP.",
        ".....WAAAAW...PP",
        "....WWWWWWWW....",
    ],
    # sealed dark steel cube with a glowing emerald lock bar
    'sealed_blackbox': [
        "..DDDDDDDDDDDD..",
        ".DSSSSSSSSSSSSD.",
        ".DSddddddddddSD.",
        ".DSdDDDDDDDDdSD.",
        ".DSdDGGGGGGDdSD.",
        ".DSdDG+GG+GDdSD.",
        ".DSdDGGGGGGDdSD.",
        ".DSdDDDDDDDDdSD.",
        ".DSdDDYYYYDDdSD.",
        ".DSdDDYkkYDDdSD.",
        ".DSdDDDDDDDDdSD.",
        ".DSddddddddddSD.",
        ".DSSSSSSSSSSSSD.",
        "..DDDDDDDDDDDD..",
    ],
    # awakened emerald cube radiating bright green/white energy
    'awakened_blackbox': [
        "......G..G......",
        "...G.DDDDDD.G...",
        "..GGDGGGGGGDGG..",
        "..GDGG++++GGDG..",
        ".DDGG+WWWW+GGDD.",
        ".DGG+WW++WW+GGD.",
        ".DGG+W++++W+GGD.",
        ".DGG+WW++WW+GGD.",
        ".DDGG+WWWW+GGDD.",
        "..GDGG++++GGDG..",
        "..GGDGGGGGGDGG..",
        "...G.DDDDDD.G...",
        "......G..G......",
    ],
    # crimson skull-like blood sigil ringed in dark iron
    'bloodpact_sigil': [
        "....RRRRRRRR....",
        "..RRDDDDDDDDRR..",
        ".RDDrrrrrrrrDDR.",
        ".RDrrRRRRRRrrDR.",
        "RDrrRRkRRkRRrrDR",
        "RDrrRRkkRkRRrrDR",
        "RDrrRRRRRRRRrrDR",
        "RDrrRR+RR+RRrrDR",
        ".RDrrrRRRRrrrDR.",
        ".RDDrrrRRrrrDDR.",
        "..RRDDrrrrDDRR..",
        "....RRDDDDDR....",
        "......RRRR......",
    ],
}.items()}
