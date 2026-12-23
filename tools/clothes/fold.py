"""
Step 2 of the rider's clothes: real folds. The fine jacket and pants from export.ts are cut too big for the
wearer, then moved from the cut's own pose into `ride` or `deep` as Blender cloth, and left to settle.

  blender -b --factory-startup --python tools/clothes/fold.py -- .tmp-clothes ride|deep

Writes <dir>/fold-<pose>.npz: where every point of the fine mesh ends up, brought back through its bones into
the cut's own pose (so the game can move it with any pose), and how open each point is to the sky (shade).
Frame: x = chest, y = up, z = along the board, metres.
"""
import bpy, sys, json, os, struct, time
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

out, pose = sys.argv[sys.argv.index('--') + 1:][:2]
opt = dict(a.split('=') for a in sys.argv if '=' in a)
SETTLE = int(opt.get('SETTLE', 45))
cut = json.load(open(os.path.join(out, 'cut.json')))
STEPS = cut['steps']
bones = np.array(cut[pose], dtype=np.float64).reshape(STEPS + 1, -1, 12)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.gravity = (0, -9.81, 0)
scene.render.fps = 30
END = STEPS + SETTLE
scene.frame_start, scene.frame_end = 0, END

arr = lambda g, k, w, t=np.float64: np.array(g[k], dtype=t).reshape(-1, w)


def skinned(pos, bone, weight, B):
    """Points through the weighted bones, as the game does it; also the blended 3x3."""
    M = np.einsum('vk,vkij->vij', weight, B[bone][:, :, :9].reshape(*bone.shape, 3, 3))
    T = np.einsum('vk,vki->vi', weight, B[bone][:, :, 9:])
    return np.einsum('vij,vj->vi', M, pos) + T, M, T


def used(index, pos, *more):
    """Only the points these triangles use."""
    ids, inv = np.unique(index, return_inverse=True)
    return ids, inv.reshape(-1, 3), pos[ids], *[m[ids] for m in more]


def mesh_of(name, pos, tri):
    # Triangles come two to a grid square: squares make better cloth.
    faces, i = [], 0
    while i < len(tri):
        a = tri[i]
        if i + 1 < len(tri):
            b = tri[i + 1]
            if a[0] == b[0] and a[2] == b[1]:
                faces.append((a[0], a[1], a[2], b[2])); i += 2; continue
        faces.append(tuple(a)); i += 1
    me = bpy.data.meshes.new(name)
    me.from_pydata([Vector(p) for p in pos], [], [tuple(int(v) for v in f) for f in faces])
    me.update()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    print(name, len(pos), 'points', len(faces), 'faces', sum(len(f) == 4 for f in faces), 'squares', flush=True)
    return ob


def moved(ob, frames):
    """Move the object's points through these frames (a point cache file)."""
    path = os.path.join(os.path.abspath(out), f'{ob.name}-{pose}.pc2')
    with open(path, 'wb') as f:
        f.write(b'POINTCACHE2\0' + struct.pack('<iiffi', 1, len(ob.data.vertices), 0.0, 1.0, len(frames)))
        for p in frames: f.write(p.astype('<f4').tobytes())
    m = ob.modifiers.new('cache', 'MESH_CACHE')
    m.cache_format = 'PC2'; m.filepath = path; m.frame_start = 0; m.interpolation = 'NONE'
    m.forward_axis = 'POS_Y'; m.up_axis = 'POS_Z'


def frames_of(pos, bone, weight):
    return [skinned(pos, bone, weight, bones[min(k, STEPS)])[0] for k in range(END + 1)]


def collider(ob, thick):
    c = ob.modifiers.new('hit', 'COLLISION')
    ob.collision.thickness_outer = thick; ob.collision.thickness_inner = 0.02
    ob.collision.cloth_friction = 6; ob.collision.damping = 0.6


def cloth(ob, pin, grow, bend, mass=0.25):
    g = ob.vertex_groups.new(name='pin'); s = ob.vertex_groups.new(name='grow')
    lo, hi = grow.min(), grow.max()
    for i, (w, r) in enumerate(zip(pin, grow)):
        g.add([i], float(w), 'REPLACE'); s.add([i], float((r - lo) / max(1e-6, hi - lo)), 'REPLACE')
    m = ob.modifiers.new('cloth', 'CLOTH'); c, h = m.settings, m.collision_settings
    c.quality = int(opt.get('Q', 7)); c.mass = mass; c.air_damping = 2
    c.tension_stiffness = 20; c.compression_stiffness = 14; c.shear_stiffness = 4; c.bending_stiffness = bend
    c.tension_damping = c.compression_damping = c.shear_damping = 8; c.bending_damping = 0.8
    c.vertex_group_mass = 'pin'; c.pin_stiffness = 1.0
    c.vertex_group_shrink = 'grow'; c.shrink_min = -lo; c.shrink_max = -hi  # below nought = bigger than cut
    h.use_collision = True; h.collision_quality = 3; h.distance_min = 0.004; h.friction = 6 if hasattr(h, 'friction') else 5
    h.use_self_collision = opt.get('SELF', '1') == '1'; h.self_distance_min = 0.004; h.self_friction = 3
    m.point_cache.frame_start, m.point_cache.frame_end = 0, END


def run(ob):
    t = time.time(); r = None
    for f in range(0, END + 1):
        scene.frame_set(f)
        if f % 20 == 0: print(' frame', f, round(time.time() - t), 's', flush=True)
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).data
    p = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', p)
    return p.reshape(-1, 3)


step = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
F = cut['fine']
P, BO, WE, I = arr(F, 'position', 3), arr(F, 'bone', 4, int), arr(F, 'weight', 4), arr(F, 'index', 3, int)
J, N = F['jacket'] // 3, F['pants'] // 3
final = P.copy()

legs = cut['legs']; lp, lb, lw = arr(legs, 'position', 3), arr(legs, 'bone', 4, int), arr(legs, 'weight', 4)
legs_ob = mesh_of('legs', lp, arr(legs, 'index', 3, int)); moved(legs_ob, frames_of(lp, lb, lw)); collider(legs_ob, 0.004)

# --- pants: held at the waist and where the hem sits on the boot; far too long, so they stack up there
ids, tri, p, b, w = used(I[J:J + N], P, BO, WE)
LEG = np.array([0.3, -0.85, 0.4]); LEG /= np.linalg.norm(LEG)
along = np.abs(p[:, 2]) * LEG[2] + p[:, 0] * LEG[0] + p[:, 1] * LEG[1]
pin = np.maximum(step((p[:, 1] - 0.0) / 0.06), step((along - 0.855) / 0.03)); pin = np.maximum(pin, 0.015)
grow = 0.07 + 0.1 * step((along - 0.45) / 0.3)
pants = mesh_of('pants', p, tri); moved(pants, frames_of(p, b, w)); cloth(pants, pin, grow, float(opt.get('BEND', 1.2)))
q = run(pants)
posed = {}
def back(ids, q, b, w):
    s, M, T = skinned(P[ids], b, w, bones[STEPS])
    print(' moved on average', np.linalg.norm(q - s, axis=1).mean(), 'at most', np.linalg.norm(q - s, axis=1).max(), flush=True)
    d = np.einsum('vij,vj->vi', np.linalg.pinv(M), q - s)
    final[ids] = P[ids] + d
back(ids, q, b, w)
# (under the jacket the pants stay as cut: slim, or their folds would lie outside of it before it falls)
bare = step((along - 0.25) / 0.14)[:, None]
final[ids] = p + (final[ids] - p) * bare
posed['pants'] = (skinned(final[ids], b, w, bones[STEPS])[0], tri, ids)

# --- jacket: over the wearer and the folded pants
if opt.get('ONLY') != 'pants':
    bpy.data.objects.remove(pants)
    s0, M0, T0 = skinned(p, b, w, bones[STEPS]); rest = final[ids]
    drawn = mesh_of('drawn', rest, tri); moved(drawn, [skinned(rest, b, w, bones[min(k, STEPS)])[0] for k in range(END + 1)]); collider(drawn, 0.004)
    bpy.data.objects.remove(legs_ob)
    ch = cut['chest']; cp, cb, cw = arr(ch, 'position', 3), arr(ch, 'bone', 4, int), arr(ch, 'weight', 4)
    chest = mesh_of('chest', cp, arr(ch, 'index', 3, int)); moved(chest, frames_of(cp, cb, cw)); collider(chest, 0.004)
    ids, tri, p, b, w = used(I[:J], P, BO, WE)
    ARM = np.array([0.3, -0.53, 0.8]); ARM /= np.linalg.norm(ARM)
    a = p[:, 0] * ARM[0] + (p[:, 1] - 0.58) * ARM[1] + (np.abs(p[:, 2]) - 0.19) * ARM[2]
    off = np.linalg.norm(p - np.stack([a * ARM[0], 0.58 + a * ARM[1], (0.19 + a * ARM[2]) * np.sign(p[:, 2])], 1), axis=1)
    cuff = step((a - 0.475) / 0.03) * (off < 0.12)
    neck = step((p[:, 1] - 0.655) / 0.03) * (np.hypot(p[:, 0], p[:, 2]) < 0.125)
    sack = step((-0.09 - p[:, 0]) / 0.04) * step((p[:, 1] - 0.5) / 0.05)
    pin = np.maximum.reduce([cuff, neck, 0.3 * sack, np.full(len(p), 0.012)])
    arm = step((a - 0.05) / 0.1) * (off < 0.12)
    grow = 0.03 + 0.035 * arm + 0.05 * step((a - 0.3) / 0.12) * (off < 0.12)
    jacket = mesh_of('jacket', p, tri); moved(jacket, frames_of(p, b, w)); cloth(jacket, pin, grow, float(opt.get('STIFF', 18)))
    q = run(jacket)
    back(ids, q, b, w); posed['jacket'] = (q, tri, ids)

# --- shade: how much of the sky each point sees past the folded clothes
allp = np.concatenate([v[0] for v in posed.values()]); n0 = 0; tris = []
for v in posed.values(): tris.append(v[1] + n0); n0 += len(v[0])
tree = BVHTree.FromPolygons(allp.tolist(), np.concatenate(tris).tolist())
open_ = np.ones(len(P)); rng = np.random.default_rng(3)
R = rng.normal(size=(40, 3)); R /= np.linalg.norm(R, axis=1)[:, None]
for q, tri, ids in posed.values():
    fn = np.cross(q[tri[:, 1]] - q[tri[:, 0]], q[tri[:, 2]] - q[tri[:, 0]]); vn = np.zeros_like(q)
    for k in range(3): np.add.at(vn, tri[:, k], fn)
    vn /= np.linalg.norm(vn, axis=1)[:, None] + 1e-12
    for i in range(len(q)):
        d = R + vn[i] * 1.02; o = Vector(q[i] + vn[i] * 0.003); hit = 0.0
        for r in d:
            h = tree.ray_cast(o, Vector(r).normalized(), 0.35)[3]
            if h is not None: hit += 1 - h / 0.35
        open_[ids[i]] = 1 - hit / len(d)
np.savez(os.path.join(out, f'fold-{pose}.npz'), rest=final, open=open_)
if opt.get('SAVE'): bpy.ops.wm.save_as_mainfile(filepath=os.path.join(os.path.abspath(out), f'fold-{pose}.blend'))
print('done', pose, flush=True)
