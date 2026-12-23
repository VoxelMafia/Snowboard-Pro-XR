"""
Step 4 of the rider's clothes: the baked pictures as jpegs the game loads (every pixel keeps its own colour: these are directions).
  python tools/clothes/pack.py .tmp-clothes public/models/clothes
"""
import os, sys
from PIL import Image

src, out = sys.argv[1:3]
for p in ('ride', 'deep'):
    Image.open(f'{src}/normal-{p}.png').convert('RGB').save(f'{out}/{p}.jpg', quality=86, subsampling=0, optimize=True, progressive=True)
r, g = (Image.open(f'{src}/open-{p}.png').convert('RGB').getchannel(0).resize((512, 512), Image.LANCZOS) for p in ('ride', 'deep'))
Image.merge('RGB', (r, g, g)).save(f'{out}/open.jpg', quality=84, subsampling=0, optimize=True, progressive=True)
for f in sorted(os.listdir(out)): print(f, os.path.getsize(f'{out}/{f}') // 1024, 'kB')
