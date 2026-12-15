"""씅질이(박씅질 이장) 모델·리그·클립·렌더를 처음부터 만든다.

    blender -b -P assets-src/blender/seungjil.py -- \
        --out apps/client/public/models/seungjil.glb --renders assets-src/blender/renders

레퍼런스 사진에서 살린 것: 넓게 벌어져 바깥으로 기운 큰 귀, 평평한 정수리, 아래로 좁아지는
갸름한 얼굴, 코 쪽으로 처진 반쯤 감긴 황록색 눈, 아래로 길게 휘는 흰 수염, 꼿꼿한 앉은 자세.
"""

import math
import os
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__를 남기지 않는다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import common as C  # noqa: E402

V = Vector

# ---------- 색 (선형 RGB) ----------

FUR_BASE = C.srgb((10, 10, 12))
FUR_SHEEN = C.srgb((34, 38, 52))
FUR_WARM = C.srgb((17, 13, 12))
SOCKET = C.srgb((4, 4, 5))
PUPIL = C.srgb((3, 3, 3))
IRIS_RIM = C.srgb((108, 110, 70))
IRIS_MID = C.srgb((160, 158, 104))
IRIS_GLOW = C.srgb((124, 130, 64))
EAR_INNER = C.srgb((56, 56, 63))
EAR_TUFT = C.srgb((191, 192, 196))
WHITE = C.srgb((236, 236, 230))
WHISKER = C.srgb((216, 216, 220))
NOSE = C.srgb((42, 42, 48))
MOUTH = C.srgb((120, 34, 44))
TONGUE = C.srgb((214, 104, 116))

SHEEN_DIR = V((0.3, -0.45, 0.84)).normalized()


class Fur:
    """면 방향에 따라 푸른 윤기를 섞는 털 색. sheen=윤기 배율, warm=갈색 기 비율."""

    def __init__(self, sheen=1.0, warm=0.0, dark=0.0):
        self.sheen = sheen
        self.warm = warm
        self.dark = dark

    def color(self, normal, index, jitter=0.12):
        k = max(normal.dot(SHEEN_DIR), 0.0)
        amount = min((0.03 + 0.55 * k ** 3) * self.sheen, 1.0)
        base = [b + (w - b) * self.warm for b, w in zip(FUR_BASE, FUR_WARM)]
        grain = 1.0 + jitter * (((index * 7919) % 13) / 12.0 - 0.5)
        return tuple((b + (s - b) * amount) * grain * (1.0 - self.dark)
                     for b, s in zip(base, FUR_SHEEN))


class Corners:
    """면 모서리마다 다른 색(그라데이션용)."""

    def __init__(self, colors):
        self.colors = list(colors)


MAT_FUR, MAT_EYE = 0, 1


def swap_side(name):
    if name.endswith("L"):
        return name[:-1] + "R"
    if name.endswith("R"):
        return name[:-1] + "L"
    return name


class Builder:
    """파츠를 모아 스킨 메시 하나로 만든다(면 색·재질·본 가중치 포함)."""

    def __init__(self):
        self.verts, self.faces, self.colors, self.mats, self.weights = [], [], [], [], []
        self.smooth = []
        self._welded = {}

    def add(self, verts, faces, color=None, weights=None, mat=MAT_FUR, orient="auto", mirror=False,
            smooth=False):
        """smooth=True 인 파츠는 같은 자리의 꼭짓점을 서로 붙이고 면을 부드럽게 음영한다."""
        verts = [V(v) for v in verts]
        faces = [tuple(f) for f in faces]
        colors = color if isinstance(color, list) else [color or Fur()] * len(faces)
        wlist = weights if isinstance(weights, list) else [weights] * len(verts)
        self._add(verts, faces, colors, wlist, mat, orient, smooth)
        if mirror:
            mverts = [V((-v.x, v.y, v.z)) for v in verts]
            mfaces = [tuple(reversed(f)) for f in faces]
            mcolors = [Corners(reversed(c.colors)) if isinstance(c, Corners) else c for c in colors]
            mweights = [{swap_side(k): w for k, w in d.items()} for d in wlist]
            morient = orient
            if isinstance(orient, Vector):
                morient = V((-orient.x, orient.y, orient.z))
            elif callable(orient):
                def morient(c, _f=orient):
                    r = _f(V((-c.x, c.y, c.z)))
                    return V((-r.x, r.y, r.z))
            self._add(mverts, mfaces, mcolors, mweights, mat, morient, smooth)

    def _add(self, verts, faces, colors, wlist, mat, orient, smooth):
        if orient == "auto":
            volume = 0.0
            for f in faces:
                for i in range(1, len(f) - 1):
                    volume += verts[f[0]].dot(verts[f[i]].cross(verts[f[i + 1]]))
            if volume < 0:
                faces, colors = self._flip(faces, colors, range(len(faces)))
        elif orient is not None:
            bad = []
            for fi, f in enumerate(faces):
                normal = (verts[f[1]] - verts[f[0]]).cross(verts[f[2]] - verts[f[0]])
                center = sum((verts[i] for i in f), V()) / len(f)
                want = orient(center) if callable(orient) else orient
                if normal.dot(want) < 0:
                    bad.append(fi)
            faces, colors = self._flip(faces, colors, bad)
        index = []
        for v, w in zip(verts, wlist):
            key = (round(v.x, 5), round(v.y, 5), round(v.z, 5)) if smooth else None
            if key is None or key not in self._welded:
                if key is not None:
                    self._welded[key] = len(self.verts)
                index.append(len(self.verts))
                self.verts.append(v)
                self.weights.append(w)
            else:
                index.append(self._welded[key])
        self.faces += [tuple(index[i] for i in f) for f in faces]
        self.colors += colors
        self.mats += [mat] * len(faces)
        self.smooth += [smooth] * len(faces)

    @staticmethod
    def _flip(faces, colors, indices):
        faces, colors = list(faces), list(colors)
        for fi in indices:
            faces[fi] = tuple(reversed(faces[fi]))
            if isinstance(colors[fi], Corners):
                colors[fi] = Corners(reversed(colors[fi].colors))
        return faces, colors

    def build(self, name, materials, arm):
        obj = C.mesh_object(name, self.verts, self.faces)
        mesh = obj.data
        for m in materials:
            mesh.materials.append(m)
        layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        for poly in mesh.polygons:
            poly.use_smooth = self.smooth[poly.index]
        mesh.update()
        for poly in mesh.polygons:
            poly.material_index = self.mats[poly.index]
            spec = self.colors[poly.index]
            for k, li in enumerate(poly.loop_indices):
                if isinstance(spec, Fur) and poly.use_smooth:
                    rgb = spec.color(mesh.vertices[poly.vertices[k]].normal, 0, jitter=0.0)
                elif isinstance(spec, Fur):
                    rgb = spec.color(poly.normal, poly.index)
                elif isinstance(spec, Corners):
                    rgb = spec.colors[k]
                else:
                    rgb = spec
                layer.data[li].color = (rgb[0], rgb[1], rgb[2], 1.0)
        by_weight = {}
        for vi, w in enumerate(self.weights):
            by_weight.setdefault(tuple(sorted(w.items())), []).append(vi)
        for key, indices in by_weight.items():
            C.set_weights(obj, indices, dict(key))
        return C.bind(obj, arm)


# ---------- 형태 치수 ----------

HEAD_C = V((0.0, -0.335, 0.545))


HEAD_SX = 1.08  # 사진처럼 넓적한 얼굴이 되게 머리 좌표의 가로를 늘린다


def hl(x, y, z):
    """머리 기준 좌표(머리 중심 원점) → 아마추어 좌표."""
    return HEAD_C + V((x * HEAD_SX, y, z))


# 머리 수평 단면: (z, 앞중앙 y, 앞옆, 볼, 옆 반폭, 옆 y, 뒤중앙 y). 왼쪽(+x)만 적고 대칭.
# 정면 윤곽은 귀 사이가 평평한 낮은 정수리 → 눈 바로 아래에서 가장 넓은 볼 → 좁은 턱(쐐기꼴).
HEAD_RINGS = [
    (-0.112, -0.078, (0.013, -0.076), (0.022, -0.058), 0.026, -0.020, 0.020),
    (-0.100, -0.094, (0.020, -0.091), (0.040, -0.066), 0.048, -0.012, 0.045),
    (-0.084, -0.102, (0.026, -0.098), (0.060, -0.068), 0.072, -0.008, 0.066),
    (-0.064, -0.107, (0.030, -0.103), (0.084, -0.071), 0.098, -0.006, 0.082),
    (-0.044, -0.108, (0.026, -0.105), (0.100, -0.074), 0.118, -0.004, 0.094),
    (-0.027, -0.108, (0.012, -0.106), (0.104, -0.076), 0.123, 0.000, 0.103),
    (0.030, -0.108, (0.012, -0.106), (0.104, -0.076), 0.121, 0.000, 0.110),
    (0.056, -0.104, (0.024, -0.102), (0.100, -0.073), 0.117, 0.000, 0.108),
    (0.082, -0.094, (0.030, -0.091), (0.094, -0.064), 0.110, 0.000, 0.102),
    (0.099, -0.076, (0.030, -0.074), (0.084, -0.050), 0.100, 0.000, 0.090),
    (0.108, -0.054, (0.028, -0.053), (0.070, -0.036), 0.086, 0.000, 0.070),
    (0.111, -0.032, (0.022, -0.032), (0.048, -0.022), 0.060, 0.000, 0.044),
    (0.112, -0.014, (0.010, -0.014), (0.020, -0.008), 0.026, 0.004, 0.020),
]
EYE_RING = 5  # 이 단면과 다음 단면 사이의 앞옆~볼 면에 눈구멍을 낸다

EYE_HALF_W = 0.024
EYE_H = 0.032
EYE_TILT = math.radians(4.0)   # 눈꼬리가 살짝 높다
EYE_U, EYE_V = 0.042, 0.027
SOCKET_DEPTH = 0.006
LID_DEPTH = 0.0012             # 눈꺼풀은 얼굴 면과 거의 같은 높이(깊으면 찌푸린 눈썹 그늘이 된다)
LID_REST_T = 0.12              # 윗눈꺼풀 아랫선(눈 높이 비율). 홍채 위 38%를 덮는다
LID_SLOPE = 0.03


def head_ring(spec):
    z, fy, fl, cl, w, ys, by = spec
    # 볼 모서리와 뒤통수는 타원 호로 둥글린다
    cheek = (cl[0] + (w - cl[0]) * 0.72, ys + (cl[1] - ys) * 0.68)
    back = [(w * math.cos(math.radians(a)), ys + (by - ys) * math.sin(math.radians(a))) for a in (32, 62)]
    half = [(0.0, fy), fl, cl, cheek, (w, ys)] + back + [(0.0, by)]
    pts = half + [(-x, y) for x, y in reversed(half[1:-1])]
    return [hl(x, y, z) for x, y in pts]


def eye_frame():
    """왼쪽 눈(+x)이 놓이는 면의 좌표계와 눈 모양을 계산한다."""
    r0, r1 = head_ring(HEAD_RINGS[EYE_RING]), head_ring(HEAD_RINGS[EYE_RING + 1])
    p_ib, p_ob, p_ot, p_it = r0[1], r0[2], r1[2], r1[1]
    u = (p_ob - p_ib).normalized()
    up = p_it - p_ib
    v = (up - u * up.dot(u)).normalized()
    n = u.cross(v)
    if n.y > 0:
        n = -n
    origin = p_ib + u * EYE_U + v * EYE_V
    cos_t, sin_t = math.cos(EYE_TILT), math.sin(EYE_TILT)

    def at(s, t, depth=0.0):
        a, b = s * cos_t - t * sin_t, s * sin_t + t * cos_t
        return origin + u * a + v * b - n * depth

    return {"corners": (p_ib, p_ob, p_ot, p_it), "n": n, "at": at, "origin": origin}


def almond(at, depth):
    """눈 윤곽 10점: 눈머리, 아래 4점, 눈꼬리, 위 3점... 순서로 한 바퀴."""
    a, h = EYE_HALF_W, EYE_H
    pts = [(-a, 0.04 * h), (-0.68 * a, -0.32 * h), (-0.25 * a, -0.48 * h), (0.25 * a, -0.50 * h),
           (0.70 * a, -0.36 * h), (a, 0.08 * h), (0.55 * a, 0.42 * h), (0.0, 0.5 * h),
           (-0.55 * a, 0.38 * h)]
    return [at(s, t, depth) for s, t in pts]


def lid_anchor():
    f = eye_frame()
    top = 0.5 * EYE_H + 0.004
    return f["at"](0.0, top, LID_DEPTH), f["at"](0.0, top - 0.03, LID_DEPTH)


def mirror_bone(bone):
    name, parent, head, tail = bone
    return (swap_side(name), swap_side(parent), V((-head[0], head[1], head[2])),
            V((-tail[0], tail[1], tail[2])))


FRONT_X, HIND_X = 0.082, 0.105

TAIL_BASE = V((0.0, 0.325, 0.425))
TAIL_DIR = V((0.0, math.cos(math.radians(28)), math.sin(math.radians(28))))
TAIL_SEG = 0.096
TAIL_N = 5


def make_bones():
    lid_head, lid_tail = lid_anchor()
    bones = [
        ("Root", None, V((0, 0, 0)), V((0, 0, 0.08))),
        ("Hips", "Root", V((0, 0.24, 0.405)), V((0, 0.11, 0.41))),
        ("Spine", "Hips", V((0, 0.11, 0.41)), V((0, -0.04, 0.41))),
        ("Chest", "Spine", V((0, -0.04, 0.41)), V((0, -0.19, 0.42))),
        ("Neck", "Chest", V((0, -0.19, 0.42)), hl(0, 0.07, -0.045)),
        ("Head", "Neck", hl(0, 0.07, -0.045), hl(0, -0.03, -0.02)),
        ("Jaw", "Head", hl(0, -0.064, -0.080), hl(0, -0.13, -0.094)),
    ]
    for i in range(TAIL_N):
        bones.append((f"Tail{i + 1}", f"Tail{i}" if i else "Hips",
                      TAIL_BASE + TAIL_DIR * (TAIL_SEG * i), TAIL_BASE + TAIL_DIR * (TAIL_SEG * (i + 1))))
    left = [
        ("EarL", "Head", hl(0.082, 0.0, 0.074), hl(0.150, 0.008, 0.170)),
        ("LidL", "Head", lid_head, lid_tail),
        ("FrontUpperL", "Chest", V((FRONT_X, -0.165, 0.35)), V((FRONT_X, -0.128, 0.215))),
        ("FrontLowerL", "FrontUpperL", V((FRONT_X, -0.128, 0.215)), V((FRONT_X, -0.152, 0.055))),
        ("FrontPawL", "FrontLowerL", V((FRONT_X, -0.152, 0.055)), V((FRONT_X, -0.20, 0.01))),
        ("HindUpperL", "Hips", V((HIND_X, 0.215, 0.36)), V((HIND_X, 0.135, 0.225))),
        ("HindLowerL", "HindUpperL", V((HIND_X, 0.135, 0.225)), V((HIND_X, 0.265, 0.115))),
        ("HindFootL", "HindLowerL", V((HIND_X, 0.265, 0.115)), V((HIND_X, 0.225, 0.01))),
    ]
    bones += left + [mirror_bone(b) for b in left]
    return bones


BONES = make_bones()
HEAD = {name: head for name, _, head, _ in BONES}
PARENT = {name: parent for name, parent, _, _ in BONES}
FRONT_CONTACT = V((0.0, -0.020, -0.055))  # 앞발 본 머리(손목) → 발바닥 접지점
HIND_CONTACT = V((0.0, -0.037, -0.115))   # 뒷발 본 머리(뒤꿈치) → 발바닥 접지점


# ---------- 메시 ----------

def ring_round(center, u, v, w, h, n=12, power=2.6):
    """u·v 평면 위의 둥근 사각(초타원) 단면. n점."""
    pts = []
    for i in range(n):
        a = 2 * math.pi * (i + 0.5) / n
        c, sn = math.cos(a), math.sin(a)
        x = w * math.copysign(abs(c) ** (2 / power), c)
        y = h * math.copysign(abs(sn) ** (2 / power), sn)
        pts.append(V(center) + V(u) * x + V(v) * y)
    return pts


def ring_oct(center, u, v, w, h, chamfer=0.4):
    """u·v 평면 위의 모서리 깎은 사각 단면(8점)."""
    c = min(w, h) * chamfer
    pts = [(w - c, -h), (w, -h + c), (w, h - c), (w - c, h), (-(w - c), h), (-w, h - c), (-w, -h + c),
           (-(w - c), -h)]
    return [V(center) + V(u) * x + V(v) * y for x, y in pts]


X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))


def build_head(b):
    rings = [head_ring(s) for s in HEAD_RINGS]
    verts, faces = C.loft(rings)
    n = len(rings[0])
    a, bb = EYE_RING * n, (EYE_RING + 1) * n
    holes = {(a + 1, a + 2, bb + 2, bb + 1), (a + n - 2, a + n - 1, bb + n - 1, bb + n - 2)}
    faces = [f for f in faces if f not in holes]
    # 면마다 각이 지면 가로 띠가 헬멧처럼 보여서 머리는 부드럽게 음영한다
    b.add(verts, faces, Fur(), {"Head": 1}, smooth=True)


def build_eye(b):
    f = eye_frame()
    at, n = f["at"], f["n"]
    p_ib, p_ob, p_ot, p_it = f["corners"]
    head_w = {"Head": 1}

    hole = almond(at, 0.0)
    k = len(hole)
    inner, b1, b2, b3, b4, outer, t3, t2, t1 = range(4, 4 + k)
    verts = [p_ib, p_ob, p_ot, p_it] + hole
    bl, br, tr, tl = 0, 1, 2, 3
    frame = [(bl, br, b3), (bl, b3, b2), (bl, b2, b1), (bl, b1, inner), (br, b4, b3), (br, outer, b4),
             (bl, inner, tl), (br, tr, outer), (tl, inner, t1), (tl, t1, t2), (tl, t2, tr),
             (tr, t2, t3), (tr, t3, outer)]
    b.add(verts, frame, Fur(), head_w, orient=n, mirror=True, smooth=True)

    back = almond(at, SOCKET_DEPTH)
    walls = [(i, (i + 1) % k, k + (i + 1) % k, k + i) for i in range(k)]
    center = at(0, 0, SOCKET_DEPTH * 0.5)
    b.add(hole + back, walls, SOCKET, head_w, orient=lambda c: center - c, mirror=True)

    pw = 0.0032
    p_top, p_bot = at(0, 0.5 * EYE_H, SOCKET_DEPTH), at(0, -0.42 * EYE_H, SOCKET_DEPTH)
    iris = back + [at(-pw, 0.04 * EYE_H, SOCKET_DEPTH), at(pw, 0.04 * EYE_H, SOCKET_DEPTH), p_bot]
    inner, b1, b2, b3, b4, outer, t3, t2, t1, pl, pr, pb = range(k + 3)
    iris_tris = [(pl, t2, t1), (pl, t1, inner), (pl, inner, b1), (pl, b1, b2), (pl, b2, pb),
                 (pb, b2, b3), (pr, pb, b3), (pr, b3, b4), (pr, b4, outer), (pr, outer, t3),
                 (pr, t3, t2)]
    iris_colors = [Corners([IRIS_MID if i in (pl, pr, pb) else IRIS_RIM for i in tri])
                   for tri in iris_tris]
    b.add(iris, iris_tris, iris_colors, head_w, mat=MAT_EYE, orient=n, mirror=True)
    b.add(iris, [(t2, pl, pb, pr)], PUPIL, head_w, orient=n, mirror=True)

    top = 0.5 * EYE_H + 0.004
    side = EYE_HALF_W + 0.005

    def bottom(s):
        return LID_REST_T * EYE_H + LID_SLOPE * s

    lid = [at(-side, top, LID_DEPTH), at(side, top, LID_DEPTH),
           at(side, bottom(side), LID_DEPTH), at(-side, bottom(-side), LID_DEPTH)]
    b.add(lid, [(0, 1, 2, 3)], Fur(), {"LidL": 1}, orient=n, mirror=True)


MUZZLE_Y = -0.1255  # 주둥이 앞면. 얼굴 면(-0.108)에서 1.7cm만 나온다


def build_muzzle(b):
    head_w = {"Head": 1}
    my = MUZZLE_Y
    # 낮고 넓은 주둥이 둔덕. 색은 털과 같은 검정이고 회색은 코 가죽에만 둔다
    back_half = [(0.050, -0.082), (0.058, -0.066), (0.050, -0.040), (0.022, -0.012)]
    front_half = [(0.034, -0.082), (0.043, -0.068), (0.037, -0.052), (0.019, -0.044)]

    def ring(half, y):
        return [hl(x, y, z) for x, z in half] + [hl(-x, y, z) for x, z in reversed(half)]

    verts, faces = C.loft([ring(back_half, -0.098), ring(front_half, my)])
    b.add(verts, faces, Fur(), head_w, smooth=True)

    # 인중과 살짝 처진 입꼬리(ㅅ 모양)
    y = my - 0.0012
    lines = [
        [hl(-0.0016, y, -0.062), hl(0.0016, y, -0.062), hl(0.0016, y, -0.072), hl(-0.0016, y, -0.072)],
        [hl(0.0, y, -0.0705), hl(0.0, y, -0.0735), hl(0.027, y, -0.0790), hl(0.027, y, -0.0765)],
        [hl(0.0, y, -0.0705), hl(-0.027, y, -0.0765), hl(-0.027, y, -0.0790), hl(0.0, y, -0.0735)],
    ]
    for quad in lines:
        b.add(quad, [(0, 1, 2, 3)], SOCKET, head_w, orient=-Y)

    # 코(가죽): 뒤집힌 삼각형
    nose = [hl(0.021, my - 0.003, -0.044), hl(-0.021, my - 0.003, -0.044), hl(0.0, my - 0.004, -0.062),
            hl(0.018, my + 0.012, -0.040), hl(-0.018, my + 0.012, -0.040), hl(0.0, my + 0.010, -0.060)]
    nose_faces = [(0, 2, 1), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5), (3, 4, 5)]
    b.add(nose, nose_faces, NOSE, head_w)

    # 송곳니: 입을 닫으면 턱 안에 숨는다
    for x in (0.016, -0.016):
        fang = [hl(x - 0.004, my + 0.008, -0.080), hl(x + 0.004, my + 0.008, -0.080),
                hl(x, my + 0.018, -0.080), hl(x, my + 0.018, -0.094)]
        b.add(fang, [(0, 1, 3), (1, 2, 3), (2, 0, 3), (0, 2, 1)], WHITE, head_w)

    # 입천장: 턱 안쪽 빈 곳에 들어가 있어 입을 벌릴 때만 보인다
    roof = [hl(0.022, my + 0.010, -0.0832), hl(-0.022, my + 0.010, -0.0832), hl(-0.032, -0.068, -0.0832),
            hl(0.032, -0.068, -0.0832)]
    b.add(roof, [(0, 1, 2, 3)], MOUTH, head_w, orient=-Z)

    # 아래턱: 윗면이 뚫린 그릇 모양(안쪽은 입속 색, 바닥은 혀)
    jaw_w = {"Jaw": 1}
    top_z, floor_z = -0.0825, -0.096
    outer_top = [hl(0.031, my + 0.004, top_z), hl(-0.031, my + 0.004, top_z), hl(-0.042, -0.060, top_z),
                 hl(0.042, -0.060, top_z)]
    outer_bottom = [hl(0.022, my + 0.014, -0.103), hl(-0.022, my + 0.014, -0.103),
                    hl(-0.032, -0.060, -0.109), hl(0.032, -0.060, -0.109)]
    inner_top = [hl(0.027, my + 0.008, top_z), hl(-0.027, my + 0.008, top_z), hl(-0.038, -0.064, top_z),
                 hl(0.038, -0.064, top_z)]
    inner_floor = [hl(0.021, my + 0.013, floor_z), hl(-0.021, my + 0.013, floor_z),
                   hl(-0.031, -0.066, floor_z), hl(0.031, -0.066, floor_z)]
    jaw_center = hl(0, -0.095, -0.095)
    sides = [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)]
    b.add(outer_top + outer_bottom, sides + [(4, 5, 6, 7)], Fur(sheen=0.8), jaw_w,
          orient=lambda c: c - jaw_center, smooth=True)
    b.add(outer_top + inner_top, sides, Fur(sheen=0.8), jaw_w, orient=Z)
    b.add(inner_top + inner_floor, sides, MOUTH, jaw_w, orient=lambda c: hl(0, -0.095, -0.085) - c)
    b.add(inner_floor, [(0, 1, 2, 3)], TONGUE, jaw_w, orient=Z)


def build_ear(b):
    w = {"EarL": 1}
    # 밑동을 머리 옆면 바깥까지 넓고 두껍게 잡아 옆에서도 삼각형으로 보이게 한다
    bo_f, bi_f = hl(0.121, -0.030, 0.026), hl(0.034, -0.046, 0.106)
    bi_b, bo_b = hl(0.040, 0.044, 0.104), hl(0.119, 0.050, 0.030)
    tip = hl(0.150, 0.008, 0.168)
    shell = [bo_f, bi_f, bi_b, bo_b, tip]
    b.add(shell, [(1, 2, 4), (2, 3, 4), (3, 0, 4), (0, 3, 2, 1)], Fur(sheen=1.2), w, mirror=True)

    # 앞면: 테두리는 털, 안쪽은 한 단 들어간 어두운 회색
    front_n = (bi_f - bo_f).cross(tip - bo_f).normalized()
    if front_n.y > 0:
        front_n = -front_n
    centroid = (bo_f + bi_f + tip) / 3
    inner = [centroid + (p - centroid) * 0.72 - front_n * 0.012 for p in (bo_f, bi_f, tip)]
    verts = [bo_f, bi_f, tip] + inner
    rim = [(0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)]
    b.add(verts, rim + [(3, 4, 5)], [Fur(sheen=0.7)] * 3 + [EAR_INNER], w, orient=front_n, mirror=True)

    # 귀 안쪽 가장자리에서 바깥 위로 비스듬히 뻗는 가는 털 가닥
    edge = (tip - bi_f).normalized()
    across = (bo_f - bi_f).normalized()
    for t, length, lift in ((0.14, 0.050, 0.45), (0.30, 0.046, 0.60), (0.48, 0.034, 0.75)):
        root = bi_f + (tip - bi_f) * t - front_n * 0.004
        verts, faces = whisker(root, across + edge * lift, length, -0.12, 0.0013)
        b.add(verts, faces, EAR_TUFT, w, mirror=True)


def whisker(start, direction, length, droop, radius, sweep=0.0):
    """가늘어지는 삼각 단면 수염. droop=끝이 처지는 정도, sweep=끝이 뒤로 휘는 정도."""
    direction = V(direction).normalized()
    steps = 5
    points = []
    for i in range(steps + 1):
        t = i / steps
        points.append(V(start) + direction * (length * t)
                      + V((0, sweep * length * t * t, -droop * length * t * t)))
    rings = []
    for i, p in enumerate(points):
        tangent = (points[min(i + 1, steps)] - points[max(i - 1, 0)]).normalized()
        side = tangent.cross(Z).normalized()
        up = side.cross(tangent)
        r = radius * (1.0 - 0.75 * i / steps)
        rings.append([p + up * r, p + (side * 0.87 - up * 0.5) * r, p + (-side * 0.87 - up * 0.5) * r])
    return C.loft(rings)


def build_whiskers(b):
    w = {"Head": 1}
    y = MUZZLE_Y + 0.006
    specs = [
        # 시작점, 방향, 길이, 처짐, 굵기, 뒤로 휨 — 옆과 약간 뒤로 뻗고 끝만 조금 내려간다
        (hl(0.040, y, -0.056), (0.96, 0.06, 0.20), 0.120, 0.10, 0.0013, 0.14),
        (hl(0.042, y, -0.061), (0.98, 0.10, 0.06), 0.150, 0.12, 0.0014, 0.18),
        (hl(0.042, y, -0.067), (0.97, 0.12, -0.08), 0.145, 0.13, 0.0014, 0.16),
        (hl(0.040, y, -0.073), (0.93, 0.08, -0.22), 0.115, 0.12, 0.0013, 0.12),
    ]
    for start, direction, length, droop, radius, sweep in specs:
        verts, faces = whisker(start, direction, length, droop, radius, sweep)
        first = len(b.verts)
        b.add(verts, faces, WHISKER, w, mirror=True)
        WHISKER_VERTS.update(range(first, len(b.verts)))


WHISKER_VERTS = set()  # 바닥 뚫림 점검에서 뺀다(엎드리면 수염 끝은 바닥에 묻혀도 된다)


def build_torso(b):
    # (y, 중심 높이, 반폭, 반높이). 등 높이는 그대로 두고 배 쪽으로 깊게, 옆으로 통통하게
    stations = [
        (0.350, 0.392, 0.046, 0.045, {"Hips": 1}),
        (0.305, 0.375, 0.100, 0.092, {"Hips": 1}),
        (0.200, 0.360, 0.124, 0.110, {"Hips": 1}),
        (0.080, 0.352, 0.120, 0.112, {"Hips": 0.35, "Spine": 0.65}),
        (-0.060, 0.346, 0.126, 0.120, {"Spine": 0.3, "Chest": 0.7}),
        (-0.160, 0.346, 0.124, 0.118, {"Chest": 1}),
        (-0.218, 0.340, 0.112, 0.112, {"Chest": 1}),
        (-0.258, 0.342, 0.082, 0.086, {"Chest": 1}),
    ]
    rings = [ring_round((0, y, zc), X, Z, w, h) for y, zc, w, h, _ in stations]
    weights = [st[4] for st in stations for _ in range(12)]
    verts, faces = C.loft(rings)
    colors = []
    for f in faces:
        c = sum((verts[i] for i in f), V()) / len(f)
        colors.append(Fur(warm=0.5, sheen=0.8) if c.y < -0.15 and c.z < 0.40 else Fur())
    b.add(verts, faces, colors, weights, smooth=True)


def build_neck(b):
    axis = V((0, -0.72, 0.69)).normalized()
    side = axis.cross(X).normalized()
    stations = [
        (V((0, -0.135, 0.375)), 0.105, 0.105, {"Chest": 1}),
        (V((0, -0.205, 0.432)), 0.094, 0.088, {"Chest": 0.4, "Neck": 0.6}),
        (V((0, -0.255, 0.488)), 0.086, 0.074, {"Neck": 0.55, "Head": 0.45}),
        (V((0, -0.300, 0.530)), 0.070, 0.060, {"Head": 1}),
    ]
    rings = [ring_round(c, X, side, w, h) for c, w, h, _ in stations]
    weights = [st[3] for st in stations for _ in range(12)]
    verts, faces = C.loft(rings)
    b.add(verts, faces, Fur(), weights, smooth=True)


def build_tail(b):
    side = TAIL_DIR.cross(X).normalized()
    radii = [0.030, 0.027, 0.025, 0.023, 0.019, 0.009]
    rings, weights = [], []
    for i, r in enumerate(radii):
        center = TAIL_BASE + TAIL_DIR * (TAIL_SEG * i - (0.03 if i == 0 else 0.0))
        rings.append(ring_oct(center, X, side, r, r, 0.5))
        if i == 0:
            w = {"Tail1": 1}
        elif i == TAIL_N:
            w = {f"Tail{TAIL_N}": 1}
        else:
            w = {f"Tail{i}": 0.5, f"Tail{i + 1}": 0.5}
        weights += [w] * 8
    verts, faces = C.loft(rings)
    b.add(verts, faces, Fur(), weights, smooth=True)


def build_legs(b):
    # (중심, x 반폭, y 반폭). 위쪽은 몸 안에서 시작해 둥글게 부풀었다가 발목으로 가늘어진다.
    # 발은 작고 바닥 모서리를 둥글린다. 뒤꿈치 앞쪽은 살로 메워 꺾임이 덜 보이게 한다.
    front = [
        ((FRONT_X - 0.004, -0.165, 0.392), 0.024, 0.044, {"FrontUpperL": 1}),
        ((FRONT_X, -0.158, 0.335), 0.042, 0.060, {"FrontUpperL": 1}),
        ((FRONT_X, -0.146, 0.280), 0.040, 0.052, {"FrontUpperL": 1}),
        ((FRONT_X, -0.128, 0.215), 0.035, 0.043, {"FrontUpperL": 0.5, "FrontLowerL": 0.5}),
        ((FRONT_X, -0.140, 0.130), 0.031, 0.034, {"FrontLowerL": 1}),
        ((FRONT_X, -0.152, 0.058), 0.027, 0.029, {"FrontLowerL": 0.5, "FrontPawL": 0.5}),
        ((FRONT_X, -0.164, 0.034), 0.030, 0.037, {"FrontPawL": 1}),
        ((FRONT_X, -0.166, 0.010), 0.029, 0.036, {"FrontPawL": 1}),
        ((FRONT_X, -0.164, 0.000), 0.021, 0.027, {"FrontPawL": 1}),
    ]
    hind = [
        ((HIND_X - 0.012, 0.215, 0.420), 0.022, 0.050, {"HindUpperL": 1}),
        ((HIND_X - 0.004, 0.205, 0.372), 0.046, 0.090, {"HindUpperL": 1}),
        ((HIND_X, 0.192, 0.315), 0.058, 0.104, {"HindUpperL": 1}),
        ((HIND_X, 0.165, 0.262), 0.054, 0.088, {"HindUpperL": 1}),
        ((HIND_X, 0.135, 0.218), 0.040, 0.056, {"HindUpperL": 0.5, "HindLowerL": 0.5}),
        ((HIND_X, 0.198, 0.165), 0.031, 0.046, {"HindLowerL": 1}),
        ((HIND_X, 0.250, 0.112), 0.027, 0.040, {"HindLowerL": 0.5, "HindFootL": 0.5}),
        ((HIND_X, 0.244, 0.056), 0.025, 0.032, {"HindFootL": 1}),
        ((HIND_X, 0.232, 0.032), 0.028, 0.036, {"HindFootL": 1}),
        ((HIND_X, 0.230, 0.010), 0.027, 0.035, {"HindFootL": 1}),
        ((HIND_X, 0.230, 0.000), 0.020, 0.026, {"HindFootL": 1}),
    ]
    for stations in (front, hind):
        rings = [ring_round(c, X, Y, wx, wy, 10, 2.4) for c, wx, wy, _ in stations]
        weights = [st[3] for st in stations for _ in range(10)]
        verts, faces = C.loft(rings)
        b.add(verts, faces, Fur(), weights, mirror=True, smooth=True)


def build_model():
    arm = C.create_armature("Seungjil", [(n, p, tuple(h), tuple(t)) for n, p, h, t in BONES])
    fur = C.make_material("SeungjilFur", (1, 1, 1), roughness=0.58, vertex_color="Color")
    eye = C.make_material("SeungjilEye", (1, 1, 1), roughness=0.25, vertex_color="Color",
                          emissive=IRIS_GLOW, emissive_strength=1.0)
    b = Builder()
    build_torso(b)
    build_neck(b)
    build_tail(b)
    build_legs(b)
    build_head(b)
    build_eye(b)
    build_muzzle(b)
    build_ear(b)
    build_whiskers(b)
    mesh = b.build("SeungjilMesh", [fur, eye], arm)
    return arm, mesh


# ---------- 자세 계산 (FK + 다리 2본 IK) ----------

LEGS = {
    "FL": ("FrontUpperL", "FrontLowerL", "FrontPawL", FRONT_CONTACT, V((0, 1, 0))),
    "FR": ("FrontUpperR", "FrontLowerR", "FrontPawR", FRONT_CONTACT, V((0, 1, 0))),
    "HL": ("HindUpperL", "HindLowerL", "HindFootL", HIND_CONTACT, V((0, -1, 0.15))),
    "HR": ("HindUpperR", "HindLowerR", "HindFootR", HIND_CONTACT, V((0, -1, 0.15))),
}
REST_PAW = {leg: HEAD[names[2]] + names[3] for leg, names in LEGS.items()}


def rest_pose():
    """자세 매개변수의 기본값(네 발로 선 휴지 자세). 각도는 도, 위치는 아마추어 좌표."""
    p = {
        "hips_pos": V((0, 0, 0)), "hips": V((0, 0, 0)), "spine": V((0, 0, 0)), "chest": V((0, 0, 0)),
        "neck": V((0, 0, 0)), "head": V((0, 0, 0)), "jaw": 0.0,
        "earL": V((0, 0, 0)), "earR": V((0, 0, 0)), "lidL": 0.0, "lidR": 0.0,
        "tail_puff": 0.0,  # 꼬리를 굵게 부풀리는 정도(Tail1 본의 굵기 방향 배율)
    }
    for i in range(TAIL_N):
        p[f"tail{i + 1}"] = V((0, 0, 0))
    for leg in LEGS:
        p[leg] = REST_PAW[leg].copy()      # 발바닥 접지점 목표
        p[leg + "_foot"] = V((0, 0, 0))    # 발 본의 절대 회전
        p[leg + "_pole"] = LEGS[leg][4].copy()
        p[leg + "_shift"] = V((0, 0, 0))   # 다리 뿌리(어깨·골반 관절)를 아마추어 축으로 민다
    return p


def blend(a, b, t):
    """두 자세 매개변수를 섞는다."""
    out = {}
    for k in a:
        out[k] = a[k].lerp(b[k], t) if isinstance(a[k], Vector) else a[k] + (b[k] - a[k]) * t
    return out


def frame_of(direction, normal):
    e1 = direction.normalized()
    e3 = (normal - e1 * normal.dot(e1)).normalized()
    e2 = e3.cross(e1)
    return Matrix((e1, e2, e3)).transposed()


def lid_scale(value):
    """눈꺼풀 값(-1 크게 뜸, 0 평소 반쯤 감김, 1 감음) → 눈꺼풀 본 길이 방향 배율."""
    return 1.0 + value * (2.3 if value >= 0 else 0.8)


def solve(p):
    """자세 매개변수 → {본: {"rot": Quaternion, "loc"?: Vector, "scale"?: tuple}}."""
    out = {}
    world = {"Root": Quaternion()}
    pos = {"Root": V((0, 0, 0))}

    def place(name, loc=None):
        par = PARENT[name]
        offset = HEAD[name] - HEAD[par]
        if loc is not None:
            offset = offset + loc
        pos[name] = pos[par] + world[par] @ offset

    def fk(name, euler=(0, 0, 0), loc=None, quat=None):
        place(name, loc)
        d = quat if quat is not None else C.euler_quat(euler)
        world[name] = world[PARENT[name]] @ d
        out[name] = {"rot": d}
        if loc is not None:
            out[name]["loc"] = V(loc)

    fk("Hips", p["hips"], loc=p["hips_pos"])
    fk("Spine", p["spine"])
    fk("Chest", p["chest"])
    fk("Neck", p["neck"])
    fk("Head", p["head"])
    fk("Jaw", (p["jaw"], 0, 0))
    fk("EarL", p["earL"])
    fk("EarR", (p["earR"].x, -p["earR"].y, -p["earR"].z))
    for i in range(TAIL_N):
        fk(f"Tail{i + 1}", p[f"tail{i + 1}"])
    out["Tail1"]["scale"] = (1.0 + p["tail_puff"], 1.0, 1.0 + p["tail_puff"])
    for side in "LR":
        fk("Lid" + side)
        out["Lid" + side]["scale"] = (1.0, lid_scale(p["lid" + side]), 1.0)

    stretch = {}
    for leg, (upper, lower, foot, contact, _) in LEGS.items():
        shift = world[PARENT[upper]].inverted() @ p[leg + "_shift"]
        place(upper, shift)
        joint = pos[upper]
        a0 = HEAD[lower] - HEAD[upper]
        b0 = HEAD[foot] - HEAD[lower]
        la, lb = a0.length, b0.length
        w_foot = C.euler_quat(p[leg + "_foot"])
        ankle = p[leg] - w_foot @ contact
        to = ankle - joint
        stretch[leg] = max(to.length - (la + lb), 0.0)
        d = max(min(to.length, (la + lb) * 0.999), abs(la - lb) * 1.02 + 1e-4)
        direction = to.normalized()
        ankle = joint + direction * d
        pole = p[leg + "_pole"]
        perp = (pole - direction * pole.dot(direction)).normalized()
        along = (la * la - lb * lb + d * d) / (2 * d)
        height = math.sqrt(max(la * la - along * along, 1e-10))
        knee = joint + direction * along + perp * height
        n0 = a0.cross(b0)
        n1 = (knee - joint).cross(ankle - knee)
        w_upper = (frame_of(knee - joint, n1) @ frame_of(a0, n0).transposed()).to_quaternion()
        w_lower = (frame_of(ankle - knee, n1) @ frame_of(b0, n0).transposed()).to_quaternion()
        parent_w = world[PARENT[upper]]
        world[upper], world[lower], world[foot] = w_upper, w_lower, w_foot
        pos[lower], pos[foot] = knee, ankle
        out[upper] = {"rot": parent_w.inverted() @ w_upper, "loc": shift}
        out[lower] = {"rot": w_upper.inverted() @ w_lower}
        out[foot] = {"rot": w_lower.inverted() @ w_foot}
    out["_pos"] = pos
    out["_stretch"] = stretch
    return out


def lowest_point(mesh_obj):
    """현재 자세에서 메시의 가장 낮은 높이와 그 꼭짓점의 본 이름(바닥 뚫림 점검용)."""
    evaluated = mesh_obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    vert = min((v for v in evaluated.data.vertices if v.index not in WHISKER_VERTS),
               key=lambda v: (evaluated.matrix_world @ v.co).z)
    group = max(vert.groups, key=lambda g: g.weight).group
    return (evaluated.matrix_world @ vert.co).z, mesh_obj.vertex_groups[group].name


def apply_pose(arm, p):
    """렌더 점검용: 자세를 키 없이 바로 적용한다."""
    if arm.animation_data:
        arm.animation_data.action = None
    solved = solve(p)
    for bone, value in solved.items():
        if bone.startswith("_"):
            continue
        pb = arm.pose.bones[bone]
        rest = arm.data.bones[bone].matrix_local.to_quaternion()
        pb.rotation_quaternion = rest.inverted() @ value["rot"] @ rest
        pb.location = rest.inverted() @ value.get("loc", V((0, 0, 0)))
        pb.scale = value.get("scale", (1, 1, 1))
    bpy.context.view_layer.update()
    return solved


# ---------- 기본 자세들 ----------

def tail_curl(p, angles, yaw=0.0):
    """꼬리 마디마다 위로 말리는 각(도)과 옆으로 감기는 각을 넣는다."""
    yaws = yaw if isinstance(yaw, (tuple, list)) else [yaw] * TAIL_N
    for i, a in enumerate(angles):
        p[f"tail{i + 1}"] = V((a, 0, yaws[i]))
    return p


def tail_along(p, directions):
    """꼬리 마디가 차례로 directions(아마추어 좌표 방향)를 향하게 한다. p["hips"]를 정한 뒤에 부른다."""
    world = C.euler_quat(p["hips"])
    for i, target in enumerate(directions):
        turn = (world @ TAIL_DIR).rotation_difference(V(target).normalized())
        new_world = turn @ world
        local = (world.inverted() @ new_world).to_euler("XYZ")
        p[f"tail{i + 1}"] = V([math.degrees(a) for a in local])
        world = new_world
    return p


# 엎드린 자세의 꼬리: 엉덩이에서 바닥으로 내려와 왼쪽 옆구리를 따라 앞으로 감긴다
TAIL_WRAP = [(0.20, 0.35, -0.92), (0.75, 0.10, -0.65), (0.78, -0.56, -0.28), (0.20, -0.98, 0.0),
             (-0.10, -0.99, 0.0)]
# 앉은 자세의 꼬리: 바닥에 붙어 오른쪽 엉덩이를 돌아 앞으로 감긴다
TAIL_SIT = [(-0.30, 0.85, -0.45), (-0.75, 0.60, -0.25), (-0.98, 0.10, -0.10), (-0.85, -0.50, 0.0),
            (-0.50, -0.87, 0.0)]


def tail_flick(p, directions, amount):
    """바닥에 누운 꼬리의 끝 두 마디만 amount만큼 들어 올린다(꼬리 끝 까딱임)."""
    lifted = [V(d) for d in directions]
    lifted[-2].z += amount * 0.5
    lifted[-1].z += amount
    return tail_along(p, lifted)


def pose_stand():
    p = rest_pose()
    tail_curl(p, (-38, 14, 16, 18, 20))
    return p


def pose_sit():
    p = rest_pose()
    # 등을 둥글게 말아 가슴이 앞다리 위로 내려오게 한다(앞다리가 가슴에 묻혀 짧아 보인다)
    p["hips_pos"] = V((0, -0.08, -0.240))
    p["hips"] = V((-46, 0, 0))
    p["spine"] = V((2, 0, 0))
    p["chest"] = V((12, 0, 0))
    p["neck"] = V((6, 0, 0))
    p["head"] = V((26, 0, 0))
    for leg, x in (("FL", 0.042), ("FR", -0.042)):
        p[leg] = V((x, -0.200, 0.0))
        p[leg + "_shift"] = V((-0.026 if x > 0 else 0.026, 0.0, -0.030))
    # 뒷발은 앞발 바로 뒤 바깥에 두고 무릎을 옆으로 벌려 하체가 서양배처럼 퍼지게 한다
    for leg, x in (("HL", 0.132), ("HR", -0.132)):
        p[leg] = V((x, -0.115, 0.046))
        p[leg + "_foot"] = V((-66, 0, 0))
        p[leg + "_pole"] = V((0.25 if x > 0 else -0.25, -1, 0.9))
    tail_along(p, TAIL_SIT)
    return p


def pose_photo():
    """사진 비교용: 앉아서 고개를 살짝 숙이고 카메라 쪽을 본다."""
    p = pose_sit()
    p["neck"] = p["neck"] + V((4, 0, -10))
    p["head"] = p["head"] + V((8, 0, -14))
    return p


def pose_loaf():
    """식빵 굽기: 배를 바닥에 붙이고 네 발을 몸 밑에 접어 넣는다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.02, -0.214))
    p["hips"] = V((3, 0, 0))
    p["spine"] = V((-2, 0, 0))
    p["chest"] = V((-4, 0, 0))
    p["neck"] = V((-30, 0, 0))
    p["head"] = V((27, 0, 0))
    for leg, x in (("FL", 0.056), ("FR", -0.056)):
        p[leg] = V((x, -0.130, 0.0))
        p[leg + "_pole"] = V((0, 1, -0.25))
    for leg, x in (("HL", 0.118), ("HR", -0.118)):
        p[leg] = V((x, 0.085, 0.046))
        p[leg + "_foot"] = V((-66, 0, 0))
        p[leg + "_pole"] = V((0.1 if x > 0 else -0.1, -1, 0.7))
    tail_along(p, TAIL_WRAP)
    p["lidL"] = p["lidR"] = 0.35
    return p


def pose_nap():
    """낮잠: 식빵 자세에서 턱을 바닥까지 내리고 눈을 감는다."""
    p = pose_loaf()
    p["hips_pos"] = V((0, -0.02, -0.202))
    p["hips"] = V((2, 6, 0))
    p["chest"] = V((0, 0, 0))
    p["neck"] = V((24, 0, 10))
    p["head"] = V((-16, 10, 12))
    p["lidL"] = p["lidR"] = 1.0
    p["earL"] = V((0, 12, 0))
    p["earR"] = V((0, 12, 0))
    tail_along(p, TAIL_WRAP)
    return p


def pose_lap():
    """무릎에 앉기: 앞발을 가슴 앞으로 내밀고 팔꿈치를 바닥에 댄 자세."""
    p = pose_loaf()
    p["neck"] = V((-22, 0, 0))
    p["head"] = V((20, 0, 0))
    for leg, x in (("FL", 0.070), ("FR", -0.070)):
        p[leg] = V((x, -0.255, 0.012))
        p[leg + "_pole"] = V((0, 1, 0.6))
    tail_along(p, TAIL_WRAP)
    p["lidL"] = p["lidR"] = 0.2
    return p


def pose_hide():
    """숨기: 납작 엎드려 귀를 눕히고 눈만 크게 뜬다."""
    p = pose_loaf()
    p["hips_pos"] = V((0, -0.02, -0.206))
    p["chest"] = V((0, 0, 0))
    p["neck"] = V((36, 0, 0))
    p["head"] = V((-28, 0, 0))
    p["earL"] = V((-18, 34, 0))
    p["earR"] = V((-18, 34, 0))
    p["lidL"] = p["lidR"] = -0.8
    tail_along(p, TAIL_WRAP)
    return p


def pose_eat():
    """먹기: 앞을 낮추고 고개를 바닥 가까이 숙인다."""
    p = pose_stand()
    p["hips_pos"] = V((0, -0.01, -0.03))
    p["hips"] = V((12, 0, 0))
    p["spine"] = V((5, 0, 0))
    p["chest"] = V((6, 0, 0))
    p["neck"] = V((26, 0, 0))
    p["head"] = V((6, 0, 0))
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.5))
    tail_curl(p, (-48, 10, 12, 12, 12))
    return p


def pose_held():
    """안겨 있기: 몸을 세워 살짝 뒤로 기대고 앞발은 팔 위에, 뒷다리와 꼬리는 아래로 늘어뜨린다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.14, -0.215))
    p["hips"] = V((-62, 0, 0))
    p["spine"] = V((-8, 0, 0))
    p["chest"] = V((-4, 0, 0))
    p["neck"] = V((30, 0, 0))
    p["head"] = V((44, 0, 0))
    for leg, x in (("FL", 0.062), ("FR", -0.062)):
        p[leg] = V((x, -0.330, 0.360))
        p[leg + "_foot"] = V((38, 0, 0))
        p[leg + "_pole"] = V((0, 0.4, -1))
    for leg, x in (("HL", 0.090), ("HR", -0.090)):
        p[leg] = V((x, -0.070, 0.020))
        p[leg + "_foot"] = V((52, 0, 0))
        p[leg + "_pole"] = V((0, -1, 0.2))
    tail_curl(p, (-48, -6, 24, 34, 30))
    return p


def pose_pat():
    """궁디팡팡 반응: 엉덩이를 들고 꼬리를 바짝 세운다."""
    p = pose_stand()
    p["hips_pos"] = V((0, 0.0, 0.035))
    p["hips"] = V((17, 0, 0))
    p["spine"] = V((-6, 0, 0))
    p["chest"] = V((-4, 0, 0))
    p["neck"] = V((-12, 0, 0))
    p["head"] = V((-6, 0, 0))
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.6))
    tail_curl(p, (50, 6, 2, -4, -10))
    p["lidL"] = p["lidR"] = 0.9
    p["earL"] = V((0, 14, 0))
    p["earR"] = V((0, 14, 0))
    return p


def pose_hiss():
    """하악질: 등을 아치로 세우고 귀를 뒤로 눕히고 꼬리를 부풀려 아래로 휜다."""
    p = pose_stand()
    p["hips_pos"] = V((0, 0.030, -0.018))
    p["hips"] = V((-24, 0, 0))
    p["spine"] = V((22, 0, 0))
    p["chest"] = V((20, 0, 0))
    p["neck"] = V((-6, 0, 0))
    p["head"] = V((-20, 0, 0))
    p["jaw"] = 42.0
    p["earL"] = V((-62, 40, 0))
    p["earR"] = V((-62, 40, 0))
    p["lidL"] = p["lidR"] = -0.9
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.4))
    tail_curl(p, (30, -16, -24, -28, -26))
    p["tail_puff"] = 0.9
    return p


# ---------- 클립 ----------

def ease(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def wave(t, cycles=1.0, phase=0.0):
    return math.sin(2 * math.pi * (cycles * t + phase))


def seq(t, keys):
    """[(시각 0~1, 자세), ...] 사이를 부드럽게 이은 자세."""
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if t <= t1:
            return blend(a, b, ease((t - t0) / (t1 - t0)))
    return blend(keys[-1][1], keys[-1][1], 0.0)


def pulse(t, start, peak, end):
    """start에서 0, peak에서 1, end에서 다시 0인 부드러운 봉우리."""
    if t <= start or t >= end:
        return 0.0
    return ease((t - start) / (peak - start)) if t < peak else ease((end - t) / (end - peak))


def breathe(p, t, cycles=1.0, amp=1.0):
    w = wave(t, cycles)
    p["chest"].x -= 0.9 * amp * w
    p["neck"].x += 0.7 * amp * w
    p["hips_pos"].z += 0.0022 * amp * w


def sway_tail(p, t, cycles=1.0, amp=6.0, phase=0.0, lift=0.0):
    for i in range(TAIL_N):
        p[f"tail{i + 1}"].z += amp * (0.5 + 0.3 * i) * wave(t, cycles, phase - 0.07 * i)
        p[f"tail{i + 1}"].x += lift * (0.3 + 0.2 * i) * wave(t, cycles * 2, phase - 0.07 * i)


def blink(p, t, at, width=0.04):
    amount = pulse(t, at - width, at, at + width)
    for side in ("lidL", "lidR"):
        p[side] += (1.0 - p[side]) * amount


def twitch_ear(p, t, at, side="earL", width=0.05):
    amount = pulse(t, at - width, at, at + width)
    p[side].x -= 16 * amount
    p[side].y += 8 * amount


def gait(p, t, phases, duty, stride, lift, toe=30.0, reach=0.25):
    """제자리 걸음: 디딜 때는 발이 뒤로 밀리고, 뗄 때는 들려서 앞으로 돌아온다.

    reach: 앞다리 뿌리(어깨)가 발을 따라 앞뒤로 미끄러지는 비율. 다리가 막대처럼 펴지는 것을 막는다.
    """
    for leg, phase in phases.items():
        u = (t - phase) % 1.0
        s = stride[leg[0]]
        if u < duty:
            dy, dz, pitch = -s / 2 + s * (u / duty), 0.0, 0.0
        else:
            k = (u - duty) / (1 - duty)
            dy = s / 2 - s * ease(k)
            dz = lift[leg[0]] * math.sin(math.pi * k)
            pitch = toe * math.sin(math.pi * k) * (1 - 0.7 * k)
        p[leg] = p[leg] + V((0, dy, dz))
        p[leg + "_foot"] = p[leg + "_foot"] + V((pitch, 0, 0))
        if leg[0] == "F":
            p[leg + "_shift"] = p[leg + "_shift"] + V((0, dy * reach, 0))


WALK_PHASES = {"HL": 0.0, "FL": 0.22, "HR": 0.5, "FR": 0.72}
RUN_PHASES = {"HL": 0.0, "HR": 0.07, "FL": 0.46, "FR": 0.55}


def walk_pose(t, stride=0.26, tail=(-30, 12, 14, 16, 18)):
    p = pose_stand()
    tail_curl(p, tail)
    gait(p, t, WALK_PHASES, 0.62, {"F": stride, "H": stride}, {"F": 0.055, "H": 0.045})
    hips_yaw = -4.0 * math.cos(2 * math.pi * t)
    chest_yaw = -4.0 * math.cos(2 * math.pi * (t - 0.22))
    p["hips"].z += hips_yaw
    p["spine"].z += (chest_yaw - hips_yaw) * 0.5
    p["chest"].z += (chest_yaw - hips_yaw) * 0.5
    p["neck"].z -= chest_yaw * 0.6
    p["head"].z -= chest_yaw * 0.4
    p["hips"].y += 2.0 * math.sin(2 * math.pi * t)
    p["hips_pos"].z += -0.024 + 0.005 * math.cos(4 * math.pi * t)
    p["hips_pos"].x += 0.005 * math.sin(2 * math.pi * (t - 0.1))
    p["neck"].x += 2.0 * math.cos(4 * math.pi * (t - 0.05))
    sway_tail(p, t, 1.0, 5.0, 0.1)
    return p


def clip_idle(t):
    p = pose_stand()
    breathe(p, t)
    sway_tail(p, t, 1.0, 7.0)
    p["head"].z += 5.0 * wave(t, 1.0) * pulse(t, 0.0, 0.5, 1.0)
    blink(p, t, 0.58)
    twitch_ear(p, t, 0.3, "earL")
    twitch_ear(p, t, 0.82, "earR")
    return p


def clip_walk(t):
    return walk_pose(t)


def clip_follow_walk(t):
    p = walk_pose(t, tail=(46, 4, 2, -6, -22))
    p["neck"].x -= 8
    p["head"].x -= 4
    p["head"].z += 6
    return p


def clip_wail_follow(t):
    """걸으면서 한 바퀴에 두 번 고개를 쳐들고 크게 운다("웨엑", "애앵")."""
    p = walk_pose(t, tail=(40, 4, 2, -4, -10))
    cry = max(pulse(t, 0.02, 0.16, 0.42), pulse(t, 0.52, 0.70, 0.98))
    p["neck"].x -= 16 + 10 * cry
    p["head"].x -= 10 + 16 * cry
    p["jaw"] = 8 + 40 * cry
    p["lidL"] = p["lidR"] = -0.2 + 0.5 * cry
    p["earL"] = V((-18 * cry, 12 * cry, 0))
    p["earR"] = V((-18 * cry, 12 * cry, 0))
    return p


def clip_run(t):
    """우다다: 뒷발로 차고 앞발로 받는 질주. 몸이 길게 펴졌다가 모인다."""
    p = pose_stand()
    gait(p, t, RUN_PHASES, 0.34, {"F": 0.40, "H": 0.42}, {"F": 0.11, "H": 0.12}, toe=40.0, reach=0.3)
    stretch = math.sin(2 * math.pi * (t - 0.12))
    p["hips_pos"].z += -0.062 + 0.022 * math.sin(2 * math.pi * (t - 0.30))
    p["hips"].x += 6.0 * math.sin(2 * math.pi * (t - 0.02))
    p["spine"].x += -10.0 * stretch
    p["chest"].x += -7.0 * stretch
    p["neck"].x += 20 + 8.0 * stretch
    p["head"].x += -12 + 3.0 * stretch
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.3))
    p["earL"] = V((-30, 10, 0))
    p["earR"] = V((-30, 10, 0))
    p["lidL"] = p["lidR"] = -0.5
    tail_curl(p, (-26 + 9 * wave(t, 1, 0.2), 4, 4, 6 * wave(t, 1, 0.1), 8 * wave(t, 1, 0.0)))
    return p


def clip_sit(t):
    p = pose_sit()
    breathe(p, t, 1.0, 0.8)
    tail_flick(p, TAIL_SIT, 0.45 * max(wave(t, 2.0), 0.0))
    blink(p, t, 0.45)
    twitch_ear(p, t, 0.75, "earR")
    return p


def clip_loaf(t):
    p = pose_loaf()
    breathe(p, t, 1.0, 1.2)
    blink(p, t, 0.5, 0.07)
    twitch_ear(p, t, 0.2, "earL")
    return p


def clip_nap(t):
    p = pose_nap()
    breathe(p, t, 1.0, 2.0)
    p["spine"].x -= 1.2 * wave(t)
    twitch_ear(p, t, 0.62, "earR", 0.03)
    return p


def clip_lap_sit(t):
    p = pose_lap()
    breathe(p, t, 1.0, 1.0)
    slow = pulse(t, 0.25, 0.5, 0.75)
    p["lidL"] += 0.8 * slow
    p["lidR"] += 0.8 * slow
    p["head"].z += 6 * wave(t)
    tail_flick(p, TAIL_WRAP, 0.35 * max(wave(t, 2.0), 0.0))
    return p


def clip_hide(t):
    p = pose_hide()
    breathe(p, t, 2.0, 0.6)
    peek = pulse(t, 0.30, 0.45, 0.70)
    p["neck"].x -= 10 * peek
    p["head"].z += 10 * wave(t, 1.0) * peek
    tail_flick(p, TAIL_WRAP, 0.30 * max(wave(t, 3.0), 0.0))
    twitch_ear(p, t, 0.85, "earL", 0.04)
    return p


def clip_groom(t):
    """앉아서 왼쪽 앞발을 들어 두 번 핥는다."""
    p = pose_sit()
    lick = 0.5 - 0.5 * math.cos(4 * math.pi * t)
    p["FL"] = V((0.030, -0.285 + 0.012 * lick, 0.300 + 0.030 * lick))
    p["FL_foot"] = V((62, 0, -20))
    p["FL_pole"] = V((0.9, 0.6, -0.4))
    p["FL_shift"] = V((-0.014, 0.0, -0.03))
    p["hips"].y += -3
    p["chest"].z += -4
    p["neck"].x += 10 + 4 * lick
    p["neck"].z += 6
    p["head"].x += 12 + 6 * lick
    p["head"].y += 8
    p["jaw"] = 5 + 9 * lick
    p["lidL"] = p["lidR"] = 0.75
    breathe(p, t, 1.0, 0.5)
    return p


def clip_eat(t):
    p = pose_eat()
    chew = 0.5 - 0.5 * math.cos(6 * math.pi * t)
    p["jaw"] = 3 + 15 * chew
    p["head"].x += 3 * chew
    p["neck"].x += 2 * wave(t, 1.0)
    p["lidL"] = p["lidR"] = 0.4
    sway_tail(p, t, 1.0, 3.0)
    return p


def clip_purr(t):
    """골골송: 눈을 감고 몸을 잘게 떨며 앞발로 꾹꾹이를 한다."""
    p = pose_stand()
    tail_curl(p, (44, 6, 2, -6, -18))
    buzz = wave(t, 12.0)
    p["hips_pos"].z += -0.010 + 0.0012 * buzz
    p["chest"].x += 0.5 * buzz
    p["neck"].x -= 6
    p["head"].x -= 4
    p["head"].y += 3 * wave(t)
    p["lidL"] = p["lidR"] = 0.9
    p["earL"] = V((0, 10, 0))
    p["earR"] = V((0, 10, 0))
    knead = wave(t, 2.0)
    p["FL"].z += 0.030 * max(knead, 0.0)
    p["FR"].z += 0.030 * max(-knead, 0.0)
    p["FL_foot"].x += 18 * max(knead, 0.0)
    p["FR_foot"].x += 18 * max(-knead, 0.0)
    sway_tail(p, t, 1.0, 5.0)
    return p


def clip_held(t):
    p = pose_held()
    breathe(p, t, 1.0, 0.8)
    for leg in ("HL", "HR"):
        p[leg].y += 0.012 * wave(t, 1.0, 0.1 if leg == "HL" else 0.35)
    sway_tail(p, t, 1.0, 8.0)
    p["head"].z += 8 * wave(t)
    blink(p, t, 0.4)
    twitch_ear(p, t, 0.7, "earL")
    return p


def one_shot(t, target, rise=0.25, hold=0.7):
    """대기 자세 → target → 대기 자세."""
    stand = clip_idle(0.0)
    return seq(t, [(0.0, stand), (rise, target), (hold, target), (1.0, stand)])


def clip_meow(t):
    target = pose_stand()
    target["neck"] = V((-12, 0, 0))
    target["head"] = V((-14, 0, 0))
    target["earL"] = V((-10, 6, 0))
    target["earR"] = V((-10, 6, 0))
    target["lidL"] = target["lidR"] = 0.25
    p = one_shot(t, target, 0.2, 0.72)
    p["jaw"] = 34 * pulse(t, 0.12, 0.38, 0.82)
    return p


def clip_pat_react(t):
    p = one_shot(t, pose_pat(), 0.22, 0.74)
    wiggle = pulse(t, 0.2, 0.45, 0.8)
    p["hips"].z += 5 * wave(t, 4.0) * wiggle
    p["tail1"].z += 6 * wave(t, 4.0, 0.1) * wiggle
    p["hips_pos"].z += 0.006 * wave(t, 4.0, 0.25) * wiggle
    return p


def clip_pet_react(t):
    target = pose_stand()
    target["hips_pos"] = V((0, 0, -0.012))
    target["neck"] = V((-14, 0, 0))
    target["head"] = V((-12, 8, 0))
    target["earL"] = V((0, 26, 0))
    target["earR"] = V((0, 26, 0))
    target["lidL"] = target["lidR"] = 1.0
    tail_curl(target, (40, 6, 2, -6, -14))
    p = one_shot(t, target, 0.22, 0.74)
    press = pulse(t, 0.2, 0.48, 0.8)
    p["head"].y += 6 * wave(t, 2.0) * press
    p["neck"].x -= 3 * wave(t, 2.0) * press
    return p


def clip_rub(t):
    """몸을 한쪽으로 기대며 머리부터 비빈다(왼쪽 → 오른쪽)."""
    def lean(sign):
        q = pose_stand()
        q["hips_pos"] = V((0.035 * sign, -0.02, -0.008))
        q["hips"] = V((0, 5 * sign, 6 * sign))
        q["chest"] = V((0, 6 * sign, -8 * sign))
        q["neck"] = V((6, 10 * sign, -12 * sign))
        q["head"] = V((-6, 22 * sign, -10 * sign))
        q["lidL"] = q["lidR"] = 0.9
        q["earL"] = V((0, 12, 0))
        q["earR"] = V((0, 12, 0))
        tail_curl(q, (52, 4, 0, -10, -30), -10 * sign)
        return q

    stand = clip_idle(0.0)
    return seq(t, [(0.0, stand), (0.2, lean(1)), (0.42, lean(1)), (0.62, lean(-1)), (0.82, lean(-1)),
                   (1.0, stand)])


def clip_hiss(t):
    p = one_shot(t, pose_hiss(), 0.16, 0.72)
    shake = pulse(t, 0.14, 0.4, 0.75)
    p["head"].z += 3 * wave(t, 9.0) * shake
    p["jaw"] += 4 * wave(t, 9.0) * shake
    return p


def clip_bite(t):
    """몸을 살짝 뺐다가 앞으로 덥석 물고 돌아온다."""
    stand = clip_idle(0.0)
    wind = pose_stand()
    wind["hips_pos"] = V((0, 0.03, -0.012))
    wind["neck"] = V((-10, 0, 0))
    wind["head"] = V((-4, 0, 0))
    wind["jaw"] = 38.0
    wind["earL"] = V((-28, 16, 0))
    wind["earR"] = V((-28, 16, 0))
    wind["lidL"] = wind["lidR"] = -0.6
    snap = pose_stand()
    snap["hips_pos"] = V((0, -0.055, -0.018))
    snap["chest"] = V((6, 0, 0))
    snap["neck"] = V((16, 0, 0))
    snap["head"] = V((-12, 0, 8))
    snap["jaw"] = 4.0
    snap["earL"] = V((-28, 16, 0))
    snap["earR"] = V((-28, 16, 0))
    snap["lidL"] = snap["lidR"] = 0.3
    for leg in ("FL", "FR"):
        snap[leg + "_pole"] = V((0, 1, 0.4))
    return seq(t, [(0.0, stand), (0.28, wind), (0.42, snap), (0.62, snap), (1.0, stand)])


# 이름: (함수, 길이 초, 반복 여부). 반복 클립은 처음과 끝이 같고, 한 번 재생 클립은 idle 첫 자세로 시작해 끝난다
CLIPS = {
    "idle": (clip_idle, 3.0, True),
    "walk": (clip_walk, 0.8, True),
    "run": (clip_run, 0.4, True),
    "sit": (clip_sit, 3.0, True),
    "loaf": (clip_loaf, 3.2, True),
    "groom": (clip_groom, 1.6, True),
    "nap": (clip_nap, 4.0, True),
    "meow": (clip_meow, 1.2, False),
    "eat": (clip_eat, 1.2, True),
    "patReact": (clip_pat_react, 1.6, False),
    "petReact": (clip_pet_react, 1.6, False),
    "purr": (clip_purr, 2.0, True),
    "rub": (clip_rub, 2.2, False),
    "followWalk": (clip_follow_walk, 0.8, True),
    "held": (clip_held, 3.0, True),
    "lapSit": (clip_lap_sit, 3.2, True),
    "hiss": (clip_hiss, 1.2, False),
    "bite": (clip_bite, 0.8, False),
    "wailFollow": (clip_wail_follow, 0.8, True),
    "hide": (clip_hide, 3.0, True),
}
CLIP_STEP = 2  # 2프레임(1/15초)마다 키를 찍는다


def pose_gap(a, b):
    """두 자세의 본별 차이 중 가장 큰 값(회전은 도, 이동·배율은 0.01 단위를 1도로 친다)."""
    worst = 0.0
    for bone, value in a.items():
        if bone.startswith("_"):
            continue
        other = b[bone]
        dot = min(abs(value["rot"].dot(other["rot"])), 1.0)
        worst = max(worst, math.degrees(2 * math.acos(dot)))
        if "loc" in value:
            worst = max(worst, (value["loc"] - other["loc"]).length * 100)
        if "scale" in value:
            worst = max(worst, max(abs(a - c) for a, c in zip(value["scale"], other["scale"])) * 100)
    return worst


def make_clips(arm, mesh):
    idle_start = solve(clip_idle(0.0))
    for name, (fn, seconds, loop) in CLIPS.items():
        first, last = solve(fn(0.0)), solve(fn(1.0))
        gap = pose_gap(first, last) if loop else max(pose_gap(first, idle_start), pose_gap(last, idle_start))
        if gap > 0.5:
            raise RuntimeError(f"{name}: 처음·끝 자세가 이어지지 않는다({gap:.2f})")
        clip = C.Clip(arm, name)
        frames = round(seconds * C.FPS / CLIP_STEP) * CLIP_STEP
        worst_stretch, low = 0.0, (1.0, "")
        for frame in range(0, frames + 1, CLIP_STEP):
            solved = solve(fn(frame / frames))
            worst_stretch = max(worst_stretch, *solved["_stretch"].values())
            for bone, value in solved.items():
                if not bone.startswith("_"):
                    clip.key(frame, bone, **value)
            if frame % (CLIP_STEP * 4) == 0:
                bpy.context.scene.frame_set(frame)
                low = min(low, lowest_point(mesh))
        clip.finish()
        print(f"CLIP {name:11s} {clip.seconds:4.2f}s {'loop' if loop else 'once'} "
              f"stretch {worst_stretch:.3f} low {low[0]:+.3f} {low[1]}")


# ---------- 렌더 ----------

POSE_SHOTS = {
    # 이름: (클립, 시각 0~1, 바라볼 점, 담을 높이, 방위각, 고도)
    "sit": ("sit", 0.0, (0, -0.03, 0.36), 0.95, 35, 10),
    "loaf": ("loaf", 0.0, (0, 0.0, 0.22), 0.80, 35, 14),
    "meow": ("meow", 0.4, (0, 0.05, 0.36), 1.05, 40, 8),
    "wailFollow": ("wailFollow", 0.16, (0, 0.05, 0.36), 1.05, 40, 8),
    "held": ("held", 0.0, (0, -0.10, 0.40), 1.00, 50, 6),
    "hide": ("hide", 0.0, (0, 0.0, 0.20), 0.80, 30, 12),
    "run": ("run", 0.38, (0, 0.10, 0.36), 1.40, 90, 4),
    "patReact": ("patReact", 0.45, (0, 0.05, 0.40), 1.15, 70, 6),
    "hiss": ("hiss", 0.4, (0, 0.05, 0.38), 1.10, 40, 8),
}


def clip_frame(name, t):
    frames = bpy.data.actions[name].frame_range[1]
    return round(t * frames / CLIP_STEP) * CLIP_STEP


def render_all(arm, out_dir, sheet_dir=None):
    os.makedirs(out_dir, exist_ok=True)
    C.setup_render()
    apply_pose(arm, pose_stand())
    C.render_views(out_dir, "seungjil", (0, 0.13, 0.40), 1.28, resolution=(800, 800))
    C.render_view(os.path.join(out_dir, "seungjil-face.png"), tuple(HEAD_C + V((0, 0, 0.03))), 0.40, 0, 6)
    apply_pose(arm, pose_photo())
    C.render_view(os.path.join(out_dir, "seungjil-pose-photo.png"), (0, -0.07, 0.40), 0.98, -24, 12,
                  resolution=(720, 1100))
    for shot, (clip, t, target, size, az, el) in POSE_SHOTS.items():
        C.show_clip(arm, clip, clip_frame(clip, t))
        C.render_view(os.path.join(out_dir, f"seungjil-pose-{shot}.png"), target, size, az, el,
                      resolution=(512, 512))
    if sheet_dir:
        # 점검용: 모든 클립을 세 시점씩 작게 찍는다(저장소에는 남기지 않는다)
        os.makedirs(sheet_dir, exist_ok=True)
        for name in CLIPS:
            for i, t in enumerate((0.0, 0.33, 0.66)):
                C.show_clip(arm, name, clip_frame(name, t))
                C.render_view(os.path.join(sheet_dir, f"{name}-{i}.png"), (0, 0.02, 0.36), 1.25, 55, 10,
                              resolution=(360, 360))
    C.show_clip(arm, None, 0)
    compose_vs_photo(out_dir)


def compose_vs_photo(out_dir):
    """원본 사진 | 같은 자세 렌더 | 얼굴 확대(사진 위, 렌더 아래)를 한 장으로 붙인다."""
    repo = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    photo = os.path.join(repo, "assets", "images", "seungjil-original.png")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg or not os.path.exists(photo):
        print("SKIP seungjil-vs-photo.png (원본 사진이나 ffmpeg 없음)")
        return
    graph = ("[0]crop=1160:1640:40:380,scale=-2:700[a];[1]scale=-2:700[b];"
             "[0]crop=760:760:390:420,scale=350:350[c];[2]scale=350:350[d];"
             "[c][d]vstack[e];[a][b][e]hstack=inputs=3,format=rgb24[o]")
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", photo,
                    "-i", os.path.join(out_dir, "seungjil-pose-photo.png"),
                    "-i", os.path.join(out_dir, "seungjil-face.png"),
                    "-filter_complex", graph, "-map", "[o]", "-frames:v", "1",
                    os.path.join(out_dir, "seungjil-vs-photo.png")], check=True)


def main():
    args = C.parse_args({"--sheets": {"default": None}})
    C.reset_scene()
    arm, mesh = build_model()
    print("TRIS", C.tri_count([mesh]))
    make_clips(arm, mesh)
    if args.renders:
        render_all(arm, args.renders, args.sheets)
    C.export_glb(args.out, [arm], frame_step=CLIP_STEP)


main()
