"""
Builds public/models/rider.glb from a bought outfit fitted onto the Quaternius CC0 skeleton.

  blender --background --factory-startup --python tools/build_rider_outfit.py -- <Superhero_Male_FullBody.fbx> <Outfit.blend> <out.glb>

Outfit: "Red Snowboard Outfit Style 1" by CG StudioX (CGTrader, royalty-free licence). The bought
source files stay out of the repository (asset/rider-outfit/); only the built, re-coloured and
re-weighted game mesh is shipped.

Steps:
  - the outfit (A-pose, cm, facing -y) is turned to face +y and scaled to metres;
  - the skeleton's arms are lowered to the outfit's sleeves and that pose becomes the rest pose;
  - the jacket is lengthened to just above the knee and flares a little toward the hem;
  - skin weights come from the body's surface, sleeves are cleaned to arm bones only, and the
    jacket below the hip hangs from the pelvis and is carried by the thighs (as in build_rider.py);
  - the textures are sampled into vertex colour (shade, panel id) for src/render/RiderSkin.ts,
    which paints the real colours; UVs are rescaled to the shared fabric normal map's density.
Blender axes here: x = left(-)/right(+), y = front, z = up, metres.
"""
import bpy, bmesh, sys, math
import numpy as np
from mathutils import Vector, Matrix

fbx, blend, out = sys.argv[sys.argv.index('--') + 1:][:3]
TARGET_TRIS = int(dict(a.split('=') for a in sys.argv if a.startswith('TRIS=')).get('TRIS', 20000))
REST = dict(a.split('=') for a in sys.argv if a.startswith('REST=')).get('REST', 'A')
HEM_Z = 0.62        # jacket hem: just above the knee (knee joint at 0.54)
STRETCH_TOP = 1.22  # the jacket body is stretched below this height
HIP_Z = 0.95
FLARE = 0.16

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx)
arm = bpy.data.objects['Armature']
body = bpy.data.objects['SuperHero_Male']
for o in list(bpy.data.objects):
    if o not in (arm, body):
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = arm
arm.select_set(True); body.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

def merge(obj, dst, srcs):
    vg = obj.vertex_groups
    idx = {vg[s].index for s in srcs if s in vg}
    d = vg[dst]
    for v in obj.data.vertices:
        add = sum(g.weight for g in v.groups if g.group in idx)
        if add > 0: d.add([v.index], add, 'ADD')
    for s in srcs:
        if s in vg: vg.remove(vg[s])

drop = []
for s in ('l', 'r'):
    fingers = [b.name for b in arm.data.bones if b.name.endswith('_' + s) and b.name.split('_')[0] in ('index', 'middle', 'ring', 'pinky', 'thumb')]
    toes = [b.name for b in arm.data.bones if b.name.endswith('_' + s) and b.name.startswith('ball')]
    merge(body, 'lowerarm_' + s, ['hand_' + s] + fingers)
    merge(body, 'foot_' + s, toes)
    drop += fingers + toes

# ---------------------------------------------------------------- outfit in, facing the body
with bpy.data.libraries.load(blend) as (src, dst):
    dst.objects = [n for n in src.objects if n.startswith('Mesh_')]
parts = {}
for o in dst.objects:
    bpy.context.scene.collection.objects.link(o)
    o.data = o.data.copy()
    o.matrix_world = Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Scale(0.01, 4) @ o.matrix_world
    o.data.transform(o.matrix_world); o.matrix_world = Matrix.Identity(4)
    # The bought mesh is cut into hundreds of pieces at its UV seams: weld them, so every later step
    # (weights, stretching, push-out, smoothing) moves one connected surface and no seam can open.
    wb = bmesh.new(); wb.from_mesh(o.data)
    n0 = len(wb.verts)
    bmesh.ops.remove_doubles(wb, verts=wb.verts[:], dist=0.0005)
    wb.to_mesh(o.data); wb.free()
    zs = [v.co.z for v in o.data.vertices]
    parts['jacket' if min(zs) > 0.5 else 'pants'] = o
    print('welded', o.name, n0, '->', len(o.data.vertices))
jacket, pants = parts['jacket'], parts['pants']

# Images of each part's material, read small (a vertex colour per vertex needs no more).
def images(o):
    nt = o.material_slots[0].material.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    def walk(sock):
        for l in sock.links:
            n = l.from_node
            if n.type == 'TEX_IMAGE': return n.image
            for i in n.inputs:
                r = walk(i)
                if r: return r
        return None
    base = walk(bsdf.inputs['Base Color'])
    group = next(n for n in nt.nodes if n.type == 'GROUP' and 'Occlusion' in n.inputs)
    return base, walk(group.inputs['Occlusion'])

def pixels(img, n=1024):
    img = img.copy(); img.scale(n, n)
    a = np.empty(n * n * 4, np.float32); img.pixels.foreach_get(a)
    return a.reshape(n, n, 4)

def sample(px, uv):
    n = px.shape[0]
    x = int((uv[0] % 1) * (n - 1)); y = int((uv[1] % 1) * (n - 1))
    return px[y, x, :3]

# Centre the outfit on the body: the pants' legs over the thigh bones, front to back.
thigh = (arm.data.bones['thigh_l'].head_local + arm.data.bones['thigh_r'].head_local) / 2
leg_y = sum(v.co.y for v in pants.data.vertices if 0.5 < v.co.z < 0.8) / max(1, sum(1 for v in pants.data.vertices if 0.5 < v.co.z < 0.8))
shift = Vector((0, thigh.y - leg_y + 0.01, 0))
for o in (jacket, pants): o.data.transform(Matrix.Translation(shift))

# ---------------------------------------------------------------- arms down into the sleeves
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='POSE')
for s, sx in (('l', -1), ('r', 1)):
    vs = [v.co for v in jacket.data.vertices]
    # From the shoulder joint to the middle of the cuff (the sleeve's lowest ring).
    bone = arm.data.bones['upperarm_' + s]
    far = [c for c in vs if c.x * sx > 0.3]
    zc = min(c.z for c in far)
    cuff = [c for c in far if c.z < zc + 0.06]
    b = sum(cuff, Vector()) / len(cuff)
    want = (b - bone.head_local).normalized()
    have = (bone.tail_local - bone.head_local).normalized()
    r = have.rotation_difference(want).to_matrix()
    m = bone.matrix_local.to_3x3()
    pb = arm.pose.bones['upperarm_' + s]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = (m.inverted() @ r @ m).to_quaternion()
    print('arm', s, 'lowered by', round(math.degrees(have.angle(want)), 1), 'cuff', tuple(round(x, 3) for x in b), 'reach', round((b - bone.head_local).length, 3))
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.update()
bpy.context.view_layer.objects.active = body
mod = next(m for m in body.modifiers if m.type == 'ARMATURE')
bpy.ops.object.modifier_apply(modifier=mod.name)
# The skeleton keeps its T-pose rest (RiderSkin's solver is tuned to it): the body now stands in the
# outfit's A-pose only to hand its weights over; the finished clothes are carried back to the T-pose.
APOSE = {n: arm.pose.bones[n].rotation_quaternion.copy() for n in ('upperarm_l', 'upperarm_r')}
GROUPS = [g.name for g in body.vertex_groups]
GI = {n: i for i, n in enumerate(GROUPS)}
B = {b.name: (b.head.copy(), b.tail.copy()) for b in arm.pose.bones}

def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length, t

# ---------------------------------------------------------------- colours from the textures
RED, YOKE, PIPE, RIB, ZIP, PANTS = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0
def bake(o, base_panel):
    base, ao = images(o)
    px, pao = pixels(base), pixels(ao)
    me = o.data
    uvl = me.uv_layers.active.data
    acc = [Vector() for _ in me.vertices]; occ = [0.0] * len(me.vertices); cnt = [0] * len(me.vertices)
    for p in me.polygons:
        for li in p.loop_indices:
            vi = me.loops[li].vertex_index
            acc[vi] += Vector(sample(px, uvl[li].uv)); occ[vi] += float(sample(pao, uvl[li].uv)[0]); cnt[vi] += 1
    cols = [a / max(1, c) for a, c in zip(acc, cnt)]
    occ = [a / max(1, c) for a, c in zip(occ, cnt)]
    lum = [0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z for c in cols]
    sat = [(max(c) - min(c)) / max(1e-4, max(c)) for c in cols]
    ref = sorted(l for l, s in zip(lum, sat) if s > 0.35)
    ref = ref[int(len(ref) * 0.8)] if ref else 1.0  # bright cloth = shade 1
    attr = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, (l, s) in enumerate(zip(lum, sat)):
        pid, shade = base_panel, min(1.0, l / ref)
        if s < 0.3:
            # Grey islands are the lining, seen only inside the cuffs and hem; near-black is zip and cuff bands.
            pid, shade = (ZIP, 0.8) if l < 0.03 else (base_panel, 0.9)
        shade *= 0.6 + 0.4 * occ[i]  # the outfit's own baked occlusion carries its folds and seams
        attr.data[i].color = (max(0.3, min(1.0, shade)), pid, 0, 1)
    me.color_attributes.active_color = attr
    print('bake', o.name, 'ref', round(ref, 3), 'sat quartiles', np.percentile(sat, [5, 25, 50]).round(2), 'lum', np.percentile(lum, [5, 50, 95]).round(3), 'ao', np.percentile(occ, [5, 50, 95]).round(2))
bake(jacket, RED)
bake(pants, PANTS)

# ---------------------------------------------------------------- baggy pants
# The bought pants are slim: each leg is pushed out to at least a loose round tube about its own
# axis, widest at the thigh, that stacks over the boot; the waist (under the jacket) is left alone.
def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)
def interp(pts, x):
    if x <= pts[0][0]: return pts[0][1]
    for (a, va), (b, vb) in zip(pts, pts[1:]):
        if x <= b: return va + (vb - va) * (x - a) / (b - a)
    return pts[-1][1]
for v in pants.data.vertices:
    x, y, z = v.co
    w = 1 - smooth(0.82, 0.95, z)
    if w <= 0: continue
    side = 1 if x >= 0 else -1
    xc = side * abs(B['calf_r'][0].x)
    yc = interp([(0.1, B['calf_r'][1].y), (0.54, B['calf_r'][0].y), (0.95, B['thigh_r'][0].y)], z)
    R = interp([(0.08, 0.112), (0.3, 0.118), (0.54, 0.12), (0.85, 0.13)], z)
    r = math.hypot(x - xc, y - yc)
    t = max(r, R + 0.25 * (r - R)) if r < R else r + 0.012
    k_ = 1 + (t / max(r, 0.01) - 1) * w
    x, y = xc + (x - xc) * k_, yc + (y - yc) * k_
    if x * side < 0.004: x = side * 0.004  # the legs meet at the inseam instead of crossing
    v.co = (x, y, z)

# ---------------------------------------------------------------- neck tube
# The outfit's collar is low and there is no body: a charcoal base-layer collar fills the neck from
# the jacket's opening up into the helmet's gaiter.
nb = bmesh.new()
nc = (B['neck_01'][0] + B['neck_01'][1]) / 2
bmesh.ops.create_cone(nb, cap_ends=False, segments=16, radius1=0.068, radius2=0.058, depth=0.16)
bmesh.ops.translate(nb, verts=nb.verts, vec=Vector((0, nc.y + 0.005, 1.52)))
nuv = nb.loops.layers.uv.new('UVMap')
for f in nb.faces:
    for l in f.loops: l[nuv].uv = (math.atan2(l.vert.co.x, l.vert.co.y) / math.tau + 0.5, l.vert.co.z)
bmesh.ops.triangulate(nb, faces=nb.faces[:])
nme = bpy.data.meshes.new('neck'); nb.to_mesh(nme); nb.free()
neck = bpy.data.objects.new('neck', nme); bpy.context.scene.collection.objects.link(neck)
ca = nme.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
for i, v in enumerate(nme.vertices): ca.data[i].color = (0.7 + 0.25 * smooth(1.45, 1.6, v.co.z), RED, 0, 1)

# ---------------------------------------------------------------- the long jacket
def sleeve_t(c):
    """How far along the arm a point sits (0 at the shoulder), or None if it belongs to the body."""
    s = 'l' if c.x < 0 else 'r'
    ua, ue = B['upperarm_' + s]; la, le = B['lowerarm_' + s]
    d1, t1 = seg_dist(c, ua, ue); d2, _ = seg_dist(c, la, le)
    if abs(c.x) < 0.2: return None
    if min(d1, d2) < 0.12 and (d2 < d1 or t1 > 0.12): return 1.0 if d2 < d1 else t1
    return None

hem0 = min(v.co.z for v in jacket.data.vertices if sleeve_t(v.co) is None)
k = (STRETCH_TOP - HEM_Z) / (STRETCH_TOP - hem0)
cy = sum(v.co.y for v in jacket.data.vertices if abs(v.co.z - 1.0) < 0.05) / max(1, sum(1 for v in jacket.data.vertices if abs(v.co.z - 1.0) < 0.05))
is_sleeve = [sleeve_t(v.co) is not None for v in jacket.data.vertices]
print('sleeve verts', sum(is_sleeve), 'of', len(is_sleeve), 'shoulder', [tuple(round(x, 3) for x in B['upperarm_r'][i]) for i in (0, 1)], 'lowerarm', [tuple(round(x, 3) for x in B['lowerarm_r'][i]) for i in (0, 1)])
for v, sl in zip(jacket.data.vertices, is_sleeve):
    x, y, z = v.co
    if sl or z >= STRETCH_TOP: continue
    z = STRETCH_TOP - (STRETCH_TOP - z) * k
    f = (STRETCH_TOP - z) / (STRETCH_TOP - HEM_Z)
    g = 1 + FLARE * f * f
    v.co = (x * g, cy + (y - cy) * g, z)
print('jacket hem', round(hem0, 3), '->', HEM_Z, 'stretch', round(k, 2))

# XXL fit: the body of the shell is let out about the spine (a uniform scale keeps pockets and zips flat).
for v, sl in zip(jacket.data.vertices, is_sleeve):
    if not sl: v.co = (v.co.x * 1.07, cy + (v.co.y - cy) * 1.07, v.co.z)

# The long jacket stays outside the pants: anything below the chest that falls inside them, or
# closer than the standoff, is pushed out along the pants' surface normal.
from mathutils.bvhtree import BVHTree
pbm = bmesh.new(); pbm.from_mesh(pants.data); pbm.normal_update()
tree = BVHTree.FromBMesh(pbm)
STANDOFF = 0.03
for _ in range(3):
    for v, sl in zip(jacket.data.vertices, is_sleeve):
        if sl or v.co.z > 1.12: continue
        hit, n, _, d = tree.find_nearest(v.co)
        if hit is None: continue
        off = (v.co - hit).dot(n)
        if off < STANDOFF: v.co = v.co + n * (STANDOFF - off)
pbm.free()
jb = bmesh.new(); jb.from_mesh(jacket.data)
low = [v for v, sl in zip(jb.verts, is_sleeve) if not sl and v.co.z < 1.1]
for _ in range(4):
    bmesh.ops.smooth_vert(jb, verts=low, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
jb.to_mesh(jacket.data); jb.free()

# ---------------------------------------------------------------- one mesh, fewer triangles
for o in (jacket, pants, neck):
    sl = o.data.attributes.new('sleeve', 'FLOAT', 'POINT')
    for i, v in enumerate(o.data.vertices):
        sl.data[i].value = 1.0 if (o is jacket and is_sleeve[i]) else 0.0
    jk = o.data.attributes.new('isjacket', 'FLOAT', 'POINT')
    for i in range(len(o.data.vertices)): jk.data[i].value = 1.0 if o is not pants else 0.0
bpy.ops.object.select_all(action='DESELECT')
jacket.select_set(True); pants.select_set(True); neck.select_set(True)
bpy.context.view_layer.objects.active = jacket
bpy.ops.object.join()
cloth = jacket
cloth.name = 'RiderCloth'; cloth.data.name = 'RiderCloth'
for s in list(cloth.material_slots): pass
cloth.data.materials.clear()
tris = len(cloth.data.polygons)
if tris > TARGET_TRIS:
    dm = cloth.modifiers.new('dec', 'DECIMATE'); dm.ratio = TARGET_TRIS / tris; dm.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = cloth
    bpy.ops.object.modifier_apply(modifier='dec')

# ---------------------------------------------------------------- skin weights
me = cloth.data
for n in GROUPS: cloth.vertex_groups.new(name=n)
dt = cloth.modifiers.new('dt', 'DATA_TRANSFER')
dt.object = body; dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'; dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
bpy.context.view_layer.objects.active = cloth
bpy.ops.object.modifier_apply(modifier='dt')
bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=3)
bpy.ops.object.mode_set(mode='OBJECT')

ARM = {f'{p}_{s}' for p in ('upperarm', 'lowerarm', 'hand') for s in 'lr'}
sleeve = me.attributes['sleeve'].data; isj = me.attributes['isjacket'].data
for v in me.vertices:
    c = v.co
    w = {cloth.vertex_groups[g.group].name: g.weight for g in v.groups if g.weight > 1e-4}
    if isj[v.index].value > 0.5 and sleeve[v.index].value > 0.5:
        # A sleeve moves with its arm only: no rib or hip weight tearing it at the armpit.
        s = 'l' if c.x < 0 else 'r'
        t = sleeve_t(c) or 1.0
        keep = {n: x for n, x in w.items() if n.endswith('_' + s) and (n in ARM or n.startswith('clavicle'))} or {'upperarm_' + s: 1.0}
        # Near the shoulder seam the sleeve blends into the body's weights, so the seam never creases.
        k_ = (lambda u: u * u * (3 - 2 * u))(max(0.0, min(1.0, t / 0.55)))
        w = {n: (1 - k_) * w.get(n, 0) + k_ * keep.get(n, 0) for n in set(w) | set(keep)}
    elif isj[v.index].value > 0.5 and c.z > 1.2 and abs(c.x) > 0.1:
        # Body just inside the shoulder seam: lifts a little with the arm, so the seam rolls instead of folding.
        s = 'l' if c.x < 0 else 'r'
        d = (c - B['upperarm_' + s][0]).length
        a_ = 0.35 * max(0.0, 1 - d / 0.14)
        if a_ > 0:
            w = {n: x * (1 - a_) for n, x in w.items()}
            w['upperarm_' + s] = w.get('upperarm_' + s, 0) + a_
    elif isj[v.index].value > 0.5 and c.z < HIP_Z + 0.06:
        # Below the hip the jacket hangs from the pelvis and is carried by the thighs, more at the front and the hem.
        f = max(0.0, min(1.0, (HIP_Z - c.z) / (HIP_Z - HEM_Z)))
        front = max(0.0, min(1.0, (c.y - cy) / 0.12 * 0.5 + 0.5))
        T = min(1.0, f / (0.6 - 0.45 * front)) ** 0.6 * (0.55 + 0.45 * front)
        L = 1 - (lambda t: t * t * (3 - 2 * t))(max(0.0, min(1.0, (c.x + 0.07 + 0.13 * (1 - front)) / (0.14 + 0.26 * (1 - front)))))
        skirt = {'pelvis': 1 - T}
        if T * L > 0: skirt['thigh_l'] = T * L
        if T * (1 - L) > 0: skirt['thigh_r'] = T * (1 - L)
        blend_k = max(0.0, min(1.0, (HIP_Z + 0.06 - c.z) / 0.08))
        w = {n: (1 - blend_k) * w.get(n, 0) + blend_k * skirt.get(n, 0) for n in set(w) | set(skirt)}
    # Four strongest bones, normalised (glTF).
    top = sorted(w.items(), key=lambda kv: -kv[1])[:4]
    tot = sum(x for _, x in top) or 1
    for g in list(v.groups): cloth.vertex_groups[g.group].remove([v.index])
    for n, x in top:
        if x / tot > 1e-3: cloth.vertex_groups[n].add([v.index], x / tot, 'REPLACE')

# Fabric normal map density: one uv unit per metre, as the lofted clothes had.
uvl = me.uv_layers.active.data
r3 = ru = 0.0
for p in me.polygons:
    li = list(p.loop_indices)
    for a_, b_ in zip(li, li[1:] + li[:1]):
        r3 += (me.vertices[me.loops[a_].vertex_index].co - me.vertices[me.loops[b_].vertex_index].co).length
        ru += (uvl[a_].uv - uvl[b_].uv).length
scale = r3 / max(ru, 1e-6)
for l in uvl: l.uv = l.uv * scale
for n in ('sleeve', 'isjacket'): me.attributes.remove(me.attributes[n])
for p in me.polygons: p.use_smooth = True
me.color_attributes.render_color_index = me.color_attributes.find('Color')

bpy.data.objects.remove(body, do_unlink=True)
cloth.parent = arm
if REST == 'T':
    # Carry the clothes from the A-pose back to the skeleton's T-pose rest.
    for n, q in APOSE.items(): arm.pose.bones[n].rotation_quaternion = q.inverted()
    am = cloth.modifiers.new('Armature', 'ARMATURE'); am.object = arm
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = cloth
    bpy.ops.object.modifier_apply(modifier='Armature')
    for pb in arm.pose.bones: pb.rotation_quaternion = (1, 0, 0, 0); pb.rotation_euler = (0, 0, 0)
else:
    # The outfit's A-pose becomes the skeleton's rest: no re-posing of the cloth at all.
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = arm; arm.select_set(True)
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.update()

# ---------------------------------------------------------------- proportions
# Short legs, big torso (LEG_S and TORSO_S in src/render/RiderModel.ts): everything below the hip
# joints is squashed toward the ground, everything above grows about the hips. Weights are kept.
LEG_S, TORSO_S = 0.88, 1.1
HJ = arm.data.bones['thigh_l'].head_local.z
YC0 = arm.data.bones['pelvis'].head_local.y
def prop(p):
    x, y, z = p
    if z <= HJ: return Vector((x, y, z * LEG_S))
    k = 1 + (TORSO_S - 1) * min(1.0, (z - HJ) / 0.12)  # widths grow in over the belly: no step at the hips
    return Vector((x * k, YC0 + (y - YC0) * k, HJ * LEG_S + (z - HJ) * TORSO_S))
for v in cloth.data.vertices: v.co = prop(v.co)
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = arm; arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for eb in arm.data.edit_bones:
    eb.head, eb.tail = prop(eb.head), prop(eb.tail)
bpy.ops.object.mode_set(mode='OBJECT')
# Arms: shorter than the torso's growth would make them (ARM_S in RiderModel.ts), shrunk toward
# their shoulder joints; a cloth vertex follows by how much of it hangs on that arm.
ARM_S = 0.9
a_k = ARM_S / TORSO_S
SH = {s: arm.data.bones['upperarm_' + s].head_local.copy() for s in 'lr'}
ARMB = {s: {n + '_' + s for n in ('upperarm', 'lowerarm', 'hand')} for s in 'lr'}
for v in cloth.data.vertices:
    for s in 'lr':
        w = sum(g.weight for g in v.groups if cloth.vertex_groups[g.group].name in ARMB[s])
        if w > 0: v.co = v.co + ((SH[s] + (v.co - SH[s]) * a_k) - v.co) * w
bpy.ops.object.mode_set(mode='EDIT')
for eb in arm.data.edit_bones:
    for s in 'lr':
        if eb.name in ARMB[s]:
            eb.head, eb.tail = SH[s] + (eb.head - SH[s]) * a_k, SH[s] + (eb.tail - SH[s]) * a_k
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.update()
am = cloth.modifiers.new('Armature', 'ARMATURE'); am.object = arm
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for n in drop: arm.data.edit_bones.remove(arm.data.edit_bones[n])
bpy.ops.object.mode_set(mode='OBJECT')
for n in drop:
    if n in cloth.vertex_groups: cloth.vertex_groups.remove(cloth.vertex_groups[n])
cloth.select_set(True)
if len(sys.argv) > sys.argv.index('--') + 4:
    bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index('--') + 4])

props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
want = dict(filepath=out, export_format='GLB', use_selection=True, export_skins=True, export_animations=False, export_materials='NONE',
            export_yup=True, export_normals=True, export_texcoords=True, export_apply=False, export_morph=False,
            export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_all_vertex_colors=False)
bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k == 'filepath' or k in props})
hz = arm.data.bones['thigh_l'].head_local.z
fr = [v.co for v in me.vertices if abs(v.co.x) < 0.06 and v.co.z > hz + 0.4]
print('NECK collar front top above hip', round(max((c.z for c in fr if c.y > 0), default=0) - hz, 3), 'Head bone above hip', round(arm.data.bones['Head'].head_local.z - hz, 3), 'hip z', round(hz, 3))
print('BUILT verts', len(me.vertices), 'tris', len(me.polygons), 'bones', len(arm.data.bones), 'uv scale', round(scale, 2))
