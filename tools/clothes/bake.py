"""
Step 3 of the rider's clothes: from the fine folded cloth of fold.py to what the game loads.

  blender -b --factory-startup --python tools/clothes/bake.py -- .tmp-clothes public/models/clothes

The game's own coarse jacket and pants take the big folds as two offsets a point (riding pose, deep pose);
the fine folds go into pictures of the cloth's direction (object space, one a pose) and of how open it lies
to the sky (red: riding, green: deep). Writes clothes.bin (see src/render/Clothes.ts) and three pictures (.png in the
first folder; pack.py makes the jpegs).
"""
import bpy, sys, json, os, struct
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
opt = dict(a.split('=') for a in sys.argv if '=' in a)
SIZE = int(opt.get('SIZE', 1024))
cut = json.load(open(os.path.join(src, 'cut.json')))
folds = [np.load(os.path.join(src, f'fold-{p}.npz')) for p in ('ride', 'deep')]
arr = lambda g, k, w, t=np.float64: np.array(g[k], dtype=t).reshape(-1, w)
fine, game = cut['fine'], cut['game']
FP, FN, FI = arr(fine, 'position', 3), arr(fine, 'normal', 3), arr(fine, 'index', 3, int)
P, N, I = arr(game, 'position', 3), arr(game, 'normal', 3), arr(game, 'index', 3, int)
def soft(q, tri, turns=2):
    """The solver's pits taken out: each point a little toward the middle of its neighbours, then back out by nearly as much."""
    e = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]); e = np.unique(np.concatenate([e, e[:, ::-1]]), axis=0)
    n = np.bincount(e[:, 0], minlength=len(q))[:, None]
    for _ in range(turns):
        for k in (0.5, -0.45):
            m = np.zeros_like(q); np.add.at(m, e[:, 0], q[e[:, 1]]); q = np.where(n > 0, q + k * (m / np.maximum(n, 1) - q), q)
    return q


def tucked(q):
    """The pants' ends drawn in round the boots, so that the cloth above stacks up over them."""
    leg = np.array([0.3, -0.85, 0.4]); leg /= np.linalg.norm(leg); side = np.where(FP[:, 2] < 0, -1.0, 1.0)[:, None]
    d = np.concatenate([np.full((len(q), 2), leg[:2]), leg[2] * side], 1); root = np.concatenate([np.zeros((len(q), 2)), 0.1 * side], 1)
    a = ((FP - root) * d).sum(1); x = np.clip((a - 0.82) / 0.05, 0, 1); f = 1 - 0.17 * x * x * (3 - 2 * x)
    f[np.setdiff1d(np.arange(len(q)), FI[fine['jacket'] // 3:][:fine['pants'] // 3])] = 1
    axis = root + ((q - root) * d).sum(1)[:, None] * d
    return axis + (q - axis) * f[:, None]


folds = [dict(rest=tucked(soft(f['rest'], FI)), open=f['open']) for f in folds]
FJ, FL, J, L = fine['jacket'] // 3, fine['pants'] // 3, game['jacket'] // 3, game['pants'] // 3
parts = [('jacket', FI[:FJ], np.r_[0:J, J + L:len(I)], 0.012), ('pants', FI[FJ:FJ + FL], np.r_[J:J + L], 0.016)]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def mesh(name, pos, tri, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata(pos.tolist(), [], tri.tolist()); me.update()
    if smooth: me.shade_smooth()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    return ob


# --- the big folds: what the fine cloth round each coarse point does on average
fold, sky = np.zeros((2, len(P), 3)), np.ones(len(P))
for name, ftri, tris, reach in parts:
    ids = np.unique(ftri); kd = KDTree(len(ids))
    for k, i in enumerate(ids): kd.insert(FP[i], k)
    kd.balance()
    for v in np.unique(I[tris]):
        near = [(ids[k], d) for _, k, d in kd.find_n(P[v], 28) if FN[ids[k]] @ N[v] > 0.2] or [(ids[kd.find(P[v])[1]], 0)]
        i = np.array([n[0] for n in near]); w = np.exp(-0.5 * (np.array([n[1] for n in near]) / reach) ** 2) + 1e-9
        for p in range(2): fold[p, v] = (w[:, None] * (folds[p]['rest'][i] - FP[i])).sum(0) / w.sum()
        sky[v] = (w * folds[0]['open'][i]).sum() / w.sum()

# The storm flap lies on the coarse jacket, wherever that goes.
from mathutils.bvhtree import BVHTree
JT = I[:J]; tree = BVHTree.FromPolygons(P.tolist(), JT.tolist())
for v in np.unique(I[J + L:]):
    hit, _, t, _ = tree.find_nearest(P[v]); a, b, c = JT[t]; h = np.array(hit)
    M = np.stack([P[a], P[b], P[c]], 1); w = np.linalg.lstsq(np.vstack([M, np.ones(3)]), np.r_[h, 1], rcond=None)[0]
    for p in range(2):
        A, B, C = P[a] + fold[p, a], P[b] + fold[p, b], P[c] + fold[p, c]; n = np.cross(B - A, C - A); n /= np.linalg.norm(n)
        fold[p, v] = w[0] * A + w[1] * B + w[2] * C + n * 0.007 - P[v]
print('big folds: at most', np.linalg.norm(fold, axis=2).max(1), 'm', flush=True)

# --- flat patterns: the front and the back of the body, of each sleeve and of each leg, and the flap
def limb(c, root, d, u):
    """Is a middle of a triangle on this limb's far half? (d along it, u the way its front half looks)"""
    side = np.where(c[:, 2] < 0, -1.0, 1.0); q = np.stack([c[:, 0], c[:, 1], c[:, 2] * side], 1) - root
    d = np.array(d) / np.linalg.norm(d); a = q @ d; r = q - a[:, None] * d
    return a, np.linalg.norm(r, axis=1), r @ np.array(u) > 0, side > 0


c = P[I].mean(1); chart = np.zeros(len(I), int)
a, r, front, right = limb(c, [0, 0.58, 0.19], [0.3, -0.53, 0.8], [1, 0, 0]); sleeve = (a > 0.07) & (r < 0.13) & (c[:, 1] > 0.2)
chart[:] = (c[:, 0] > 0) + 2 * (c[:, 1] > 0.665); chart[sleeve] = (10 + 2 * front + right)[sleeve]
a, r, front, right = limb(c, [0, 0, 0.1], [0.3, -0.85, 0.4], [1, 0, -0.3]); chart[J:J + L] = (20 + 2 * front + right)[J:J + L]; chart[J + L:] = 30
low = mesh('low', P, I)
at = {}
for t, tri in enumerate(low.data.polygons):
    for e in tri.edge_keys: at.setdefault(e, []).append(chart[t])
seam = np.array([len(set(at.get(tuple(sorted(e.vertices)), [0]))) > 1 for e in low.data.edges]); low.data.edges.foreach_set('use_seam', seam)
bpy.context.view_layer.objects.active = low; low.select_set(True)
low.data.uv_layers.new(name='uv')
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.0); bpy.ops.uv.average_islands_scale()
bpy.ops.uv.pack_islands(rotate=True, margin=0.008, shape_method='CONCAVE')
bpy.ops.object.mode_set(mode='OBJECT')
uv = np.empty(len(low.data.loops) * 2); low.data.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
low.select_set(False); bpy.data.objects.remove(low)
e, f = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]; turned = 0.5 * (e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0])
print('patterns fill', round(np.abs(turned).sum(), 2), 'of the square,', int((turned < 0).sum()), 'triangles lie wrong way round', flush=True)

scene.render.engine = 'CYCLES'; scene.cycles.samples = 4; scene.cycles.device = 'CPU'
scene.render.threads_mode = 'FIXED'; scene.render.threads = int(opt.get('THREADS', 4))
bk = scene.render.bake; bk.use_selected_to_active = True; bk.cage_extrusion = 0.012; bk.max_ray_distance = 0.03; bk.margin = 12; bk.margin_type = 'EXTEND'


def picture(name, fill):
    im = bpy.data.images.new(name, SIZE, SIZE, float_buffer=False); im.colorspace_settings.name = 'Non-Color'
    im.generated_color = fill
    return im


def lit(name, im, colour=None):
    """A material that bakes into `im`, and glows with a colour kept at the points."""
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree
    n = t.nodes.new('ShaderNodeTexImage'); n.image = im; t.nodes.active = n
    if colour:
        a = t.nodes.new('ShaderNodeVertexColor'); a.layer_name = colour; e = t.nodes.new('ShaderNodeEmission')
        t.links.new(a.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], next(x for x in t.nodes if x.type == 'OUTPUT_MATERIAL').inputs[0])
    return m


def normals(g, pose, q, I):
    """Which way the folded cloth `q` of cut `g` looks when posed, brought back so that the game's bones turn it there again."""
    B = np.array(cut[pose]).reshape(cut['steps'] + 1, -1, 12)[-1]; bone, w = arr(g, 'bone', 4, int), arr(g, 'weight', 4)
    M = np.einsum('vk,vkij->vij', w, B[bone][:, :, :9].reshape(*bone.shape, 3, 3)); q = np.einsum('vij,vj->vi', M, q) + np.einsum('vk,vki->vi', w, B[bone][:, :, 9:])
    t = q[I]; f = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); n = np.zeros_like(q)
    for k in range(3): np.add.at(n, I[:, k], f)
    n = np.einsum('vij,vj->vi', np.linalg.pinv(M), n)
    return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-12)


# Both cloths lie flat on each other in the cut's own pose, so that is where the pictures are taken: folded,
# a ray could hit the next fold. What the folded cloth looks like there is painted on the fine one first.
for p, pose in enumerate(('ride', 'deep')):
    normal, open_ = picture(f'normal-{pose}', (0.5, 0.5, 1, 1)), picture(f'open-{pose}', (1, 1, 1, 1))
    for k, (name, ftri, tris, _) in enumerate(parts):
        hi = mesh('hi', FP, ftri); o = folds[p]['open']; one = np.ones(len(o))
        for layer, value in (('open', np.stack([o, o, o, one], 1)), ('way', np.c_[normals(fine, pose, folds[p]['rest'], ftri) * 0.5 + 0.5, one])):
            hi.data.color_attributes.new(layer, 'FLOAT_COLOR', 'POINT').data.foreach_set('color', value.ravel())
        lo = mesh('lo', P, I[tris])
        lo.data.uv_layers.new(name='uv').data.foreach_set('uv', uv[tris].ravel())
        bk.use_clear = k == 0
        for layer, im in (('way', normal), ('open', open_)):
            hi.data.materials.clear(); hi.data.materials.append(lit('hi', im, layer)); lo.data.materials.clear(); lo.data.materials.append(lit('lo', im))
            for q in bpy.context.selected_objects: q.select_set(False)
            hi.select_set(True); lo.select_set(True); bpy.context.view_layer.objects.active = lo
            bpy.ops.object.bake(type='EMIT')
        bpy.data.objects.remove(hi); bpy.data.objects.remove(lo)
    for im in (normal, open_): im.filepath_raw = os.path.join(os.path.abspath(src), im.name + '.png'); im.file_format = 'PNG'; im.save()

# --- points: one for each place of a coarse point in the patterns
key = np.concatenate([I.reshape(-1, 1), np.round(uv.reshape(-1, 2) * 65535).astype(int)], 1)
uniq, index = np.unique(key, axis=0, return_inverse=True); index = index.ravel(); v = uniq[:, 0]
assert len(v) < 65536


short = lambda a, s: np.round(np.clip(a / s, -1, 1) * 32767).astype('<i2')
SPAN = float(np.abs(P).max()) * 1.001; FOLD = float(np.abs(fold).max()) * 1.001
blocks = [  # name, type, how many a point, data
    ('position', 'i2', 3, short(P[v], SPAN)), ('foldA', 'i2', 3, short(fold[0][v], FOLD)), ('foldB', 'i2', 3, short(fold[1][v], FOLD)),
    ('uv', 'u2', 2, uniq[:, 1:].astype('<u2')), ('index', 'u2', 1, index.astype('<u2')),
    ('normal', 'i1', 3, np.round(normals(game, 'ride', P + fold[0], I)[v] * 127).astype('i1')), ('tint', 'u1', 1, np.round(np.clip(arr(game, 'tint', 1)[v], 0, 1) * 255).astype('u1')), ('open', 'u1', 1, np.round(sky[v] * 255).astype('u1')),
    ('bone', 'u1', 4, arr(game, 'bone', 4, int)[v].astype('u1')), ('weight', 'u1', 4, np.round(arr(game, 'weight', 4)[v] * 255).astype('u1')),
]
head = {'points': len(v), 'indices': len(index), 'jacket': game['jacket'], 'pants': game['pants'], 'span': SPAN, 'fold': FOLD, 'bends': [cut['rideBends'], cut['deepBends']],
        'blocks': [[b[0], b[1], b[2]] for b in blocks]}
h = json.dumps(head).encode(); h += b' ' * (-len(h) % 4)
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, 'clothes.bin'), 'wb') as f:
    f.write(struct.pack('<I', len(h)) + h)
    for b in blocks:
        d = b[3].tobytes(); f.write(d + b'\0' * (-len(d) % 4))
print('points', len(P), '->', len(v), 'bytes', os.path.getsize(os.path.join(out, 'clothes.bin')), flush=True)
