"""박승마을·101동 환경 소품을 처음부터 만든다(맵 하나에 glb 하나).

    blender -b -P assets/blender/props.py -- --map parkseung \
        --out apps/client/public/models/props-parkseung.glb --renders assets/blender/renders

glb 최상위에 kind마다 빈 노드 하나(이름 = kind). 그 아래 `<kind>_body`(공용 재질 PropColor, 버텍스 컬러),
필요하면 `<kind>_glow`(PropGlow), 글자·사진 면(캔버스 텍스처용 메시, UV 0~1)이 붙는다.
원점은 바닥 중앙(계단만 한가운데 높이 1.2), 앞면은 Blender -Y(= glTF +Z), 크기는 PROP_FOOTPRINTS.
"""

import glob
import json
import math
import os
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__를 남기지 않는다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Euler, Matrix, Vector  # noqa: E402

import common as C  # noqa: E402

V = Vector
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

# ---------- 색 (sRGB) ----------

COL = {
    "black": "#2b2b30", "white": "#f4f2ec", "offwhite": "#e8e4d8", "gray": "#9a9a9a",
    "darkgray": "#4a4a4f", "stone": "#b8b2a6", "stone_dark": "#8f8a80", "concrete": "#c4c0b6",
    "wood_dark": "#6b4423", "wood": "#8b5a2b", "wood_light": "#b07a4a", "mustard": "#c9a43a",
    "roof_red": "#c0392b", "roof_brown": "#7a4a2a", "wall_a": "#f3e3c3", "wall_b": "#a9d3e9",
    "wall_c": "#f6c48f", "trim": "#ffffff", "door": "#7b4b2a", "glass": "#9fd3f0",
    "leaf": "#57b947", "leaf_light": "#79cf5a", "leaf_dark": "#3f9a3a", "trunk": "#7a5230",
    "pink": "#f48fb1", "pink_dark": "#d96b94", "red": "#e53935", "yellow": "#fdd835",
    "blue": "#1e88e5", "purple": "#9c6ade", "orange": "#ff9800", "teal": "#26c6da",
    "gold": "#d4a52a", "soil": "#6d4c35", "brick": "#b5653a", "green": "#43a047",
}
FLOWERS = ["#e53935", "#fdd835", "#f06292", "#ffffff", "#9c6ade", "#ff9800"]

_LIN = {}


def lin(color):
    """'#hex' 또는 COL 키 → 선형 RGB."""
    if isinstance(color, tuple):
        return color
    key = COL.get(color, color)
    if key not in _LIN:
        _LIN[key] = C.srgb(key)
    return _LIN[key]


# ---------- 기하 조립 ----------

def trs(loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    """위치·회전(도 XYZ)·배율 → 4x4 행렬."""
    r = Euler([math.radians(a) for a in rot], "XYZ").to_matrix().to_4x4()
    return Matrix.Translation(V(loc)) @ r @ Matrix.Diagonal((*scale, 1.0))


class Part:
    """면마다 색을 가진 메시 하나를 bmesh로 모은다(재질 하나 = 드로우콜 하나)."""

    def __init__(self):
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new("Color")

    def _add(self, tmp, matrix, color, smooth=False):
        bmesh.ops.transform(tmp, matrix=matrix, verts=tmp.verts)
        if matrix.determinant() < 0:
            bmesh.ops.reverse_faces(tmp, faces=tmp.faces)
        tmp.normal_update()
        tmp.verts.index_update()
        new = [self.bm.verts.new(v.co) for v in tmp.verts]
        for f in tmp.faces:
            nf = self.bm.faces.new([new[v.index] for v in f.verts])
            c = lin(color(f) if callable(color) else color)
            nf.smooth = smooth(f) if callable(smooth) else smooth
            for lp in nf.loops:
                lp[self.col] = (*c, 1.0)
        tmp.free()
        return self

    def box(self, size, loc, color, rot=(0, 0, 0), taper=1.0, bevel=0.0, smooth=False):
        """size 전체 치수, loc 중심. taper<1이면 윗면이 좁다(숫자 또는 (x, y))."""
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        tx, ty = taper if isinstance(taper, tuple) else (taper, taper)
        for v in tmp.verts:
            if v.co.z > 0:
                v.co.x *= tx
                v.co.y *= ty
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        if bevel > 0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1,
                            affect="EDGES", profile=0.5)
        return self._add(tmp, trs(loc, rot), color, smooth)

    def cyl(self, r, h, loc, color, seg=8, r2=None, rot=(0, 0, 0), smooth=True):
        """loc = 밑면 중심. r2를 주면 윗면 반지름(0이면 원뿔). 옆면만 부드럽게."""
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=seg, radius1=r,
                              radius2=r if r2 is None else r2, depth=h,
                              matrix=Matrix.Translation((0, 0, h / 2)))
        tmp.faces.index_update()
        tmp.normal_update()
        flat = {f.index for f in tmp.faces if abs(f.normal.z) > 0.99}
        return self._add(tmp, trs(loc, rot), color, (lambda f: f.index not in flat) if smooth else False)

    def sphere(self, r, loc, color, subdiv=1, scale=(1, 1, 1), rot=(0, 0, 0), smooth=False):
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=subdiv, radius=r)
        return self._add(tmp, trs(loc, rot, scale), color, smooth)

    def poly(self, verts, faces, color, smooth=False):
        tmp = bmesh.new()
        vs = [tmp.verts.new(V(p)) for p in verts]
        for f in faces:
            tmp.faces.new([vs[i] for i in f])
        tmp.normal_update()
        return self._add(tmp, Matrix.Identity(4), color, smooth)

    def beam(self, p0, p1, thick, color, depth=None, bevel=0.0):
        """두 점 사이 각기둥(단면 thick × depth)."""
        p0, p1 = V(p0), V(p1)
        d = p1 - p0
        q = d.to_track_quat("Z", "Y")
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            v.co.x *= thick
            v.co.y *= depth or thick
            v.co.z *= d.length
        if bevel > 0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1,
                            affect="EDGES", profile=0.5)
        m = Matrix.Translation((p0 + p1) / 2) @ q.to_matrix().to_4x4()
        return self._add(tmp, m, color)

    def tube(self, points, r, color, seg=8, cap_color=None):
        """점 목록을 따라가는 관(미끄럼틀 터널 등). 양 끝은 cap_color로 막는다."""
        pts = [V(p) for p in points]
        rings = []
        for i, p in enumerate(pts):
            a = pts[max(i - 1, 0)]
            b = pts[min(i + 1, len(pts) - 1)]
            t = (b - a).normalized()
            side = t.cross(V((0, 0, 1)))
            if side.length < 1e-4:
                side = V((1, 0, 0))
            side.normalize()
            up = side.cross(t).normalized()
            rings.append([p + (side * math.cos(2 * math.pi * k / seg) + up * math.sin(2 * math.pi * k / seg)) * r
                          for k in range(seg)])
        verts, faces = C.loft(rings)
        tmp = bmesh.new()
        vs = [tmp.verts.new(v) for v in verts]
        for f in faces:
            tmp.faces.new([vs[i] for i in f])
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
        cc = cap_color or color
        return self._add(tmp, Matrix.Identity(4), lambda f: cc if len(f.verts) > 4 else color,
                         lambda f: len(f.verts) == 4)

    def to_object(self, name, material, parent):
        mesh = bpy.data.meshes.new(name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        attr = mesh.color_attributes.get("Color")
        mesh.color_attributes.active_color = attr
        mesh.color_attributes.render_color_index = list(mesh.color_attributes).index(attr)
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        return C.link(obj, parent)


def rect(center, w, h, right=(1, 0, 0), up=(0, 0, 1)):
    """viewer 기준 왼쪽 아래 → 오른쪽 아래 → 오른쪽 위 → 왼쪽 위(법선 = right × up이 viewer 쪽)."""
    c, r, u = V(center), V(right) * (w / 2), V(up) * (h / 2)
    return [c - r - u, c + r - u, c + r + u, c - r + u]


def framed_panel(p, w, h, depth, border, center, frame, back, quads=2):
    """테두리가 앞뒤로 튀어나온 판. 글자 면이 테두리 안쪽에 4cm 들어가 앉도록 면 사각형을 돌려준다.

    border=(좌우, 위아래) 두께. quads=2면 앞·뒤 면, 1이면 앞면만(뒤는 back 색 판).
    """
    cx, cy, cz = center
    bx, bz = border
    fw, fh = w - 2 * bx, h - 2 * bz
    p.box((w, depth, bz), (cx, cy, cz + h / 2 - bz / 2), frame)
    p.box((w, depth, bz), (cx, cy, cz - h / 2 + bz / 2), frame)
    p.box((bx, depth, fh), (cx - w / 2 + bx / 2, cy, cz), frame)
    p.box((bx, depth, fh), (cx + w / 2 - bx / 2, cy, cz), frame)
    inset = 0.08 if depth >= 0.3 else depth * 0.25
    p.box((fw, depth - 2 * inset, fh), (cx, cy, cz), back)
    fy = depth / 2 - inset + 0.04 if depth >= 0.3 else depth / 2 - inset / 2
    out = [rect((cx, cy - fy, cz), fw, fh, right=(1, 0, 0))]
    if quads == 2:
        out.append(rect((cx, cy + fy, cz), fw, fh, right=(-1, 0, 0)))
    return out


def canvas_face(name, material, quads, parent):
    """캔버스 텍스처를 받을 면. 각 사각형의 UV가 0~1로 꽉 차고 u는 보는 사람의 오른쪽, v는 위쪽."""
    verts, faces = [], []
    for q in quads:
        base = len(verts)
        verts.extend(q)
        faces.append((base, base + 1, base + 2, base + 3))
    obj = C.mesh_object(name, verts, faces, material, parent)
    uv = obj.data.uv_layers.new(name="UVMap")
    corner = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for poly in obj.data.polygons:
        for k, li in enumerate(poly.loop_indices):
            uv.data[li].uv = corner[k]
    return obj


# ---------- 재질 ----------

def make_materials(map_id):
    m = {
        "body": C.make_material("PropColor", (1.0, 1.0, 1.0), roughness=0.85, vertex_color="Color"),
        "glow": C.make_material("PropGlow", C.srgb("#fff2b0"), roughness=0.5,
                                emissive=C.srgb("#ffd866"), emissive_strength=1.0),
    }
    # 글자 면 재질: 텍스처를 입히기 전에도 어색하지 않은 바탕색. 값이 같으면 압축 때 합쳐지므로 모두 다르게 둔다
    faces = {
        "parkseung": {
            "BillboardPhoto": "#fefefe", "BillboardCaption": "#b44fe0", "GateArchSign": "#c9a43a",
            "SignBugeoFace": "#d1aa45", "MinigameGateSign": "#ffd54f", "SignDong101Face": "#1e66c8",
            "Deco2Face": "#ff8fb1",
        },
        "dong101": {
            "Apt101Sign": "#2456a6", "MonumentFace": "#bdb6a9", "SignParkseungFace": "#2e7d32",
        },
    }[map_id]
    for name, color in faces.items():
        m[name] = C.make_material(name, C.srgb(color), roughness=0.9)
    return m


class Kind:
    """kind 노드 하나: 빈 노드 + body(PropColor) + glow + 글자 면."""

    def __init__(self, name, mats):
        self.name = name
        self.mats = mats
        self.node = C.link(bpy.data.objects.new(name, None))
        self.body = Part()
        self.glow = Part()
        self.faces = []

    def face(self, name, material, quads):
        self.faces.append(canvas_face(name, self.mats[material], quads, self.node))

    def finish(self):
        for part, suffix, mat in ((self.body, "body", "body"), (self.glow, "glow", "glow")):
            if not part.bm.faces:
                part.bm.free()
                continue
            obj = part.to_object(f"{self.name}_{suffix}", self.mats[mat], self.node)
            if mat == "glow":
                obj.data.color_attributes.remove(obj.data.color_attributes["Color"])
        return self.node


# ---------- 박승마을 ----------

def windows(p, y_face, zs, xs, size=(1.1, 1.0), normal=-1):
    """벽면(y = y_face)에 흰 틀 + 하늘색 유리 창. normal=-1이면 앞(-Y)."""
    for z in zs:
        for x in xs:
            p.box((size[0] + 0.16, 0.08, size[1] + 0.16), (x, y_face + normal * 0.02, z), "trim")
            p.box((size[0], 0.08, size[1]), (x, y_face + normal * 0.05, z), "glass")


def side_windows(p, x_face, zs, ys, size=(1.0, 1.0), normal=1):
    for z in zs:
        for y in ys:
            p.box((0.08, size[0] + 0.16, size[1] + 0.16), (x_face + normal * 0.02, y, z), "trim")
            p.box((0.08, size[0], size[1]), (x_face + normal * 0.05, y, z), "glass")


def house_shell(p, wall, wall_h, base=0.25):
    p.box((6.7, 6.7, base), (0, 0, base / 2), "stone_dark")
    p.box((6.4, 6.4, wall_h), (0, 0, base + wall_h / 2), wall)
    # 문·계단
    p.box((1.1, 0.1, 2.0), (0, -3.22, base + 1.0), "door")
    p.box((0.08, 0.06, 0.08), (0.38, -3.3, base + 1.0), "gold")
    p.box((1.7, 0.5, 0.15), (0, -3.25, 0.075), "concrete")


def gable_roof(p, eave_z, ridge_z, color, end_color, wall):
    """용마루가 앞뒤(Y)로 가는 박공지붕: 앞에서 삼각 박공이 보인다."""
    hw, hd, t = 3.5, 3.5, 0.22
    sec = [(-hw, eave_z), (0, ridge_z), (hw, eave_z), (hw, eave_z - t), (0, ridge_z - t * 1.3), (-hw, eave_z - t)]
    rings = [[V((x, y, z)) for x, z in sec] for y in (-hd, hd)]
    verts, faces = C.loft(rings)
    p.poly(verts, faces, lambda f: color if abs(f.normal.y) < 0.9 else end_color)
    # 박공(벽색 삼각기둥)
    tri = [(-3.2, eave_z - 0.2), (0, ridge_z - 0.3), (3.2, eave_z - 0.2)]
    rings = [[V((x, y, z)) for x, z in tri] for y in (-3.2, 3.2)]
    verts, faces = C.loft(rings)
    p.poly(verts, faces, wall)


def build_house_a(k):
    p = k.body
    wall_top = 0.25 + 3.3
    house_shell(p, "wall_a", 3.3)
    gable_roof(p, wall_top + 0.05, 6.0, "roof_red", "#a83226", "wall_a")
    windows(p, -3.2, [1.95], [-1.9, 1.9])
    p.box((0.7, 0.08, 0.7), (0, -3.22, wall_top + 0.9), "trim")
    p.box((0.5, 0.1, 0.5), (0, -3.25, wall_top + 0.9), "glass")
    side_windows(p, 3.2, [1.95], [-1.4, 1.4], normal=1)
    side_windows(p, -3.2, [1.95], [-1.4, 1.4], normal=-1)
    windows(p, 3.2, [1.95], [-1.6, 1.6], normal=1)
    p.box((1.6, 0.4, 0.12), (0, -3.4, 2.45), "roof_red", rot=(-12, 0, 0))  # 문 위 차양


def build_house_b(k):
    p = k.body
    wall_top = 0.25 + 3.2
    house_shell(p, "wall_b", 3.2)
    e, r = wall_top + 0.05, 5.5
    # 모임지붕: 용마루가 좌우(X)
    vs = [(-3.5, -3.5, e), (3.5, -3.5, e), (3.5, 3.5, e), (-3.5, 3.5, e), (-1.3, 0, r), (1.3, 0, r)]
    fs = [(0, 1, 5, 4), (2, 3, 4, 5), (1, 2, 5), (3, 0, 4), (3, 2, 1, 0)]
    p.poly(vs, fs, lambda f: "#5e3820" if f.normal.z < -0.5 else "roof_brown")
    p.box((7.0, 7.0, 0.12), (0, 0, e - 0.02), "#5e3820")
    windows(p, -3.2, [1.9], [-1.9, 1.9])
    for x in (-1.9, 1.9):  # 창 아래 꽃 상자
        p.box((1.3, 0.3, 0.22), (x, -3.36, 1.25), "wood")
        for i in range(4):
            p.box((0.2, 0.2, 0.16), (x - 0.45 + i * 0.3, -3.36, 1.42), FLOWERS[(i + (x > 0) * 2) % 4])
    side_windows(p, 3.2, [1.9], [-1.4, 1.4], normal=1)
    side_windows(p, -3.2, [1.9], [-1.4, 1.4], normal=-1)
    windows(p, 3.2, [1.9], [-1.6, 1.6], normal=1)


def build_house_c(k):
    p = k.body
    house_shell(p, "wall_c", 3.4)
    p.box((6.6, 6.6, 0.22), (0, 0, 3.76), "trim")  # 층 띠
    p.box((6.4, 6.4, 3.1), (0, 0, 3.87 + 1.55), "wall_c")
    p.box((7.0, 7.0, 0.3), (0, 0, 7.12), "#dcd7cf")  # 지붕 판
    for (sx, sy), (px, py) in (((7.0, 0.16), (0, -3.42)), ((7.0, 0.16), (0, 3.42)),
                               ((0.16, 7.0), (-3.42, 0)), ((0.16, 7.0), (3.42, 0))):
        p.box((sx, sy, 0.24), (px, py, 7.38), "trim")  # 난간
    p.box((1.4, 1.2, 0.2), (1.6, 1.4, 7.37), "gray")  # 옥상 물탱크 받침
    windows(p, -3.2, [1.95], [-2.0, 2.0])
    windows(p, -3.2, [5.4], [-2.1, 0, 2.1], size=(1.0, 1.1))
    side_windows(p, 3.2, [1.95, 5.4], [-1.4, 1.4], normal=1)
    side_windows(p, -3.2, [1.95, 5.4], [-1.4, 1.4], normal=-1)
    windows(p, 3.2, [1.95, 5.4], [-1.6, 1.6], normal=1)
    p.box((1.8, 0.6, 0.12), (0, -3.45, 2.55), "teal", rot=(-14, 0, 0))  # 문 위 차양


def build_tree(k, crown="leaf", crown2="leaf_light"):
    p = k.body
    p.box((0.36, 0.36, 2.0), (0, 0, 1.0), "trunk", taper=0.8)
    p.sphere(1.25, (0, 0, 2.85), crown, subdiv=2)
    p.sphere(0.8, (0.22, -0.12, 3.72), crown2, subdiv=2)


def build_lamp_box(k):
    p = k.body
    p.box((0.36, 0.36, 0.25), (0, 0, 0.125), "black", bevel=0.03)
    p.box((0.14, 0.14, 3.42), (0, 0, 0.25 + 1.71), "black")
    p.box((0.26, 0.26, 0.06), (0, 0, 3.64), "black")
    p.box((0.4, 0.4, 0.34), (0, 0, 3.83), "white", bevel=0.05)


def build_bench_pink(k):
    p = k.body
    p.box((2.0, 0.5, 0.12), (0, -0.05, 0.44), "pink", bevel=0.03)
    for x in (-0.75, 0.75):
        p.box((0.16, 0.44, 0.38), (x, -0.05, 0.19), "pink_dark")
        p.box((0.12, 0.08, 0.5), (x, 0.24, 0.62), "pink_dark")
    p.box((2.0, 0.08, 0.3), (0, 0.25, 0.75), "pink", bevel=0.02)


def build_flowerbed(k):
    p = k.body
    p.box((3.0, 1.0, 0.3), (0, 0, 0.15), "brick", bevel=0.03)
    p.box((2.8, 0.8, 0.06), (0, 0, 0.31), "soil")
    p.box((2.7, 0.7, 0.08), (0, 0, 0.36), "leaf_dark")
    for i in range(7):
        for j in range(2):
            x = -1.17 + i * 0.39 + (0.1 if j else 0)
            y = -0.17 + j * 0.34
            p.box((0.16, 0.16, 0.1), (x, y, 0.45), FLOWERS[(i * 2 + j * 3) % len(FLOWERS)])


def build_fence(k, color="white", post="offwhite"):
    p = k.body
    for x in (-0.94, 0.94):
        p.box((0.12, 0.12, 1.0), (x, 0, 0.5), post)
    for z in (0.38, 0.72):
        p.box((1.9, 0.05, 0.08), (0, 0.04, z), color)
    for x in (-0.57, -0.19, 0.19, 0.57):
        p.box((0.14, 0.05, 0.86), (x, -0.02, 0.43), color, taper=(0.5, 1.0))


def build_gate_arch(k):
    p = k.body
    for x in (-6.5, 6.5):
        p.box((0.8, 0.8, 5.5), (x, 0, 2.75), "wood_dark", bevel=0.04)
        p.box((1.0, 1.0, 0.3), (x, 0, 0.15), "stone_dark")
    p.box((14.0, 0.7, 0.45), (0, 0, 5.25), "wood", bevel=0.04)
    quads = framed_panel(p, 9.6, 2.0, 0.45, (0.3, 0.2), (0, 0, 4.03), "wood_dark", "wood_dark")
    for x in (-6.0, 6.0):  # 기둥-보 까치발
        p.box((0.5, 0.4, 0.5), (x, 0, 4.85), "wood", rot=(0, 45, 0))
    k.face("gate_arch_sign", "GateArchSign", quads)


def build_billboard(k):
    p = k.body
    for x in (-2.6, 2.6):
        p.box((0.45, 0.45, 3.1), (x, 0.05, 1.55), "black")
        p.box((0.8, 0.8, 0.15), (x, 0.05, 0.075), "gray")
    quads = framed_panel(p, 8.0, 4.0, 0.5, (0.3, 0.3), (0, 0, 5.0), "black", "#3a3a40", quads=1)
    p.box((7.6, 0.1, 3.6), (0, 0.29, 5.0), "darkgray")  # 뒷판
    k.face("billboard_caption", "BillboardCaption", quads)
    cy = quads[0][0].y
    k.face("billboard_photo", "BillboardPhoto", [rect((-2.325, cy - 0.04, 5.0), 2.25, 3.0)])


def build_sign_bugeo(k):
    p = k.body
    for x in (-1.42, 1.42):
        p.box((0.16, 0.2, 2.6), (x, 0, 1.3), "wood_dark")
    quads = framed_panel(p, 2.68, 1.0, 0.2, (0.08, 0.08), (0, 0, 2.0), "wood_dark", "wood")
    k.face("sign_bugeo_face", "SignBugeoFace", quads)


def build_minigame_gate(k):
    p = k.body
    for x in (-1.35, 1.35):
        p.box((0.3, 0.3, 2.4), (x, 0, 1.2), "teal")
        for z in (0.5, 1.2, 1.9):
            p.box((0.32, 0.32, 0.14), (x, 0, z), "white")
        p.box((0.3, 0.9, 0.12), (x, 0, 0.06), "concrete")
    quads = framed_panel(p, 3.0, 0.85, 0.32, (0.15, 0.1), (0, 0, 2.75), "orange", "#ffe082")
    for x in (-1.0, 0, 1.0):  # 위 장식 별
        p.box((0.16, 0.1, 0.16), (x, 0, 3.1), "yellow", rot=(0, 45, 0))
    k.face("minigame_gate_sign", "MinigameGateSign", quads)


def build_arrow_sign(k, face_name, face_mat, board, tip_dir):
    """이동 표지판: 기둥 + 화살표 판. tip_dir=+1이면 화살표가 보는 사람의 오른쪽."""
    p = k.body
    p.box((0.3, 0.3, 0.1), (0, 0.06, 0.05), "concrete")
    p.box((0.1, 0.1, 2.2), (0, 0.06, 1.1), "gray")
    bx = -0.09 * tip_dir
    p.box((1.0, 0.08, 0.45), (bx, -0.03, 1.85), board)
    x0 = bx + 0.5 * tip_dir
    x1 = x0 + 0.19 * tip_dir
    tri = [(x0, -0.07, 1.6), (x1, -0.07, 1.85), (x0, -0.07, 2.1), (x0, 0.01, 1.6), (x1, 0.01, 1.85), (x0, 0.01, 2.1)]
    faces = [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)]
    if tip_dir < 0:
        faces = [tuple(reversed(f)) for f in faces]
    p.poly(tri, faces, board)
    k.face(face_name, face_mat, [rect((bx, -0.095, 1.85), 0.9, 0.36)])


# ---------- 씅질이 석상 ----------

def build_seungjil_statue(k):
    """앉은 씅질이 돌 석상(앞 -Y). 큰 뾰족 귀·갸름한 얼굴·초록 눈·흰 수염이 알아보는 단서다."""
    p = k.body
    coat, soft, deep = "#2a2a33", "#373742", "#1c1c23"
    eye, whisker = "#c3dd62", "#f4f2ec"

    p.box((1.5, 1.5, 0.16), (0, 0, 0.08), "stone_dark", bevel=0.02)
    p.box((1.24, 1.2, 0.56), (0, 0, 0.44), "stone", bevel=0.05)
    p.box((1.36, 1.32, 0.1), (0, 0, 0.77), "concrete", bevel=0.02)
    # 명판: 북어를 주는 석상이라는 표시
    p.box((0.86, 0.05, 0.36), (0, -0.61, 0.44), "gold")
    p.box((0.76, 0.04, 0.28), (0, -0.63, 0.44), "wood_dark")
    p.sphere(0.1, (-0.08, -0.655, 0.44), "#e8bc6c", subdiv=2, scale=(2.5, 0.35, 0.8))
    p.poly([(0.12, -0.66, 0.44), (0.3, -0.66, 0.54), (0.3, -0.66, 0.34)], [(0, 2, 1)], "#e8bc6c")
    p.box((0.035, 0.02, 0.035), (-0.24, -0.695, 0.46), deep)

    base = 0.82
    # 뒷다리(엉덩이)와 뒷발
    for x in (-0.25, 0.25):
        p.sphere(0.27, (x, 0.16, base + 0.27), coat, subdiv=2, scale=(0.85, 1.2, 1.0), smooth=True)
        p.sphere(0.1, (x * 1.55, -0.12, base + 0.06), coat, subdiv=2, scale=(0.9, 1.6, 0.65), smooth=True)
    # 몸통: 뒤에서 가슴으로 서는 곡선
    p.sphere(0.3, (0, 0.1, base + 0.46), coat, subdiv=2, scale=(0.98, 1.0, 1.4), rot=(20, 0, 0), smooth=True)
    p.sphere(0.24, (0, -0.07, base + 0.66), coat, subdiv=2, scale=(1.08, 0.95, 1.28), rot=(12, 0, 0), smooth=True)
    p.cyl(0.22, 0.28, (0, -0.08, base + 0.76), coat, seg=10, r2=0.18)
    # 곧게 뻗은 가는 앞다리
    for x in (-0.13, 0.13):
        p.beam((x, -0.13, base + 0.7), (x * 1.08, -0.35, base + 0.08), 0.145, soft, depth=0.16, bevel=0.045)
        p.sphere(0.1, (x * 1.1, -0.39, base + 0.065), soft, subdiv=2, scale=(0.95, 1.25, 0.65), smooth=True)
    # 발치를 감은 꼬리
    p.tube([(0.2, 0.4, base + 0.09), (0.46, 0.28, base + 0.08), (0.55, -0.02, base + 0.075),
            (0.49, -0.3, base + 0.07), (0.3, -0.46, base + 0.065)], 0.07, coat, seg=8)
    p.sphere(0.075, (0.3, -0.46, base + 0.065), coat, subdiv=2, smooth=True)

    # 머리: 턱이 좁고 눈 높이가 가장 넓은 갸름한 단면을 쌓는다 (높이, 반너비, 앞, 뒤)
    # 멀리서도 읽히게 머리는 만든 뒤 조금 키운다
    hz, head_start = 1.8, len(p.bm.verts)
    profile = [(0.0, 0.07, -0.29, -0.08), (0.07, 0.17, -0.37, 0.06), (0.17, 0.255, -0.39, 0.12),
               (0.28, 0.29, -0.375, 0.13), (0.39, 0.265, -0.34, 0.11), (0.46, 0.17, -0.27, 0.06)]
    rings = []
    for z, w, front, rear in profile:
        mid, half = (front + rear) / 2, (rear - front) / 2
        rings.append([V((w * sx, mid + half * sy, hz + z)) for sx, sy in
                      ((0.45, -1.0), (0.88, -0.72), (1.0, 0.0), (0.82, 0.75), (0.36, 1.0),
                       (-0.36, 1.0), (-0.82, 0.75), (-1.0, 0.0), (-0.88, -0.72), (-0.45, -1.0))])
    verts, faces = C.loft(rings)
    p.poly(verts, faces, coat)
    # 주둥이·콧등·코
    p.sphere(0.1, (0, -0.375, hz + 0.1), soft, subdiv=2, scale=(1.2, 0.75, 0.75), smooth=True)
    p.beam((0, -0.395, hz + 0.29), (0, -0.445, hz + 0.135), 0.075, soft, depth=0.05, bevel=0.015)
    p.poly([(-0.05, -0.466, hz + 0.145), (0.05, -0.466, hz + 0.145), (0.0, -0.47, hz + 0.09)],
           [(0, 2, 1)], "#0e0e12")

    # 크고 뾰족한 귀(바깥으로 살짝 벌어짐) + 안쪽 면
    for s in (-1, 1):
        a, b = (s * 0.045, -0.2, hz + 0.43), (s * 0.3, -0.14, hz + 0.29)
        c, tip = (s * 0.19, 0.07, hz + 0.37), (s * 0.335, -0.11, hz + 0.74)
        tris = [(0, 1, 3), (1, 2, 3), (2, 0, 3), (0, 2, 1)]
        if s < 0:
            tris = [tuple(reversed(t)) for t in tris]
        p.poly([a, b, c, tip], tris, coat)
        inner = [(s * 0.1, -0.215, hz + 0.45), (s * 0.268, -0.18, hz + 0.37), (s * 0.31, -0.135, hz + 0.66)]
        p.poly(inner, [(0, 1, 2) if s > 0 else (2, 1, 0)], "#6e5f63")

    # 눈: 눈꼬리가 올라간 반쯤 감은 초록 눈 + 세로 동공
    for s in (-1, 1):
        shape = [(0.055, 0.232), (0.105, 0.205), (0.185, 0.228), (0.205, 0.268), (0.13, 0.268)]
        pts = [(s * x, -0.425 + max(0.0, x - 0.1) * 0.35, hz + z) for x, z in shape]
        order = tuple(range(len(pts))) if s > 0 else tuple(reversed(range(len(pts))))
        p.poly(pts, [order], eye)
        p.box((0.02, 0.012, 0.052), (s * 0.128, -0.431, hz + 0.238), "#0e0e12")

    # 흰 수염
    for s in (-1, 1):
        for dz, tip_z in ((0.12, 0.17), (0.09, 0.08), (0.06, -0.01)):
            p.beam((s * 0.075, -0.45, hz + dz), (s * 0.5, -0.37, hz + tip_z), 0.012, whisker)

    p.bm.verts.ensure_lookup_table()
    pivot = V((0, -0.12, hz))
    grow = Matrix.Translation(pivot) @ Matrix.Scale(1.1, 4) @ Matrix.Translation(-pivot)
    bmesh.ops.transform(p.bm, matrix=grow, verts=p.bm.verts[head_start:])


def build_decos(mats):
    nodes = []

    # 0 화단: 돌 화분 + 해바라기
    k = Kind("deco_0", mats)
    p = k.body
    p.cyl(0.55, 0.45, (0, 0, 0), "stone", seg=8, r2=0.6, smooth=False)
    p.cyl(0.5, 0.05, (0, 0, 0.42), "soil", seg=8, smooth=False)
    for i, (x, y, h) in enumerate([(-0.2, -0.15, 1.3), (0.22, -0.05, 1.5), (0, 0.25, 1.15), (-0.3, 0.2, 0.9)]):
        p.box((0.05, 0.05, h - 0.45), (x, y, 0.45 + (h - 0.45) / 2), "green")
        p.box((0.36, 0.08, 0.36), (x, y - 0.02, h), "yellow", rot=(0, 45, 0))
        p.box((0.14, 0.1, 0.14), (x, y - 0.05, h), "wood_dark", rot=(0, 45, 0))
    for i in range(6):
        a = i * math.pi / 3
        p.box((0.16, 0.16, 0.14), (0.35 * math.cos(a), 0.35 * math.sin(a), 0.52), FLOWERS[i % len(FLOWERS)])
    nodes.append(k.finish())

    # 1 가로등 점등: 가로등 머리(0.4 m, 높이 3.66~4.0)를 감싸는 빛나는 덮개
    k = Kind("deco_1", mats)
    k.glow.box((0.46, 0.46, 0.4), (0, 0, 3.83), "#ffffff", bevel=0.05)
    k.glow.box((0.3, 0.3, 0.04), (0, 0, 3.61), "#ffffff")
    nodes.append(k.finish())

    # 2 현수막: 도로(z 방향)를 가로지르는 천, 글자 면은 동서 양쪽
    k = Kind("deco_2", mats)
    p = k.body
    for y in (-4.0, 4.0):
        p.box((0.14, 0.14, 4.9), (0, y, 2.45), "gray")
        p.box((0.4, 0.4, 0.1), (0, y, 0.05), "concrete")
        p.sphere(0.12, (0, y, 4.95), "gold", subdiv=1)
    p.box((0.05, 7.7, 1.2), (0, 0, 4.0), "pink")
    p.box((0.07, 7.7, 0.08), (0, 0, 4.62), "white")
    p.box((0.07, 7.7, 0.08), (0, 0, 3.38), "white")
    k.face("deco_2_face", "Deco2Face", [
        rect((0.065, 0, 4.0), 7.4, 1.0, right=(0, 1, 0)),
        rect((-0.065, 0, 4.0), 7.4, 1.0, right=(0, -1, 0)),
    ])
    nodes.append(k.finish())

    # 3 깃발
    k = Kind("deco_3", mats)
    p = k.body
    p.box((0.5, 0.5, 0.2), (0, 0, 0.1), "concrete")
    p.cyl(0.06, 5.4, (0, 0, 0.2), "white", seg=8)
    p.sphere(0.12, (0, 0, 5.66), "gold", subdiv=1)
    p.box((1.6, 0.04, 1.0), (0.86, 0, 5.0), "pink")
    p.box((1.6, 0.05, 0.22), (0.86, 0, 5.0), "yellow")
    p.box((0.9, 0.04, 0.5), (0.5, 0, 3.9), "purple")
    nodes.append(k.finish())

    # 4 꽃가루: 본 효과는 클라이언트 파티클. 노드 자리에는 바닥에 흩어진 꽃잎 몇 장
    k = Kind("deco_4", mats)
    for i in range(18):
        a = i * 2.39996
        rr = 0.35 + 1.1 * ((i * 37) % 18) / 18
        k.body.box((0.16, 0.16, 0.02), (rr * math.cos(a), rr * math.sin(a), 0.012),
                   ["#f8bbd0", "#fff176", "#ffffff", "#f48fb1"][i % 4], rot=(0, 0, i * 23))
    nodes.append(k.finish())

    # 5 전광판 사진 교체: 사진은 클라이언트가 바꾼다. 노드에는 전광판 위(높이 7)에 얹는 금색 왕관
    k = Kind("deco_5", mats)
    p = k.body
    p.cyl(0.55, 0.3, (0, 0, 7.0), "gold", seg=8, smooth=False)
    for i in range(8):
        a = i * math.pi / 4
        x, y = 0.5 * math.cos(a), 0.5 * math.sin(a)
        p.cyl(0.13, 0.32, (x, y, 7.3), "gold", seg=4, r2=0.0, smooth=False)
        p.sphere(0.07, (x, y, 7.66), "red" if i % 2 else "teal", subdiv=1)
    nodes.append(k.finish())

    # 6 풍선 다발
    k = Kind("deco_6", mats)
    p = k.body
    p.box((0.3, 0.3, 0.2), (0, 0, 0.1), "darkgray", bevel=0.03)
    balloons = [((0, 0, 3.3), "red"), ((0.45, 0.1, 2.95), "yellow"), ((-0.4, 0.15, 3.0), "blue"),
                ((0.15, -0.4, 2.85), "pink"), ((-0.1, 0.45, 2.7), "green"), ((0.35, 0.4, 3.45), "purple")]
    for loc, color in balloons:
        p.sphere(0.3, loc, color, subdiv=2, scale=(1, 1, 1.2))
        p.beam((0, 0, 0.2), (loc[0], loc[1], loc[2] - 0.36), 0.015, "white")
    nodes.append(k.finish())

    # 7 꼬마전구 줄: 도로를 가로지르는 줄(양 끝 기둥) + 빛나는 전구
    k = Kind("deco_7", mats)
    p = k.body
    for y in (-4.0, 4.0):
        p.box((0.12, 0.12, 4.4), (0, y, 2.2), "darkgray")
        p.box((0.36, 0.36, 0.1), (0, y, 0.05), "concrete")
    pts = []
    n = 16
    for i in range(n + 1):
        t = i / n
        y = -4.0 + 8.0 * t
        pts.append(V((0, y, 4.3 - 0.8 * 4 * t * (1 - t))))
    for a, b in zip(pts, pts[1:]):
        p.beam(a, b, 0.025, "black")
    for i, q in enumerate(pts[1:-1]):
        k.glow.box((0.13, 0.13, 0.17), (q.x, q.y, q.z - 0.11), "#ffffff", bevel=0.03)
    nodes.append(k.finish())

    # 8 북어 조형물: 받침 위 황금빛 북어
    k = Kind("deco_8", mats)
    p = k.body
    p.box((1.6, 0.9, 0.6), (0, 0, 0.3), "stone", bevel=0.04)
    p.box((0.14, 0.14, 0.7), (0, 0, 0.95), "darkgray")
    rings = []
    profile = [(-1.2, 0.32), (-0.8, 0.36), (-0.3, 0.33), (0.2, 0.27), (0.6, 0.2), (0.9, 0.12), (1.05, 0.06)]
    for x, r in profile:
        rings.append([V((x, r * 0.7 * math.cos(2 * math.pi * j / 8), 1.6 + r * math.sin(2 * math.pi * j / 8)))
                      for j in range(8)])
    verts, faces = C.loft(rings)
    p.poly(verts, faces, "#d9a95b")
    p.poly([(1.0, 0, 1.6), (1.55, 0.03, 2.05), (1.55, 0.03, 1.15), (1.0, -0.03, 1.6), (1.55, -0.03, 2.05),
            (1.55, -0.03, 1.15)], [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], "#c48a3c")
    p.box((0.2, 0.06, 0.4), (0.1, 0, 2.0), "#c48a3c")  # 등지느러미
    for y in (-0.23, 0.23):
        p.box((0.12, 0.04, 0.12), (-0.95, y, 1.7), "black")
    p.box((0.06, 0.5, 0.05), (-1.24, 0, 1.52), "#8a5a26")  # 입
    nodes.append(k.finish())

    # 9 캣타워: 밧줄 감은 기둥 + 층층 방석 + 숨숨집 + 매달린 공
    k = Kind("deco_9", mats)
    p = k.body
    p.box((1.5, 1.2, 0.14), (0, 0, 0.07), "wood", bevel=0.03)
    for x, h in ((-0.45, 2.62), (0.45, 1.75)):
        p.cyl(0.11, h - 0.14, (x, 0.15, 0.14), "wood_light", seg=8, smooth=False)
        z = 0.32
        while z < h - 0.2:
            p.cyl(0.13, 0.05, (x, 0.15, z), "#d8b98a", seg=8, smooth=False)
            z += 0.2
    # 숨숨집(앞 -Y에 둥근 입구)
    p.box((0.75, 0.7, 0.62), (0.3, -0.12, 0.45), "teal", bevel=0.09)
    p.cyl(0.2, 0.05, (0.3, -0.45, 0.45), "black", seg=10, rot=(90, 0, 0), smooth=False)
    for x, z, w, color in ((-0.4, 1.3, 0.8, "pink"), (0.45, 1.83, 0.7, "yellow")):
        p.box((w, 0.7, 0.1), (x, 0.05, z), "wood", bevel=0.02)
        p.box((w - 0.12, 0.58, 0.07), (x, 0.05, z + 0.08), color, bevel=0.03)
    # 꼭대기 바구니 침대
    p.cyl(0.36, 0.1, (-0.45, 0.15, 2.62), "wood", seg=10, smooth=False)
    p.cyl(0.4, 0.2, (-0.45, 0.15, 2.72), "pink_dark", seg=10, r2=0.44, smooth=False)
    p.cyl(0.33, 0.05, (-0.45, 0.15, 2.9), "offwhite", seg=10, smooth=False)
    p.beam((0.72, 0.05, 1.8), (0.72, 0.05, 1.25), 0.018, "white")
    p.sphere(0.11, (0.72, 0.05, 1.16), "red", subdiv=1)
    nodes.append(k.finish())
    return nodes


def build_parkseung(mats):
    nodes = []
    for name, fn in [("gate_arch", build_gate_arch), ("billboard", build_billboard),
                     ("sign_bugeo", build_sign_bugeo), ("house_a", build_house_a),
                     ("house_b", build_house_b), ("house_c", build_house_c), ("tree", build_tree),
                     ("lamp", build_lamp_box), ("bench", build_bench_pink), ("flowerbed", build_flowerbed),
                     ("fence", build_fence), ("minigame_gate", build_minigame_gate),
                     ("seungjil_statue", build_seungjil_statue)]:
        k = Kind(name, mats)
        fn(k)
        nodes.append(k.finish())
    k = Kind("sign_dong101", mats)
    build_arrow_sign(k, "sign_dong101_face", "SignDong101Face", "#1e66c8", 1)
    nodes.append(k.finish())
    return nodes + build_decos(mats)


# ---------- 101동 ----------

def build_apt(k):
    p = k.body
    beige, tan, slab, pil = "#e9d8b8", "#c98d5a", "#f3eee3", "#a89a86"
    floors, fh = 14, 3.0
    top = floors * fh  # 42
    p.box((40.0, 12.0, top + 2.4), (0, 0, (top - 2.4) / 2), beige)  # 지면 아래 2.4까지 받침
    p.box((40.4, 12.4, fh), (0, 0, fh / 2), pil)  # 1층 필로티 띠
    for x in (-19.4, -6.7, 6.7, 19.4):  # 세로 색 띠(기둥)
        w = 1.2 if abs(x) > 19 else 1.6
        p.box((w, 12.6, top - fh), (x, 0, fh + (top - fh) / 2), tan)
    p.box((40.6, 12.6, 0.6), (0, 0, top + 0.3), slab)  # 옥상 난간
    # 층마다 발코니 띠 + 창
    xs = [x for sec in (-13.05, 0.0, 13.05) for x in (sec - 4.2, sec - 1.4, sec + 1.4, sec + 4.2)]
    for f in range(1, floors):
        z0 = f * fh
        for y, s in ((-6.0, -1), (6.0, 1)):
            p.box((39.0, 0.5, 0.22), (0, y + s * 0.25, z0 + 0.11), slab)
        for i, x in enumerate(xs):
            warm = (f * 7 + i * 3) % 11 == 0
            p.poly([(x - 1.0, -6.06, z0 + 0.8), (x + 1.0, -6.06, z0 + 0.8), (x + 1.0, -6.06, z0 + 2.3),
                    (x - 1.0, -6.06, z0 + 2.3)], [(0, 1, 2, 3)], "#f2d48a" if warm else "#7fa7d6")
            p.poly([(x + 1.0, 6.06, z0 + 0.8), (x - 1.0, 6.06, z0 + 0.8), (x - 1.0, 6.06, z0 + 2.3),
                    (x + 1.0, 6.06, z0 + 2.3)], [(0, 1, 2, 3)], "#7fa7d6")
        for y in (-3.0, 3.0):
            for x, s in ((-20.06, -1), (20.06, 1)):
                q = [(x, y - 0.8 * s, z0 + 0.8), (x, y + 0.8 * s, z0 + 0.8), (x, y + 0.8 * s, z0 + 2.3),
                     (x, y - 0.8 * s, z0 + 2.3)]
                p.poly(q, [(0, 1, 2, 3) if s > 0 else (3, 2, 1, 0)], "#7fa7d6")
    # 출입구 캐노피·유리문
    p.box((6.0, 2.0, 0.3), (0, -7.0, 3.1), slab)
    for x in (-2.8, 2.8):
        p.box((0.25, 0.25, 3.0), (x, -7.6, 1.5), slab)
    p.poly([(-2.0, -6.23, 0.0), (2.0, -6.23, 0.0), (2.0, -6.23, 2.6), (-2.0, -6.23, 2.6)], [(0, 1, 2, 3)], "#4f6f8f")
    # 옥상 기계실 + 101 표지
    p.box((16.0, 5.0, 3.0), (0, -3.5, top + 1.5), "white")
    p.box((15.2, 0.2, 2.9), (0, -6.1, top + 1.5), "#1d3f7a")  # 표지 바탕판
    k.face("apt_101_sign", "Apt101Sign", [rect((0, -6.25, top + 1.5), 14.4, 2.5)])


def build_planter(k):
    p = k.body
    p.box((0.96, 0.38, 0.24), (0, 0, 0.12), "#2f66d0", bevel=0.02)
    p.box((0.88, 0.3, 0.05), (0, 0, 0.25), "leaf_dark")
    cols = ["#fdd835", "#9c6ade", "#ffffff", "#fdd835", "#9c6ade", "#fdd835"]
    for i, c in enumerate(cols):
        p.box((0.13, 0.13, 0.1), (-0.36 + i * 0.145, 0.07 if i % 2 else -0.07, 0.33), c)


def build_car(k):
    p = k.body
    body, glass = "#e3e6ea", "#38475a"
    p.box((1.82, 4.36, 0.72), (0, 0, 0.66), body, bevel=0.12)
    p.box((1.62, 2.3, 0.5), (0, 0.25, 1.24), glass, taper=(0.9, 0.78))
    p.box((1.38, 1.72, 0.06), (0, 0.25, 1.5), body)
    for x in (-0.83, 0.83):
        for y in (-1.4, 1.35):
            p.cyl(0.31, 0.22, (x + (0.11 if x < 0 else -0.11), y, 0.31), "#222226", seg=8, rot=(0, 90, 0),
                  smooth=False)
    for x in (-0.6, 0.6):
        p.box((0.36, 0.04, 0.12), (x, -2.18, 0.8), "#fff6c8")
        p.box((0.34, 0.04, 0.12), (x, 2.18, 0.82), "#d32f2f")
    p.box((1.6, 0.1, 0.18), (0, -2.17, 0.42), "gray")
    p.box((1.6, 0.1, 0.18), (0, 2.17, 0.42), "gray")
    p.box((0.5, 0.03, 0.14), (0, -2.23, 0.5), "white")


def build_pillar(k):
    p = k.body
    p.cyl(0.27, 5.0, (0, 0, 0), "white", seg=12)
    for z0, h in ((0.0, 0.2), (2.25, 0.18), (3.85, 0.18), (4.82, 0.18)):
        p.cyl(0.295, h, (0, 0, z0), "gold", seg=12)


def build_statue(k):
    p = k.body
    figure = "#ddd2b8"
    p.box((1.2, 1.2, 0.15), (0, 0, 0.075), "stone_dark")
    p.box((0.9, 0.9, 1.0), (0, 0, 0.65), "#a19c93", bevel=0.04, taper=0.92)
    p.box((0.62, 0.46, 0.5), (0, 0, 1.4), figure, rot=(0, 0, 12), bevel=0.08)
    p.box((0.5, 0.4, 0.55), (0.06, 0.02, 1.86), figure, rot=(8, 16, 24), bevel=0.08)
    p.sphere(0.27, (-0.04, 0.0, 2.3), figure, subdiv=2, scale=(1.0, 0.9, 1.15))


def build_monument(k):
    p = k.body
    p.box((1.0, 0.6, 0.2), (0, 0, 0.1), "stone_dark")
    vs = [(-0.42, -0.21, 0.2), (0.42, -0.21, 0.2), (0.42, 0.21, 0.2), (-0.42, 0.21, 0.2),
          (-0.36, -0.21, 2.2), (0.36, -0.21, 1.95), (0.36, 0.21, 1.95), (-0.36, 0.21, 2.2)]
    fs = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)]
    p.poly(vs, fs, "#bdb6a8")
    k.face("monument_face", "MonumentFace", [rect((0, -0.24, 1.12), 0.5, 1.4)])


def rope(p, a, b, z, sag=0.1, color="#4a4a4a"):
    m = (V(a) + V(b)) / 2
    p.beam((a[0], a[1], z), (m.x, m.y, z - sag), 0.03, color)
    p.beam((m.x, m.y, z - sag), (b[0], b[1], z), 0.03, color)


def build_hedge(k):
    p = k.body
    p.box((3.7, 1.7, 0.6), (0, 0, 0.3), "#5c8a3a", bevel=0.14)
    for x, y, z, w in ((-1.2, 0.1, 0.64, 1.3), (0.15, -0.15, 0.7, 1.4), (1.3, 0.2, 0.62, 1.1)):
        p.box((w, 1.3, 0.22), (x, y, z), "#6b9a45", bevel=0.08)
    posts = [(x, y) for y in (-0.95, 0.95) for x in (-1.95, 0.0, 1.95)]
    for x, y in posts:
        p.box((0.08, 0.08, 0.66), (x, y, 0.33), "#f0eee8")
    for y in (-0.95, 0.95):
        rope(p, (-1.95, y), (0, y), 0.56)
        rope(p, (0, y), (1.95, y), 0.56)
    for x in (-1.95, 1.95):
        rope(p, (x, -0.95), (x, 0.95), 0.56)


def build_flowerbed_pink(k):
    p = k.body
    wood = "#4b3a2e"
    for sx, sy, x, y in ((4.0, 0.16, 0, -0.92), (4.0, 0.16, 0, 0.92), (0.16, 1.68, -1.92, 0), (0.16, 1.68, 1.92, 0)):
        p.box((sx, sy, 0.45), (x, y, 0.225), wood)
    p.box((3.68, 1.68, 0.3), (0, 0, 0.15), "soil")
    p.box((3.6, 1.6, 0.18), (0, 0, 0.42), "#d64fb0", bevel=0.06)
    for i, (x, y) in enumerate(((-1.3, -0.3), (-0.5, 0.35), (0.3, -0.25), (1.1, 0.3), (-1.0, 0.45), (0.9, -0.4))):
        p.box((0.6, 0.5, 0.12), (x, y, 0.52), "#e77cc8" if i % 2 else "#c9409f", bevel=0.04)


def build_lamp_globe(k):
    p = k.body
    p.box((0.34, 0.34, 0.3), (0, 0, 0.15), "#3b3b3b", bevel=0.03)
    p.cyl(0.07, 3.3, (0, 0, 0.3), "#3b3b3b", seg=8)
    p.cyl(0.12, 0.12, (0, 0, 3.55), "#3b3b3b", seg=8, r2=0.08)
    p.sphere(0.2, (0, 0, 3.8), "white", subdiv=2, smooth=True)


def build_bench_wood(k):
    p = k.body
    for x in (-0.75, 0.75):
        p.box((0.14, 0.46, 0.4), (x, -0.04, 0.2), "concrete")
        p.box((0.12, 0.08, 0.5), (x, 0.24, 0.62), "#5b5b5b")
    for y in (-0.22, -0.05, 0.12):
        p.box((2.0, 0.14, 0.06), (0, y, 0.43), "wood_light")
    for z in (0.66, 0.84):
        p.box((2.0, 0.05, 0.12), (0, 0.26, z), "wood_light")


def build_swing(k):
    p = k.body
    leg, bar = "#3f5fae", "#2b3e7a"
    for x in (-1.9, 1.9):
        for y in (-0.9, 0.9):
            p.beam((x, y, 0.0), (x, 0, 2.4), 0.12, leg)
        p.box((0.2, 1.4, 0.1), (x, 0, 0.9), leg)
    p.box((4.0, 0.14, 0.14), (0, 0, 2.43), bar)
    for x, seat in ((-0.9, "#d32f2f"), (0.9, "#fbc02d")):
        for dx in (-0.24, 0.24):
            p.beam((x + dx, 0, 2.38), (x + dx, 0, 0.5), 0.025, "gray")
        p.box((0.54, 0.24, 0.05), (x, 0, 0.48), seat)


def build_seesaw(k):
    p = k.body
    p.box((0.3, 0.5, 0.42), (0, 0, 0.21), "#1e88e5", taper=(0.6, 1.0))
    a, b = V((-1.72, 0, 0.3)), V((1.72, 0, 0.78))
    p.beam(a, b, 0.32, "#e53935", depth=0.08)
    for t in (0.17, 0.83):
        c = a.lerp(b, t)
        p.box((0.3, 0.34, 0.08), (c.x, 0, c.z + 0.06), "#fdd835")
        h = a.lerp(b, t + (0.1 if t > 0.5 else -0.1))
        for y in (-0.12, 0.12):
            p.beam((h.x, y, h.z), (h.x, y, h.z + 0.24), 0.04, "#fdd835")
        p.beam((h.x, -0.14, h.z + 0.24), (h.x, 0.14, h.z + 0.24), 0.05, "#fdd835")


def build_spring_rider(k):
    p = k.body
    body, saddle = "#fdd835", "#e53935"
    p.box((0.5, 0.5, 0.06), (0, 0.05, 0.03), "concrete")
    for i in range(5):
        p.cyl(0.12, 0.05, (0, 0.05, 0.08 + i * 0.07), "gray" if i % 2 else "darkgray", seg=8, smooth=False)
    p.box((0.28, 0.5, 0.28), (0, 0.08, 0.56), body, bevel=0.06)
    p.box((0.24, 0.26, 0.32), (0, -0.18, 0.8), body, rot=(-20, 0, 0), bevel=0.05)
    p.box((0.2, 0.12, 0.12), (0, -0.26, 0.74), body)
    for x in (-0.07, 0.07):
        p.box((0.05, 0.05, 0.1), (x, -0.14, 1.0), saddle)
        p.box((0.04, 0.03, 0.04), (x * 1.6, -0.26, 0.85), "black")
    p.box((0.3, 0.22, 0.06), (0, 0.1, 0.72), saddle)
    p.beam((-0.2, -0.16, 0.86), (0.2, -0.16, 0.86), 0.04, saddle)
    p.box((0.08, 0.1, 0.2), (0, 0.34, 0.62), saddle, rot=(30, 0, 0))
    for x in (-0.09, 0.09):
        for y in (-0.08, 0.24):
            p.box((0.08, 0.08, 0.16), (x, y, 0.4), body)


def build_slide_tower(k):
    p = k.body
    post, deck, rail = "#24346b", "#5a6c8f", "#f2d16b"
    towers = [(-2.2, 0.4, "#f28c28", "#ffad5a"), (1.4, 0.4, "#d9cbb0", "#efe4cf")]
    for cx, cy, roof, roof2 in towers:
        for dx in (-0.75, 0.75):
            for dy in (-0.75, 0.75):
                p.box((0.12, 0.12, 3.35), (cx + dx, cy + dy, 1.675), post)
        p.box((1.7, 1.7, 0.1), (cx, cy, 1.5), deck)
        p.box((1.5, 0.05, 0.6), (cx, cy + 0.8, 1.85), rail)

        def stripes(f, a=roof, b=roof2, cx=cx, cy=cy):
            c = f.calc_center_median()
            ang = math.atan2(c.y - cy, c.x - cx)
            return a if int((ang + math.pi) / (math.pi / 6)) % 2 else b
        p.cyl(1.4, 0.45, (cx, cy, 3.3), stripes, seg=12, r2=0.95, smooth=False)
        p.cyl(0.95, 0.6, (cx, cy, 3.75), stripes, seg=12, r2=0.0, smooth=False)
        p.sphere(0.1, (cx, cy, 4.4), roof, subdiv=1)
    p.box((0.05, 1.5, 0.6), (-2.95, 0.4, 1.85), rail)
    # 두 탑 사이 주황 굴다리
    p.cyl(0.5, 2.1, (-1.45, 0.4, 1.95), "#f07a1a", seg=10, rot=(0, 90, 0))
    p.cyl(0.36, 0.02, (-1.46, 0.4, 1.95), "#3a2a20", seg=10, rot=(0, 90, 0), smooth=False)
    p.cyl(0.36, 0.02, (0.64, 0.4, 1.95), "#3a2a20", seg=10, rot=(0, 90, 0), smooth=False)
    # 초록 터널 미끄럼틀(오른쪽 탑에서 앞쪽으로)
    p.tube([(2.1, 0.4, 1.95), (2.9, 0.3, 1.75), (3.45, -0.4, 1.45), (3.5, -1.3, 1.05), (3.1, -2.1, 0.7),
            (2.4, -2.55, 0.45)], 0.42, "#2e7d4f", seg=10, cap_color="#16402a")
    # 열린 미끄럼틀(왼쪽 탑에서 앞으로)
    a, b = V((-2.2, -0.45, 1.5)), V((-2.2, -2.75, 0.25))
    p.beam(a, b, 0.62, "#fdd835", depth=0.05)
    for dx in (-0.31, 0.31):
        p.beam(a + V((dx, 0, 0.1)), b + V((dx, 0, 0.1)), 0.06, "#f9a825")
    p.box((0.62, 0.35, 0.05), (-2.2, -2.9, 0.23), "#fdd835")
    # 뒤 사다리
    for dx in (-0.25, 0.25):
        p.beam((-2.2 + dx, 2.05, 0.0), (-2.2 + dx, 1.2, 1.5), 0.06, post)
    for i in range(1, 5):
        t = i / 5
        p.beam((-2.45, 2.05 - 0.85 * t, 1.5 * t), (-1.95, 2.05 - 0.85 * t, 1.5 * t), 0.05, rail)


STEP_COUNT = 12


def build_stairs(k):
    """원점 = 계단 한가운데 높이 1.2. 앞(-Y, glTF +Z)이 아래 끝(y -3, z -1.2), 뒤로 올라간다."""
    p = k.body
    for i in range(STEP_COUNT):
        top = -1.1 + 0.2 * i
        y0 = -3.0 + 0.5 * i
        p.box((2.6, 0.5, top + 1.2), (0, y0 + 0.25, (top - 1.2) / 2), "#b3aca0" if i % 2 else "#a8a195")
    for x in (-1.4, 1.4):  # 옆 돌벽(경사)
        vs = [(x - 0.1, -3.0, -1.2), (x + 0.1, -3.0, -1.2), (x + 0.1, 3.0, -1.2), (x - 0.1, 3.0, -1.2),
              (x - 0.1, -3.0, -0.85), (x + 0.1, -3.0, -0.85), (x + 0.1, 3.0, 1.45), (x - 0.1, 3.0, 1.45)]
        fs = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)]
        p.poly(vs, fs, "#8f8a80")
    for y in (-2.7, 0.0, 2.7):  # 오른쪽 난간
        z = -1.2 + 2.4 * (y + 3.0) / 6.0 + 0.25
        p.box((0.06, 0.06, 0.9), (1.4, y, z + 0.45), "darkgray")
    p.beam((1.4, -2.7, -0.95 + 0.9 + 0.135), (1.4, 2.7, 1.2 + 0.25 + 0.9 - 0.135), 0.06, "darkgray")


def build_pine(k):
    p = k.body
    p.box((0.34, 0.34, 4.4), (0, 0, 2.2), "#7b4a32", taper=0.65)
    p.sphere(1.4, (0, 0, 4.0), "#2f5e3a", subdiv=1, scale=(1, 1, 0.6))
    p.sphere(1.15, (0.2, -0.1, 5.0), "#3b6e45", subdiv=1, scale=(1, 1, 0.65))
    p.sphere(0.85, (-0.05, 0.08, 6.1), "#2f5e3a", subdiv=1, scale=(1, 1, 0.95))
    p.box((1.0, 0.12, 0.12), (0.45, 0, 3.4), "#7b4a32", rot=(0, -30, 0))


def build_pavilion(k):
    p = k.body
    wood, post, roof, roof_dark = "#9c6b3f", "#5a3b26", "#4e7a45", "#3a5e33"
    p.box((6.0, 5.0, 0.08), (0, 0, 0.04), wood)
    for x in (-2.6, 2.6):
        for y in (-2.1, 2.1):
            p.box((0.24, 0.24, 2.5), (x, y, 1.33), post)
    for y in (-2.1, 2.1):
        p.box((5.6, 0.2, 0.2), (0, y, 2.5), post)
    for x in (-2.6, 2.6):
        p.box((0.2, 4.6, 0.2), (x, 0, 2.5), post)
    e, r = 2.6, 3.5
    hw, hd = 3.3, 2.8
    vs = [(-hw, -hd, e), (hw, -hd, e), (hw, hd, e), (-hw, hd, e), (-1.4, 0, r), (1.4, 0, r)]
    fs = [(0, 1, 5, 4), (2, 3, 4, 5), (1, 2, 5), (3, 0, 4), (3, 2, 1, 0)]
    p.poly(vs, fs, lambda f: roof_dark if f.normal.z < -0.5 else roof)
    p.beam((-1.45, 0, r + 0.02), (1.45, 0, r + 0.02), 0.14, roof_dark)
    for s in (-1, 1):  # 기와 골(앞뒤 지붕면에 세로 줄)
        for i in range(7):
            x = -2.4 + i * 0.8
            xr = x * 1.4 / hw
            p.beam((x, s * hd, e + 0.03), (xr, 0, r + 0.03), 0.06, roof_dark)
    p.box((4.8, 0.42, 0.08), (0, 1.75, 0.45), wood)
    for x in (-2.0, 0, 2.0):
        p.box((0.1, 0.36, 0.37), (x, 1.75, 0.225), post)


def build_sandbox(k):
    p = k.body
    curb = "#b89b72"
    p.box((14.0, 0.25, 0.2), (0, -3.875, 0.1), curb)
    p.box((14.0, 0.25, 0.2), (0, 3.875, 0.1), curb)
    p.box((0.25, 7.5, 0.2), (-6.875, 0, 0.1), curb)
    p.box((0.25, 7.5, 0.2), (6.875, 0, 0.1), curb)
    p.box((13.5, 7.5, 0.06), (0, 0, 0.03), "#e9d8a6")


def ex_post(p, x, y, h, color="#f0f0ea"):
    p.box((0.3, 0.3, 0.05), (x, y, 0.025), "concrete")
    p.box((0.13, 0.13, h), (x, y, h / 2), color)


def build_ex_walker(k):
    p = k.body
    ex_post(p, 0, 0.25, 1.7)
    p.box((0.3, 0.04, 0.45), (0, 0.17, 1.15), "#2e8b57")  # 안내판
    p.beam((-0.55, 0.25, 1.65), (0.55, 0.25, 1.65), 0.07, "#f0f0ea")
    for x in (-0.55, 0.55):
        p.beam((x, 0.25, 1.65), (x, -0.15, 1.45), 0.05, "#2e8b57")
    for x in (-0.25, 0.25):
        p.beam((x, 0.25, 1.35), (x, 0.02, 0.2), 0.06, "#2e8b57")
        p.box((0.26, 0.3, 0.04), (x, -0.02, 0.18), "#fdd835")


def build_ex_twister(k):
    p = k.body
    ex_post(p, 0, 0.3, 1.45)
    p.beam((-0.45, 0.25, 1.5), (0.45, 0.25, 1.5), 0.06, "#2e8b57")
    for x in (-0.45, 0.45):
        p.beam((x, 0.25, 1.5), (x, 0.3, 1.2), 0.06, "#2e8b57")
    p.box((1.1, 0.3, 0.06), (0, 0.0, 0.03), "concrete")
    for x in (-0.35, 0.35):
        p.cyl(0.25, 0.1, (x, -0.1, 0.05), "#fdd835", seg=8, smooth=False)
        p.cyl(0.05, 0.08, (x, -0.1, 0.0), "darkgray", seg=6, smooth=False)


def build_ex_pullup(k):
    p = k.body
    for x, h in ((-0.6, 2.35), (0.0, 2.35), (0.6, 1.85)):
        ex_post(p, x, 0, h)
    p.beam((-0.6, 0, 2.25), (0.0, 0, 2.25), 0.05, "#2e8b57")
    p.beam((0.0, 0, 1.75), (0.6, 0, 1.75), 0.05, "#2e8b57")


def build_dong101(mats):
    nodes = []
    for name, fn in [("apt_101", build_apt), ("planter_blue", build_planter), ("parking_car", build_car),
                     ("pillar", build_pillar), ("statue", build_statue), ("monument", build_monument),
                     ("hedge", build_hedge), ("flowerbed_pink", build_flowerbed_pink),
                     ("bench", build_bench_wood), ("tree", lambda k: build_tree(k, "#4f9e3f", "#6cb84f")),
                     ("lamp", build_lamp_globe),
                     ("fence", lambda k: build_fence(k, "#e8e4d8", "#cfcabd")),
                     ("swing", build_swing), ("seesaw", build_seesaw), ("spring_rider", build_spring_rider),
                     ("slide_tower", build_slide_tower), ("stairs", build_stairs), ("pine", build_pine),
                     ("pavilion", build_pavilion), ("sandbox", build_sandbox),
                     ("exercise_walker", build_ex_walker), ("exercise_twister", build_ex_twister),
                     ("exercise_pullup", build_ex_pullup)]:
        k = Kind(name, mats)
        fn(k)
        nodes.append(k.finish())
    k = Kind("sign_parkseung", mats)
    build_arrow_sign(k, "sign_parkseung_face", "SignParkseungFace", "#2e7d32", -1)
    nodes.append(k.finish())
    return nodes


# ---------- 점검 ----------

def bounds(node):
    pts = []
    for child in node.children:
        if child.type == "MESH":
            pts.extend(child.matrix_world @ v.co for v in child.data.vertices)
    lo = V((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = V((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    low = [p for p in pts if p.z < lo.z + 1.2]
    glo = V((min(p.x for p in low), min(p.y for p in low), 0))
    ghi = V((max(p.x for p in low), max(p.y for p in low), 0))
    return lo, hi, glo, ghi


def report(nodes, footprints):
    total = 0
    for node in nodes:
        tris = C.tri_count(node.children)
        total += tris
        lo, hi, glo, ghi = bounds(node)
        fp = footprints.get(node.name)
        spec = f"spec {fp['w']}x{fp['d']}x{fp['h']}" if fp else "deco"
        print(f"PROP {node.name:18s} tris {tris:5d}  size {hi.x - lo.x:5.2f}x{hi.y - lo.y:5.2f}"
              f" z {lo.z:5.2f}..{hi.z:5.2f}  ground {ghi.x - glo.x:5.2f}x{ghi.y - glo.y:5.2f}  {spec}"
              f"  children {[c.name for c in node.children]}")
    print("TOTAL TRIS", total)


# ---------- 맵 데이터 ----------

def load_maps():
    """packages/shared 맵 데이터를 tsx로 읽는다(배치 조감 렌더·크기 점검용). 실패하면 None."""
    tsx = sorted(glob.glob(os.path.join(ROOT, "node_modules/.pnpm/tsx@*/node_modules/tsx/dist/cli.mjs")))
    if not tsx:
        print("WARN tsx 없음: 배치 조감 렌더를 건너뜀")
        return None
    code = ("import { MAPS, PROP_FOOTPRINTS } from './packages/shared/src/maps/index.ts';"
            "console.log(JSON.stringify({ maps: MAPS, footprints: PROP_FOOTPRINTS }));")
    out = subprocess.run(["node", tsx[-1], "-e", code], cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        print("WARN 맵 데이터 읽기 실패:", out.stderr[:400])
        return None
    return json.loads(out.stdout)


def ground_height(m, x, z):
    h = m["heightAt"]
    if h == "flat":
        return 0.0
    s = h["stairs"]
    fx, fz, tx, tz = s["from"]["x"], s["from"]["z"], s["to"]["x"], s["to"]["z"]
    dx, dz = tx - fx, tz - fz
    t = ((x - fx) * dx + (z - fz) * dz) / (dx * dx + dz * dz)
    return max(0.0, min(1.0, t)) * s["topY"]


# ---------- 렌더 ----------

SURFACE_COLORS = {
    "grass": "#7cc365", "road": "#4a4a4f", "sidewalk": "#cfcbc1", "plaza": "#e6d8c0",
    "paving": "#cdb9a0", "sand": "#e5d3a1", "dirt": "#b89b72", "slope": "#7e8f55", "parking": "#6b6b70",
}


def place(node, x, y, z=0.0, rot=0.0):
    node.location = (x, y, z)
    node.rotation_euler = (0, 0, rot)


def set_visible(nodes, visible):
    for node in nodes:
        for obj in [node, *node.children]:
            obj.hide_render = not visible


def lineup_render(path, nodes, by_name, names, gap=1.2, az=28, el=20, res=(1400, 640), extra=1.25):
    set_visible(nodes, False)
    sel = [by_name[n] for n in names]
    widths = []
    for node in sel:
        place(node, 0, 0)
        bpy.context.view_layer.update()
        lo, hi, _, _ = bounds(node)
        widths.append((node, lo, hi))
    total = sum(hi.x - lo.x for _, lo, hi in widths) + gap * (len(sel) - 1)
    x = -total / 2
    top = 0
    for node, lo, hi in widths:
        place(node, x - lo.x, 0)
        x += hi.x - lo.x + gap
        top = max(top, hi.z)
    set_visible(sel, True)
    bpy.context.view_layer.update()
    aspect = res[0] / res[1]
    size = max(total / aspect, top) * extra
    C.render_view(path, (0, 0, top * 0.45), size, az, el,
                  resolution=res, lens=60)
    for node in sel:
        place(node, 0, 0)


def map_render(path, nodes, by_name, m, res=(1600, 900), az=0, el=55, size=None):
    """맵 데이터 배치 그대로 인스턴스를 깔고 조감으로 찍는다(맵 가운데 = 원점)."""
    set_visible(nodes, False)
    W, D = m["widthCells"] * m["cellSize"], m["depthCells"] * m["cellSize"]
    made = []

    def to_b(x, z):
        return x - W / 2, -(z - D / 2)

    gmat = C.make_material("MapGround", (1, 1, 1), roughness=1.0, vertex_color="Color")
    g = Part()
    for i, s in enumerate(m["surfaces"]):
        x0, z0, x1, z1 = s["min"]["x"], s["min"]["z"], s["max"]["x"], s["max"]["z"]
        zs = [z0 + (z1 - z0) * j / max(1, int(z1 - z0)) for j in range(int(z1 - z0) + 1)]
        verts, faces = [], []
        for j, z in enumerate(zs):
            for x in (x0, x1):
                bx, by = to_b(x, z)
                verts.append((bx, by, ground_height(m, x, z) + 0.02 * i))
            if j:
                a = 2 * (j - 1)
                faces.append((a + 2, a + 3, a + 1, a))
        g.poly(verts, faces, SURFACE_COLORS.get(s["kind"], "#888888"))
    made.append(g.to_object("MapGroundMesh", gmat, None))
    if m["heightAt"] != "flat":  # 윗단 옹벽 앞면
        z = m["heightAt"]["stairs"]["to"]["z"]
        wall = Part()
        _, by = to_b(0, z)
        wall.box((W, 0.3, 2.4), (0, by + 0.15, 1.2), "#9a8f7a")
        made.append(wall.to_object("MapWall", gmat, None))
    items = [(p["kind"], p["at"]["x"], p["at"]["z"], p["rotY"]) for p in m["props"]]
    items += [(f"deco_{i}", s["x"], s["z"], 0.0) for i, s in enumerate(m["decorationSlots"])]
    for kind, x, z, rot in items:
        src = by_name[kind]
        bx, by = to_b(x, z)
        inst = C.link(bpy.data.objects.new(f"inst_{kind}", None))
        inst.location = (bx, by, ground_height(m, x, z))
        inst.rotation_euler = (0, 0, rot)
        for child in src.children:
            c = child.copy()
            c.hide_render = False
            C.link(c, inst)
            made.append(c)
        made.append(inst)
    bpy.context.view_layer.update()
    C.render_view(path, (0, 0, 0), size or D * 1.2, az, el, resolution=res, lens=50)
    for obj in made:
        bpy.data.objects.remove(obj, do_unlink=True)


def render_all(map_id, nodes, maps_data, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    by_name = {n.name: n for n in nodes}
    C.setup_render(resolution=(1400, 640))
    # 바닥은 소품 렌더에서는 넓게
    floor = bpy.data.objects.get("RenderFloor")
    floor.scale = (6, 6, 1)
    out = lambda name: os.path.join(out_dir, f"props-{map_id}-{name}.png")  # noqa: E731
    if map_id == "parkseung":
        lineup_render(out("buildings"), nodes, by_name,
                      ["gate_arch", "house_a", "house_b", "house_c", "billboard"], gap=1.5)
        lineup_render(out("small"), nodes, by_name,
                      ["tree", "lamp", "bench", "flowerbed", "fence", "minigame_gate", "sign_bugeo",
                       "sign_dong101"], gap=0.8, az=24, el=14)
        lineup_render(out("deco"), nodes, by_name, [f"deco_{i}" for i in range(10)], gap=0.8, az=24, el=16)
        for view, az in (("statue", 0), ("statue-side", 40)):
            lineup_render(out(view), nodes, by_name, ["seungjil_statue"], az=az, el=10, res=(700, 900))
    else:
        lineup_render(out("apt"), nodes, by_name, ["apt_101"], az=20, el=8, res=(1000, 760), extra=1.35)
        lineup_render(out("playground"), nodes, by_name,
                      ["slide_tower", "swing", "seesaw", "spring_rider", "pavilion", "sandbox"], gap=1.0,
                      az=26, el=22)
        lineup_render(out("small"), nodes, by_name,
                      ["pillar", "statue", "monument", "hedge", "flowerbed_pink", "planter_blue",
                       "parking_car", "bench", "lamp", "fence"], gap=0.7, az=24, el=16)
        lineup_render(out("misc"), nodes, by_name,
                      ["stairs", "pine", "tree", "exercise_walker", "exercise_twister", "exercise_pullup",
                       "sign_parkseung"], gap=0.9, az=30, el=16)
    if maps_data:
        floor.hide_render = True
        m = maps_data["maps"][map_id]
        if map_id == "parkseung":
            map_render(out("map"), nodes, by_name, m, res=(1400, 700), az=0, el=58, size=58)
        else:
            map_render(out("map"), nodes, by_name, m, res=(900, 1060), az=0, el=60, size=92)
        floor.hide_render = False
    set_visible(nodes, True)


def main():
    args = C.parse_args({"--map": {"required": True, "choices": ["parkseung", "dong101"]}})
    C.reset_scene()
    mats = make_materials(args.map)
    nodes = build_parkseung(mats) if args.map == "parkseung" else build_dong101(mats)
    maps_data = load_maps()
    if maps_data:
        kinds = [p["kind"] for p in maps_data["maps"][args.map]["props"]]
        missing = sorted(set(kinds) - {n.name for n in nodes})
        if missing:
            raise SystemExit(f"맵에 있는데 모델이 없는 kind: {missing}")
    report(nodes, maps_data["footprints"] if maps_data else {})
    C.export_glb(args.out, nodes)
    if args.renders:
        render_all(args.map, nodes, maps_data, args.renders)


main()
