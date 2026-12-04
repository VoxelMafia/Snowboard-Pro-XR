"""
Builds public/models/rider.glb from the Quaternius "Universal Base Characters" Superhero Male (CC0).

  blender --background --factory-startup --python tools/build_rider.py -- <Superhero_Male_FullBody.fbx> <out.glb>

The body itself is not exported: its surface is turned into the rider's clothes, which keep the body's
skin weights, so they move on a real human skeleton.
  - jacket: torso and arms pushed out into a loose boxy shell, plus a skirt extruded from the hips
    to mid thigh (weighted to pelvis and thighs so it lies over the legs in a crouch)
  - pants: legs pushed out to straight baggy tubes that stack over the boots; they end inside the
    skirt, since the jacket hides the rest
Vertex colour carries (shade, panel id) for src/render/RiderSkin.ts, which paints the real colours.
Blender axes here: x = left(-)/right(+), y = front, z = up, metres, T-pose.
"""
import bpy, bmesh, sys, math
from mathutils import Vector

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src)
arm = bpy.data.objects['Armature']
body = bpy.data.objects['SuperHero_Male']
for o in list(bpy.data.objects):
    if o not in (arm, body):
        bpy.data.objects.remove(o, do_unlink=True)
bpy.context.view_layer.objects.active = arm
arm.select_set(True); body.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# Panel ids, in steps of 0.2 (decoded in RiderSkin.ts).
RED, YOKE, PIPE, RIB, ZIP, PANTS = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0
HIP_Z, HEM_Z, COLLAR_Z, WRIST_X = 0.93, 0.755, 1.565, 0.69
ARM_Y, ARM_Z = -0.068, 1.456
LEG_X = 0.114
PANTS_TOP = 0.91
YOKE_Z, YOKE_X = 1.385, 0.375  # the shoulder yoke ends here on the body and down the sleeve

def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)

def interp(pts, x):
    if x <= pts[0][0]: return pts[0][1]
    for (a, va), (b, vb) in zip(pts, pts[1:]):
        if x <= b: return va + (vb - va) * (x - a) / (b - a)
    return pts[-1][1]

# Fingers and hand skin into the forearm, toes into the foot: sleeves and cuffs need no more.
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
GROUPS = [g.name for g in body.vertex_groups]
GI = {n: i for i, n in enumerate(GROUPS)}

def cut(bm, co, no, outer=False, inner=False, only=None):
    faces = [f for f in bm.faces if only is None or only(f.calc_center_median())]
    geom = list({v for f in faces for v in f.verts}) + list({e for f in faces for e in f.edges}) + faces
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=Vector(co), plane_no=Vector(no), clear_outer=outer, clear_inner=inner)

def relax(bm, n, f=0.5):
    for _ in range(n):
        bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=f, use_axis_x=True, use_axis_y=True, use_axis_z=True)

def layers(bm):
    for l in list(bm.loops.layers.uv):
        if l.name != 'UVMap': bm.loops.layers.uv.remove(l)
    uv = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    col = bm.verts.layers.float_color.get('Color') or bm.verts.layers.float_color.new('Color')
    return uv, col

def set_uv(face, uv, fn, scale):
    us = [fn(l.vert.co) for l in face.loops]
    if max(u for u, _ in us) - min(u for u, _ in us) > 0.5:
        us = [(u + 1 if u < 0.5 else u, v) for u, v in us]
    for l, (u, v) in zip(face.loops, us):
        l[uv].uv = (u * scale, v)

# ---------------------------------------------------------------- jacket
jb = bmesh.new(); jb.from_mesh(body.data)
cut(jb, (0, 0, HIP_Z), (0, 0, 1), inner=True)
cut(jb, (0, 0, COLLAR_Z), (0, 0, 1), outer=True)
cut(jb, (WRIST_X, 0, 0), (1, 0, 0), outer=True)
cut(jb, (-WRIST_X, 0, 0), (-1, 0, 0), outer=True)
jb.normal_update()
for v in jb.verts: v.co += v.normal * 0.045
relax(jb, 4)
YC = sum(v.co.y for v in jb.verts if v.co.z < HIP_Z + 0.03) / max(1, sum(1 for v in jb.verts if v.co.z < HIP_Z + 0.03))

def shape_jacket():
    for v in jb.verts:
        x, y, z = v.co
        wa = smooth(0.22, 0.32, abs(x))
        # Boxy body: no waist, at least this wide and deep from the hips to the chest.
        k = (1 - smooth(1.28, 1.44, z)) * (1 - wa)
        # Deeper at the seat, so the back of the jacket and the skirt hang as one smooth curve.
        depth = 0.158 + (0.04 * (1 - smooth(1.0, 1.2, z)) if y < YC else 0)
        e = math.hypot(x / 0.215, (y - YC) / depth)
        if e < 1 and k > 0:
            s = 1 + (1 / max(e, 0.05) - 1) * k
            x, y = x * s, YC + (y - YC) * s
        # Loose sleeves: at least this round about the arm's axis, tapering to the cuff.
        if wa > 0:
            R = interp([(0.25, 0.092), (0.46, 0.08), (0.6, 0.07), (WRIST_X, 0.064)], abs(x))
            r = math.hypot(y - ARM_Y, z - ARM_Z)
            if r < R:
                s = 1 + (R / max(r, 0.01) - 1) * wa
                y, z = ARM_Y + (y - ARM_Y) * s, ARM_Z + (z - ARM_Z) * s
        v.co = (x, y, z)
shape_jacket()
relax(jb, 1, 0.35)
shape_jacket()
for v in jb.verts:  # the cut edges stay flat after smoothing
    if v.is_boundary and v.co.z < HIP_Z + 0.02: v.co.z = HIP_Z

# Crisp panel lines: edge loops 2 mm apart where the colour changes.
for z in (YOKE_Z - 0.027, YOKE_Z - 0.025, YOKE_Z, YOKE_Z + 0.002):
    cut(jb, (0, 0, z), (0, 0, 1), only=lambda c: abs(c.x) < 0.3)
for x in (YOKE_X, YOKE_X + 0.002, YOKE_X + 0.025, YOKE_X + 0.027, 0.655, 0.657):
    cut(jb, (x, 0, 0), (1, 0, 0)); cut(jb, (-x, 0, 0), (1, 0, 0))
for x in (0.012, 0.014):  # the zip, on the front only
    cut(jb, (x, 0, 0), (1, 0, 0), only=lambda c: c.y > YC); cut(jb, (-x, 0, 0), (1, 0, 0), only=lambda c: c.y > YC)

# Skirt: rings extruded from the hip line down to mid thigh, flaring a little.
dl = jb.verts.layers.deform.verify()
ring = jb.verts.layers.float.new('ring')
bxl = jb.verts.layers.float.new('bx')
for v in jb.verts: v[bxl] = v.co.x
edges = [e for e in jb.edges if e.is_boundary and all(abs(v.co.z - HIP_Z) < 1e-4 for v in e.verts)]
base = {}
for e in edges:
    for v in e.verts: base[(round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))] = (v.co.x, v.co.y)
for f in (0.12, 0.25, 0.38, 0.51, 0.64, 0.77, 0.88, 0.93, 0.935, 1.0):
    ret = bmesh.ops.extrude_edge_only(jb, edges=edges)
    nv = [g for g in ret['geom'] if isinstance(g, bmesh.types.BMVert)]
    nvs = set(nv)
    edges = [g for g in ret['geom'] if isinstance(g, bmesh.types.BMEdge) and g.verts[0] in nvs and g.verts[1] in nvs]
    nb = {}
    for v in nv:
        bx, by = base[(round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))]
        v.co = (bx * (1 + 0.2 * f), YC + (by - YC) * (1 + 0.2 * f) + 0.02 * f, HIP_Z - f * (HIP_Z - HEM_Z))
        nb[(round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))] = (bx, by)
        v[ring] = f; v[bxl] = bx
        # The skirt hangs from the pelvis and is carried by the thighs, more at the front and the hem.
        front = max(0.0, min(1.0, (by - YC) / 0.12 * 0.5 + 0.5))
        T = 0.94 * min(1.0, f / (0.75 - 0.5 * front)) ** 0.7 * (0.45 + 0.55 * front)
        L = 1 - smooth(-0.2, 0.2, bx)  # a wide hand-over between the thighs: no ridge down the middle
        dv = v[dl]; dv.clear()
        dv[GI['pelvis']] = 1 - T
        if T * L > 0: dv[GI['thigh_l']] = T * L
        if T * (1 - L) > 0: dv[GI['thigh_r']] = T * (1 - L)
    base = nb
bmesh.ops.recalc_face_normals(jb, faces=jb.faces[:])

juv, jcol = layers(jb)
for v in jb.verts:
    x, y, z = v.co
    ax, bx, f = abs(x), abs(v[bxl]), v[ring]
    sleeve = ax > 0.215 and z > ARM_Z - 0.11 and f == 0  # arm and shoulder cap; below the armpit it is body
    pid = RED
    if (not sleeve and z > YOKE_Z + 0.001) or (sleeve and ax < YOKE_X + 0.001): pid = YOKE
    elif (not sleeve and z > YOKE_Z - 0.026) or (sleeve and ax < YOKE_X + 0.026): pid = PIPE
    if sleeve and ax > 0.656: pid = RIB
    if f > 0.932: pid = RIB
    if bx < 0.0125 and y > YC and z < 1.52: pid = ZIP
    shade = 1 - 0.3 * smooth(0.9, 1.0, f) - 0.25 * smooth(1.5, COLLAR_Z, z)
    if 0.2 < ax < 0.34 and z < ARM_Z - 0.03: shade -= 0.3 * (1 - abs(ax - 0.27) / 0.07)  # armpit
    v[jcol] = (max(0.3, shade), pid, 0, 1)
for face in jb.faces:
    face.smooth = True
    c = face.calc_center_median()
    if abs(c.x) > 0.27: set_uv(face, juv, lambda p: (math.atan2(p.y - ARM_Y, p.z - ARM_Z) / math.tau + 0.5, abs(p.x)), 0.5)
    else: set_uv(face, juv, lambda p: (math.atan2(p.x, -(p.y - YC)) / math.tau + 0.5, p.z), 1.25)

# ---------------------------------------------------------------- pants
pb = bmesh.new(); pb.from_mesh(body.data)
cut(pb, (0, 0, PANTS_TOP), (0, 0, 1), outer=True)  # the jacket covers everything above: nothing there to poke through it
cut(pb, (0, 0, 0.035), (0, 0, 1), inner=True)
pb.normal_update()
for v in pb.verts: v.co += v.normal * 0.03
relax(pb, 3)

def shape_pants():
    for v in pb.verts:
        x, y, z = v.co
        side = 1 if x >= 0 else -1
        wl = 1 - smooth(0.84, 0.93, z)
        if wl > 0:
            xc = side * LEG_X
            yc = interp([(0.087, -0.087), (0.542, -0.036)], z)
            R = interp([(0.035, 0.122), (0.25, 0.125), (0.54, 0.121), (0.85, 0.13)], z)
            r = math.hypot(x - xc, y - yc)
            t = max(R, r + 0.012)
            t = min(t, R + 0.012 + 0.2 * smooth(0.12, 0.3, z))  # a round cuff: no foot shape at the hem
            s = 1 + (t / max(r, 0.01) - 1) * wl
            x, y = xc + (x - xc) * s, yc + (y - yc) * s
        if x * side < 0.004: x = side * 0.004  # the legs meet at the inseam instead of crossing
        v.co = (x, y, z)
shape_pants()
relax(pb, 1, 0.35)
shape_pants()

puv, pcol = layers(pb)
for v in pb.verts:
    x, y, z = v.co
    inner = max(0.0, 1 - abs(x) / 0.09) * smooth(0.3, 0.6, z)
    v[pcol] = (1 - 0.35 * inner - 0.2 * (1 - smooth(0.035, 0.1, z)), PANTS, 0, 1)
for face in pb.faces:
    face.smooth = True
    c = face.calc_center_median()
    xc = LEG_X if c.x >= 0 else -LEG_X
    set_uv(face, puv, lambda p: (math.atan2(p.x - xc, -(p.y + 0.05)) / math.tau + 0.5, p.z), 0.78)
bmesh.ops.recalc_face_normals(pb, faces=pb.faces[:])

# ---------------------------------------------------------------- one mesh, one skin
tmp = bpy.data.meshes.new('tmp'); pb.to_mesh(tmp); pb.free()
jb.from_mesh(tmp)
bmesh.ops.triangulate(jb, faces=jb.faces[:])
me = bpy.data.meshes.new('RiderCloth'); jb.to_mesh(me); jb.free()
cloth = bpy.data.objects.new('RiderCloth', me)
bpy.context.scene.collection.objects.link(cloth)
for n in GROUPS: cloth.vertex_groups.new(name=n)
cloth.parent = arm
cloth.modifiers.new('Armature', 'ARMATURE').object = arm
me.color_attributes.active_color = me.color_attributes['Color']
me.color_attributes.render_color_index = me.color_attributes.find('Color')
bpy.data.objects.remove(body, do_unlink=True)

bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for n in drop: arm.data.edit_bones.remove(arm.data.edit_bones[n])
bpy.ops.object.mode_set(mode='OBJECT')
cloth.select_set(True)

props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
want = dict(filepath=out, export_format='GLB', use_selection=True, export_skins=True, export_animations=False, export_materials='NONE',
            export_yup=True, export_normals=True, export_texcoords=True, export_apply=False, export_morph=False,
            export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_all_vertex_colors=False)
bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k == 'filepath' or k in props})
print('BUILT verts', len(me.vertices), 'tris', len(me.polygons), 'bones', len(arm.data.bones), 'ignored export options', [k for k in want if k != 'filepath' and k not in props])
