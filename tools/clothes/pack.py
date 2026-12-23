"""
Step 4 of the rider's clothes: the baked pictures as jpegs the game loads (every pixel keeps its own colour: these are directions).
The patterns' colours run on past their edges, or the black between them would show as a line where two are sewn together.
  python tools/clothes/pack.py .tmp-clothes public/models/clothes
"""
import os, sys
import numpy as np
from PIL import Image

src, out = sys.argv[1:3]


def picture(name, covered):
    a = np.asarray(Image.open(f'{src}/{name}.png').convert('RGB')).astype(np.float32); have = covered.copy(); a = a * have[..., None]
    for _ in range(40):
        s, n = np.zeros_like(a), np.zeros(have.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.roll(have, (dy, dx), (0, 1)); s += np.roll(a, (dy, dx), (0, 1)) * m[..., None]; n += m
        new = ~have & (n > 0); a[new] = s[new] / n[new][:, None]; have |= new
    return a


# (a direction is never black; where the first picture has nothing, no cloth lies)
covered = np.asarray(Image.open(f'{src}/normal-ride.png').convert('RGB')).astype(int).sum(2) > 40
normals = [picture(f'normal-{p}', covered) for p in ('ride', 'deep')]
for p, a in zip(('ride', 'deep'), normals):
    a = np.where(a.sum(2, keepdims=True) > 0, a, 128)
    Image.fromarray(a.round().astype(np.uint8)).save(f'{out}/{p}.jpg', quality=86, subsampling=0, optimize=True, progressive=True)
r, g = (Image.fromarray(picture(f'open-{p}', covered)[..., 0].round().astype(np.uint8)).resize((512, 512), Image.LANCZOS) for p in ('ride', 'deep'))
Image.merge('RGB', (r, g, g)).save(f'{out}/open.jpg', quality=84, subsampling=0, optimize=True, progressive=True)
for f in sorted(os.listdir(out)): print(f, os.path.getsize(f'{out}/{f}') // 1024, 'kB')
