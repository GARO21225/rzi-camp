"""Police d'icônes au trait (24/12/2026) : les emojis de l'application s'affichent en une seule couleur, celle du texte, au lieu des
emojis colorés du téléphone. Noto Emoji (licence OFL), réduite aux signes utilisés par l'écran et par les messages du serveur.
    python outils/icones/fabriquer.py NotoEmoji.ttf      (pip install fonttools brotli)
À relancer quand un nouvel emoji entre dans l'application : sinon il reste en couleur (tests/style.test.js le signale)."""
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.varLib.instancer import instantiateVariableFont

RACINE = pathlib.Path(__file__).resolve().parents[2]
EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\u23E9-\u23FA\u231A\u231B]")
# Restent en couleur : la couleur EST l'information (état vert, orange, rouge…)
COULEUR = set("🔴🟢🟡🟠🔵🟣🟤⚫⚪🟥🟩🟨🟧🟦🟪⬛⬜")


def utilises():
    out = set()
    for motif in ("frontend/src/**/*.js", "frontend/src/**/*.jsx", "backend/**/*.py"):
        for p in RACINE.glob(motif):
            if "node_modules" not in p.parts:
                out |= set(EMOJI.findall(p.read_text(encoding="utf-8", errors="ignore")))
    return out - COULEUR


if __name__ == "__main__":
    f = instantiateVariableFont(TTFont(sys.argv[1]), {"wght": 500})
    voulus = utilises() & {chr(c) for c in f.getBestCmap()}
    o = subset.Options(flavor="woff2", layout_features=["*"], notdef_outline=True, hinting=False)
    s = subset.Subsetter(o)
    s.populate(unicodes=[ord(c) for c in voulus] + [0xFE0F, 0x200D])
    s.subset(f)
    # « ⚠ » + U+FE0F demande la version couleur : on déclare que cette police sait aussi la dessiner, sinon le téléphone reprend la sienne
    cmap = f.getBestCmap()
    t = CmapSubtable.newSubtable(14)
    t.platformID, t.platEncID, t.language, t.cmap = 0, 5, 0, {}
    t.uvsDict = {0xFE0F: [(c, None) for c in sorted(cmap) if c > 0x2000 and c not in (0xFE0F, 0x200D)]}
    f["cmap"].tables = [x for x in f["cmap"].tables if x.format != 14] + [t]
    dossier = RACINE / "frontend/src/assets/polices"
    f.flavor = "woff2"
    f.save(dossier / "icones.woff2")
    codes = sorted(ord(c) for c in voulus)
    plages, i = [], 0
    while i < len(codes):
        j = i
        while j + 1 < len(codes) and codes[j + 1] == codes[j] + 1:
            j += 1
        plages.append(f"U+{codes[i]:X}" + (f"-{codes[j]:X}" if j > i else ""))
        i = j + 1
    faces = "\n".join(f"@font-face {{ font-family: '{n}'; src: url('./icones.woff2') format('woff2'); font-display: swap; unicode-range: {', '.join(plages)}; }}"
                      for n in ("Icones", "IBM Plex Sans", "JetBrains Mono", "Inter", "Space Grotesk"))
    (dossier / "icones.css").write_text(f"/* Fabriqué par outils/icones/fabriquer.py : ne pas modifier à la main. Noto Emoji, licence OFL (OFL.txt). */\n{faces}\n", encoding="utf-8")
    print(len(codes), "icônes,", (dossier / "icones.woff2").stat().st_size // 1024, "Ko ; absents :", "".join(sorted(utilises() - voulus)))
