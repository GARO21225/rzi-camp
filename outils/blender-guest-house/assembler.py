"""Copie les rendus dans l'application et réunit les positions (étages, chambres) : python assembler.py <dossier des rendus>"""
import json, pathlib, shutil, sys
src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(__file__).resolve().parents[2] / "frontend/src/assets/guesthouse"
dst.mkdir(parents=True, exist_ok=True)
pos = {"immeuble": {}, "appartement": {}}
for f in sorted(src.glob("*.webp")):
    genre, n = f.stem.rsplit("-", 1)
    if genre in pos and f.with_suffix(".json").exists():
        shutil.copy(f, dst / f.name)
        pos[genre][n] = json.loads(f.with_suffix(".json").read_text())
(dst / "positions.json").write_text(json.dumps(pos, separators=(",", ":")) + "\n")
print({k: sorted(v) for k, v in pos.items()})
