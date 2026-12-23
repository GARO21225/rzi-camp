cd /tmp/claude-0/s/836523478071/scratchpad/blender
for n in 4 6 5 3 2 7 1; do env/bin/python facade.py 1600 1000 64 out/immeuble-$n.png soir 2.75 $n >/dev/null 2>out/err-f$n.txt; env/bin/python post.py out/immeuble-$n.png out/immeuble-$n.webp 84; echo facade $n; done
for n in 3 2 4 1; do env/bin/python plan.py 1400 960 80 out/appartement-$n.png x $n >/dev/null 2>out/err-p$n.txt; env/bin/python -c "from PIL import Image; Image.open('out/appartement-$n.png').save('out/appartement-$n.webp',quality=86,method=6)"; echo plan $n; done
