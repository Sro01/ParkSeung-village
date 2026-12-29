"""씅질이(박씅질 이장) 모델·리그·클립·렌더를 처음부터 만든다(v2: 둥글고 통통한 몸 + r3 얼굴).

    blender -b -P assets/blender/seungjil.py -- \
        --out apps/client/public/models/seungjil.glb --renders assets/blender/renders

몸의 비율은 `seungjil-proportions.md`(머리 폭 = 1)를 따르고, 머리·얼굴은 r3의 쐐기꼴을 줄여 얹었다. 사진과 맞는지는 `--silhouettes <폴더>`로
사진 세 장과 같은 자세·카메라의 실루엣을 뽑아 `silhouette_iou.py`로 겹침 비율을 잰다.
"""

import math
import os
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__를 남기지 않는다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import common as C  # noqa: E402

V = Vector
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))

# ---------- 색 (선형 RGB) ----------

FUR_BASE = C.srgb((13, 13, 16))
FUR_SHEEN = C.srgb((50, 58, 82))
FUR_WARM = C.srgb((30, 22, 19))
SOCKET = C.srgb((4, 4, 5))
PUPIL = C.srgb((3, 3, 3))
IRIS_RIM = C.srgb((104, 114, 80))
IRIS_MID = C.srgb((156, 166, 120))
IRIS_GLOW = C.srgb((84, 96, 58))
EAR_INNER = C.srgb((56, 48, 54))
EAR_DEEP = C.srgb((22, 19, 22))
EAR_TUFT = C.srgb((196, 194, 198))
PAD = C.srgb((178, 152, 152))
WHITE = C.srgb((238, 238, 232))
WHISKER = C.srgb((230, 230, 234))
NOSE = C.srgb((38, 36, 42))
MOUTH = C.srgb((112, 34, 44))
TONGUE = C.srgb((228, 130, 148))
TONGUE_EDGE = C.srgb((196, 96, 116))

SHEEN_DIR = V((0.25, -0.35, 0.90)).normalized()


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


class Fur:
    """꼭짓점 법선에 따라 윗면에는 푸른 윤기, 아랫면에는 갈색 기를 섞는 털 색."""

    def __init__(self, sheen=1.0, warm=1.0, dark=0.0):
        self.sheen = sheen
        self.warm = warm
        self.dark = dark

    def __call__(self, normal):
        up = max(normal.dot(SHEEN_DIR), 0.0)
        gloss = min((0.05 + 0.62 * up ** 2.2) * self.sheen, 1.0)
        under = min(max(0.35 - normal.z, 0.0), 1.0) * 0.75 * self.warm
        rgb = mix(mix(FUR_BASE, FUR_WARM, under), FUR_SHEEN, gloss)
        return tuple(c * (1.0 - self.dark) for c in rgb)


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
        first = len(self.verts)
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
        return range(first, len(self.verts))

    def _add(self, verts, faces, colors, wlist, mat, orient, smooth):
        if orient == "auto":
            # 뚫린 덩어리도 방향이 맞게 파츠 중심 기준으로 부피 부호를 잰다
            mid = sum(verts, V()) / len(verts)
            volume = 0.0
            for f in faces:
                for i in range(1, len(f) - 1):
                    volume += (verts[f[0]] - mid).dot((verts[f[i]] - mid).cross(verts[f[i + 1]] - mid))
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
            key = (round(v.x, 5), round(v.y, 5), round(v.z, 5), tuple(sorted(w.items()))) if smooth else None
            if key is None or key not in self._welded:
                if key is not None:
                    self._welded[key] = len(self.verts)
                index.append(len(self.verts))
                self.verts.append(v)
                self.weights.append(w)
            else:
                index.append(self._welded[key])
        for f, c in zip(faces, colors):
            f = tuple(index[i] for i in f)
            if len(set(f)) < 3:
                continue
            self.faces.append(f)
            self.colors.append(c)
            self.mats.append(mat)
            self.smooth.append(smooth)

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
                if isinstance(spec, Fur):
                    rgb = spec(mesh.vertices[poly.vertices[k]].normal if poly.use_smooth else poly.normal)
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


# ---------- 머리 ----------
# 머리와 얼굴은 r3의 각진 쐐기꼴을 그대로 쓴다(사용자가 이 얼굴이 더 닮았다고 골랐다). 통통한 몸에 맞게 크기만 줄인다.

HEAD_C = V((0.0, -0.372, 0.478))
HEAD_K = 0.88    # r3 머리 치수에 곱하는 배율
HEAD_SX = 1.08   # 사진처럼 넓적한 얼굴이 되게 머리 좌표의 가로를 늘린다


def hl(x, y, z):
    """머리 기준 좌표(머리 중심 원점, r3 치수) → 아마추어 좌표."""
    return HEAD_C + V((x * HEAD_SX, y, z)) * HEAD_K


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
HEAD_CHIN = -0.109   # 아래턱 밑(r3 치수)

EYE_HALF_W = 0.024 * HEAD_K
EYE_H = 0.032 * HEAD_K
EYE_TILT = math.radians(4.0)   # 눈꼬리가 살짝 높다
EYE_U, EYE_V = 0.042 * HEAD_K, 0.027 * HEAD_K
SOCKET_DEPTH = 0.006 * HEAD_K
LID_DEPTH = 0.0012 * HEAD_K    # 눈꺼풀은 얼굴 면과 거의 같은 높이(깊으면 찌푸린 눈썹 그늘이 된다)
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
    """눈 윤곽 9점: 눈머리, 아래 4점, 눈꼬리, 위 3점 순서로 한 바퀴."""
    a, h = EYE_HALF_W, EYE_H
    pts = [(-a, 0.04 * h), (-0.68 * a, -0.32 * h), (-0.25 * a, -0.48 * h), (0.25 * a, -0.50 * h),
           (0.70 * a, -0.36 * h), (a, 0.08 * h), (0.55 * a, 0.42 * h), (0.0, 0.5 * h),
           (-0.55 * a, 0.38 * h)]
    return [at(s, t, depth) for s, t in pts]


def lid_anchor():
    f = eye_frame()
    top = 0.5 * EYE_H + 0.004 * HEAD_K
    return f["at"](0.0, top, LID_DEPTH), f["at"](0.0, top - 0.03 * HEAD_K, LID_DEPTH)


def lid_scale(value):
    """눈꺼풀 값(-1 크게 뜸, 0 평소 반쯤 감김, 1 감음) → 눈꺼풀 본 길이 방향 배율."""
    return 1.0 + value * (2.3 if value >= 0 else 0.8)


def build_head(b):
    rings = [head_ring(s) for s in HEAD_RINGS]
    verts, faces = C.loft(rings)
    n = len(rings[0])
    a, bb = EYE_RING * n, (EYE_RING + 1) * n
    holes = {(a + 1, a + 2, bb + 2, bb + 1), (a + n - 2, a + n - 1, bb + n - 1, bb + n - 2)}
    faces = [f for f in faces if f not in holes]
    # 면마다 각이 지면 가로 띠가 헬멧처럼 보여서 머리는 부드럽게 음영한다
    b.add(verts, faces, Fur(), {"Head": 1}, orient=lambda c: c - HEAD_C, smooth=True)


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

    pw = 0.0032 * HEAD_K
    p_bot = at(0, -0.42 * EYE_H, SOCKET_DEPTH)
    iris = back + [at(-pw, 0.04 * EYE_H, SOCKET_DEPTH), at(pw, 0.04 * EYE_H, SOCKET_DEPTH), p_bot]
    inner, b1, b2, b3, b4, outer, t3, t2, t1, pl, pr, pb = range(k + 3)
    iris_tris = [(pl, t2, t1), (pl, t1, inner), (pl, inner, b1), (pl, b1, b2), (pl, b2, pb),
                 (pb, b2, b3), (pr, pb, b3), (pr, b3, b4), (pr, b4, outer), (pr, outer, t3),
                 (pr, t3, t2)]
    iris_colors = [Corners([IRIS_MID if i in (pl, pr, pb) else IRIS_RIM for i in tri])
                   for tri in iris_tris]
    b.add(iris, iris_tris, iris_colors, head_w, mat=MAT_EYE, orient=n, mirror=True)
    b.add(iris, [(t2, pl, pb, pr)], PUPIL, head_w, orient=n, mirror=True)

    # 윗눈꺼풀: 눈구멍 안, 얼굴 면 바로 밑에 든 판이라 겉에 붙인 눈썹처럼 보이지 않는다
    top = 0.5 * EYE_H + 0.004 * HEAD_K
    side = EYE_HALF_W + 0.005 * HEAD_K

    def bottom(s):
        return LID_REST_T * EYE_H + LID_SLOPE * s

    lid = [at(-side, top, LID_DEPTH), at(side, top, LID_DEPTH),
           at(side, bottom(side), LID_DEPTH), at(-side, bottom(-side), LID_DEPTH)]
    b.add(lid, [(0, 1, 2, 3)], Fur(), {"LidL": 1}, orient=n, mirror=True)


def spow(c, e):
    return math.copysign(abs(c) ** e, c)


def mirror_bone(bone):
    name, parent, head, tail = bone
    return (swap_side(name), swap_side(parent), V((-head[0], head[1], head[2])),
            V((-tail[0], tail[1], tail[2])))


MUZZLE_Y = -0.1255  # 주둥이 앞면. 얼굴 면(-0.108)에서 1.7cm만 나온다(r3 치수)
JAW_TOP, JAW_FLOOR = -0.0825, -0.096
TONGUE_Z = JAW_FLOOR + 0.0035
TONGUE_Y = (-0.068, -0.090, -0.111)   # 혀 뿌리, 마디, 끝(머리 기준 y). 입을 닫으면 아래턱 그릇 안에 든다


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

    # 아래턱: 윗면이 뚫린 그릇 모양(안쪽은 입속 색)
    jaw_w = {"Jaw": 1}
    top_z, floor_z = JAW_TOP, JAW_FLOOR
    outer_top = [hl(0.031, my + 0.004, top_z), hl(-0.031, my + 0.004, top_z), hl(-0.042, -0.060, top_z),
                 hl(0.042, -0.060, top_z)]
    outer_bottom = [hl(0.022, my + 0.014, -0.103), hl(-0.022, my + 0.014, -0.103),
                    hl(-0.032, -0.060, HEAD_CHIN), hl(0.032, -0.060, HEAD_CHIN)]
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
    b.add(inner_floor, [(0, 1, 2, 3)], MOUTH, jaw_w, orient=Z)

    # 혀: 평소에는 아래턱 바닥에 누워 있고 lickNose에서 밖으로 나와 말려 올라간다
    y0, y1, y2 = TONGUE_Y
    stations = [(y0, 0.0080, 1.0, 0.0), (y0 - 0.010, 0.0105, 1.0, 0.0), (y1, 0.0112, 0.5, 0.5),
                (y1 - 0.010, 0.0108, 0.0, 1.0), (y2 + 0.005, 0.0088, 0.0, 1.0), (y2, 0.0045, 0.0, 1.0)]
    rings, weights = [], []
    for y, half, wa, wb in stations:
        w = {"Tongue": wa, "TongueTip": wb} if wa and wb else ({"Tongue": 1} if wa else {"TongueTip": 1})
        rings.append([hl(half * cx, y, TONGUE_Z + 0.0022 * cz)
                      for cx, cz in ((1, 0), (0.55, 1), (-0.55, 1), (-1, 0), (-0.55, -1), (0.55, -1))])
        weights += [w] * 6
    verts, faces = C.loft(rings)
    middle = hl(0, 0, TONGUE_Z).z
    colors = [TONGUE if sum(verts[i].z for i in f) / len(f) > middle else TONGUE_EDGE for f in faces]
    b.add(verts, faces, colors, weights, smooth=True)


EAR_BO, EAR_BI = (0.121, 0.026), (0.034, 0.106)   # 앞 가장자리의 바깥·안쪽 밑동 (x, z)
EAR_TIP = (0.150, 0.168)


def build_ear(b):
    w = {"EarL": 1}
    # 밑동을 머리 옆면 바깥까지 넓고 두껍게 잡아 옆에서도 삼각형으로 보이게 한다
    bo_f, bi_f = hl(EAR_BO[0], -0.030, EAR_BO[1]), hl(EAR_BI[0], -0.046, EAR_BI[1])
    bi_b, bo_b = hl(0.040, 0.044, 0.104), hl(0.119, 0.050, 0.030)
    tip = hl(EAR_TIP[0], 0.008, EAR_TIP[1])
    shell = [bo_f, bi_f, bi_b, bo_b, tip]
    b.add(shell, [(1, 2, 4), (2, 3, 4), (3, 0, 4), (0, 3, 2, 1)], Fur(sheen=1.2), w, mirror=True)

    # 앞면: 테두리는 털, 안쪽은 한 단 들어간 어두운 회분홍
    front_n = (bi_f - bo_f).cross(tip - bo_f).normalized()
    if front_n.y > 0:
        front_n = -front_n
    centroid = (bo_f + bi_f + tip) / 3
    inner = [centroid + (p - centroid) * 0.72 - front_n * 0.012 * HEAD_K for p in (bo_f, bi_f, tip)]
    verts = [bo_f, bi_f, tip] + inner
    rim = [(0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)]
    b.add(verts, rim + [(3, 4, 5)], [Fur(sheen=0.7)] * 3 + [Corners([EAR_DEEP, EAR_INNER, EAR_INNER])], w,
          orient=front_n, mirror=True)

    # 귀 안쪽 가장자리에서 바깥 위로 비스듬히 뻗는 가는 털 가닥
    edge = (tip - bi_f).normalized()
    across = (bo_f - bi_f).normalized()
    for t, length, lift in ((0.14, 0.050, 0.45), (0.30, 0.046, 0.60), (0.48, 0.034, 0.75)):
        root = bi_f + (tip - bi_f) * t - front_n * 0.004 * HEAD_K
        verts, faces = whisker(root, across + edge * lift, length * HEAD_K, -0.12, 0.0011)
        WHISKER_VERTS.update(b.add(verts, faces, EAR_TUFT, w, mirror=True))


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


WHISKER_VERTS = set()  # 바닥 뚫림 점검·실루엣에서 뺀다(가는 수염·귀 털은 윤곽으로 치지 않는다)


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
        verts, faces = whisker(start, direction, length * HEAD_K, droop, radius, sweep)
        WHISKER_VERTS.update(b.add(verts, faces, WHISKER, w, mirror=True))


# ---------- 뼈대 ----------

FRONT_X, HIND_X = 0.092, 0.118
SHOULDER = V((FRONT_X, -0.185, 0.335))
ELBOW = V((FRONT_X, -0.160, 0.195))
WRIST = V((FRONT_X, -0.182, 0.055))
HIP_JOINT = V((HIND_X, 0.205, 0.315))
KNEE = V((HIND_X, 0.125, 0.185))
HOCK = V((HIND_X, 0.245, 0.100))

TAIL_BASE = V((0.0, 0.325, 0.385))
TAIL_DIR = V((0.0, math.cos(math.radians(28)), math.sin(math.radians(28))))
TAIL_SEG = 0.100
TAIL_N = 5

BELLY_C = V((0.0, 0.03, 0.300))


def make_bones():
    lid_head, lid_tail = lid_anchor()
    bones = [
        ("Root", None, V((0, 0, 0)), V((0, 0, 0.08))),
        ("Hips", "Root", V((0, 0.24, 0.33)), V((0, 0.10, 0.33))),
        ("Spine", "Hips", V((0, 0.10, 0.33)), V((0, -0.05, 0.33))),
        ("Belly", "Spine", BELLY_C, BELLY_C + V((0, -0.10, 0))),
        ("Chest", "Spine", V((0, -0.05, 0.33)), V((0, -0.20, 0.35))),
        ("Neck", "Chest", V((0, -0.20, 0.37)), hl(0, 0.07, -0.045)),
        ("Head", "Neck", hl(0, 0.07, -0.045), hl(0, -0.03, -0.02)),
        ("Jaw", "Head", hl(0, -0.064, -0.080), hl(0, -0.13, -0.094)),
        ("Tongue", "Jaw", hl(0, TONGUE_Y[0], TONGUE_Z), hl(0, TONGUE_Y[1], TONGUE_Z)),
        ("TongueTip", "Tongue", hl(0, TONGUE_Y[1], TONGUE_Z), hl(0, TONGUE_Y[2], TONGUE_Z)),
    ]
    for i in range(TAIL_N):
        bones.append((f"Tail{i + 1}", f"Tail{i}" if i else "Hips",
                      TAIL_BASE + TAIL_DIR * (TAIL_SEG * i), TAIL_BASE + TAIL_DIR * (TAIL_SEG * (i + 1))))
    left = [
        ("EarL", "Head", hl(0.082, 0.0, 0.074), hl(EAR_TIP[0], 0.008, EAR_TIP[1])),
        ("LidL", "Head", lid_head, lid_tail),
        ("FrontUpperL", "Chest", SHOULDER, ELBOW),
        ("FrontLowerL", "FrontUpperL", ELBOW, WRIST),
        ("FrontPawL", "FrontLowerL", WRIST, WRIST + V((0, -0.045, -0.043))),
        ("HindUpperL", "Hips", HIP_JOINT, KNEE),
        ("HindLowerL", "HindUpperL", KNEE, HOCK),
        ("HindFootL", "HindLowerL", HOCK, HOCK + V((0, -0.040, -0.088))),
    ]
    bones += left + [mirror_bone(b) for b in left]
    return bones


BONES = make_bones()
HEAD = {name: head for name, _, head, _ in BONES}
PARENT = {name: parent for name, parent, _, _ in BONES}
FRONT_CONTACT = V((0.0, -0.018, -0.055))  # 앞발 본 머리(손목) → 발바닥 접지점
HIND_CONTACT = V((0.0, -0.035, -0.100))   # 뒷발 본 머리(뒤꿈치) → 발바닥 접지점


# ---------- 몸 ----------

def ring_body(center, u, v, w, up, down, n=18, power=2.25, sag=0.0):
    """u·v 평면 위의 둥근 단면. 위·아래 반높이가 다르고 sag>0 이면 아래쪽이 더 넓다(서양배 단면)."""
    pts, angles = [], []
    for i in range(n):
        a = 2 * math.pi * i / n + math.pi / 2
        c, s = math.cos(a), math.sin(a)
        x = w * spow(c, 2 / power) * (1.0 + sag * max(-s, 0.0))
        y = spow(s, 2 / power) * (up if s > 0 else down)
        pts.append(V(center) + V(u) * x + V(v) * y)
        angles.append(s)
    return pts, angles


# 몸통에서 목까지 한 덩어리: (y, 중심 높이, 단면 기울기 도, 반폭, 위 반높이, 아래 반높이, 아래 퍼짐, 본 가중치, 배 본 비율)
# 기울기 0 = 수직 단면. 목 쪽으로 갈수록 단면이 앞·위를 향해 누워 굵은 목이 가슴에서 그대로 이어진다.
TORSO = [
    (0.335, 0.330, 0, 0.034, 0.034, 0.034, 0.00, {"Hips": 1}, 0.0),
    (0.310, 0.316, 0, 0.112, 0.104, 0.114, 0.00, {"Hips": 1}, 0.0),
    (0.240, 0.300, 0, 0.162, 0.145, 0.160, 0.06, {"Hips": 1}, 0.0),
    (0.140, 0.292, 0, 0.178, 0.158, 0.180, 0.12, {"Hips": 0.6, "Spine": 0.4}, 0.25),
    (0.030, 0.290, 0, 0.180, 0.160, 0.186, 0.14, {"Spine": 0.8, "Chest": 0.2}, 0.50),
    (-0.070, 0.296, 0, 0.168, 0.154, 0.170, 0.09, {"Spine": 0.3, "Chest": 0.7}, 0.40),
    (-0.150, 0.310, 6, 0.150, 0.140, 0.146, 0.04, {"Chest": 1}, 0.15),
    (-0.212, 0.332, 22, 0.132, 0.122, 0.134, 0.00, {"Chest": 1}, 0.0),
    (-0.258, 0.372, 40, 0.112, 0.100, 0.108, 0.00, {"Chest": 0.6, "Neck": 0.4}, 0.0),
    (-0.298, 0.414, 50, 0.094, 0.084, 0.090, 0.00, {"Neck": 0.6, "Head": 0.4}, 0.0),
    (-0.334, 0.450, 54, 0.074, 0.064, 0.066, 0.00, {"Head": 1}, 0.0),
]
TORSO_SEGS = 22


def build_torso(b):
    rings, weights = [], []
    for y, zc, tilt, w, up, down, sag, bones, belly in TORSO:
        t = math.radians(tilt)
        pts, angles = ring_body((0, y, zc), X, V((0, math.sin(t), math.cos(t))), w, up, down,
                                n=TORSO_SEGS, power=2.1, sag=sag)
        rings.append(pts)
        for s in angles:
            share = belly * min(max(0.5 - 0.5 * s, 0.0), 1.0)
            vw = {k: v * (1.0 - share) for k, v in bones.items()}
            if share > 0:
                vw["Belly"] = share
            weights.append(vw)
    verts, faces = C.loft(rings)
    b.add(verts, faces, Fur(), weights, smooth=True)


def build_tail(b):
    side = TAIL_DIR.cross(X).normalized()
    radii = TAIL_RADII
    spots = [-0.045, 0.0, 1.0, 2.0, 3.0, 4.0, 4.0 + 0.92]
    rings, weights = [], []
    for k, (r, at) in enumerate(zip(radii, spots)):
        center = TAIL_BASE + TAIL_DIR * (TAIL_SEG * at if k else at)
        pts, _ = ring_body(center, X, side, r, r, r, n=10, power=2.0)
        rings.append(pts)
        i = int(round(min(at, TAIL_N)))
        if k <= 1:
            w = {"Tail1": 1}
        elif i >= TAIL_N:
            w = {f"Tail{TAIL_N}": 1}
        else:
            w = {f"Tail{i}": 0.5, f"Tail{i + 1}": 0.5}
        weights += [w] * 10
    verts, faces = C.loft(rings)
    b.add(verts, faces, Fur(), weights, smooth=True)


# 다리 단면: (중심, x 반폭, y 반폭, 가중치). 위쪽은 몸 안에서 시작한다. 짧고 굵은 다리에 둥근 발
FRONT_LEG = [
    ((FRONT_X - 0.016, -0.185, 0.372), 0.030, 0.050, {"Chest": 0.8, "FrontUpperL": 0.2}),
    ((FRONT_X, -0.182, 0.320), 0.052, 0.072, {"Chest": 0.5, "FrontUpperL": 0.5}),
    ((FRONT_X, -0.172, 0.250), 0.047, 0.060, {"FrontUpperL": 1}),
    ((FRONT_X, -0.162, 0.195), 0.036, 0.042, {"FrontUpperL": 0.5, "FrontLowerL": 0.5}),
    ((FRONT_X, -0.170, 0.125), 0.030, 0.033, {"FrontLowerL": 1}),
    ((FRONT_X, -0.180, 0.066), 0.028, 0.030, {"FrontLowerL": 0.5, "FrontPawL": 0.5}),
    ((FRONT_X, -0.196, 0.038), 0.038, 0.046, {"FrontPawL": 1}),
    ((FRONT_X, -0.202, 0.016), 0.039, 0.048, {"FrontPawL": 1}),
    ((FRONT_X, -0.200, 0.003), 0.030, 0.038, {"FrontPawL": 1}),
]
HIND_LEG = [
    ((HIND_X - 0.030, 0.212, 0.380), 0.026, 0.056, {"Hips": 0.8, "HindUpperL": 0.2}),
    ((HIND_X - 0.008, 0.205, 0.335), 0.056, 0.100, {"Hips": 0.5, "HindUpperL": 0.5}),
    ((HIND_X + 0.002, 0.185, 0.275), 0.064, 0.112, {"Hips": 0.25, "HindUpperL": 0.75}),
    ((HIND_X + 0.002, 0.158, 0.222), 0.058, 0.094, {"HindUpperL": 1}),
    ((HIND_X, 0.135, 0.180), 0.046, 0.064, {"HindUpperL": 0.5, "HindLowerL": 0.5}),
    ((HIND_X, 0.190, 0.140), 0.034, 0.048, {"HindLowerL": 1}),
    ((HIND_X, 0.240, 0.100), 0.029, 0.038, {"HindLowerL": 0.5, "HindFootL": 0.5}),
    ((HIND_X, 0.234, 0.060), 0.028, 0.033, {"HindFootL": 1}),
    ((HIND_X, 0.214, 0.038), 0.038, 0.046, {"HindFootL": 1}),
    ((HIND_X, 0.210, 0.016), 0.039, 0.048, {"HindFootL": 1}),
    ((HIND_X, 0.212, 0.003), 0.030, 0.038, {"HindFootL": 1}),
]
TAIL_RADII = [0.036, 0.035, 0.034, 0.032, 0.029, 0.023, 0.010]


def build_legs(b):
    fx, hx = FRONT_X, HIND_X
    for stations in (FRONT_LEG, HIND_LEG):
        rings, weights = [], []
        for c, wx, wy, bones in stations:
            pts, _ = ring_body(c, X, Y, wx, wy, wy, n=14, power=2.1)
            rings.append(pts)
            weights += [bones] * 14
        verts, faces = C.loft(rings)
        b.add(verts, faces, Fur(), weights, mirror=True, smooth=True)

    # 발바닥 젤리: 큰 볼록살 하나와 발가락 콩 네 개(배를 보이고 누울 때 보인다)
    for bone, cx, cy in (("FrontPawL", fx, -0.198), ("HindFootL", hx, 0.212)):
        pads = [(0.0, 0.010, 0.0115, 0.0095)]
        pads += [(dx, dy, 0.0052, 0.0062) for dx, dy in ((-0.0165, -0.006), (-0.0058, -0.0145),
                                                         (0.0058, -0.0145), (0.0165, -0.006))]
        for dx, dy, rx, ry in pads:
            outline = [V((cx + dx + rx * math.cos(2 * math.pi * i / 6), cy + dy + ry * math.sin(2 * math.pi * i / 6),
                          0.0012)) for i in range(6)]
            b.add(outline, [tuple(range(6))], PAD, {bone: 1}, orient=-Z, mirror=True)


def build_model():
    arm = C.create_armature("Seungjil", [(n, p, tuple(h), tuple(t)) for n, p, h, t in BONES])
    fur = C.make_material("SeungjilFur", (1, 1, 1), roughness=0.55, vertex_color="Color")
    eye = C.make_material("SeungjilEye", (1, 1, 1), roughness=0.25, vertex_color="Color",
                          emissive=IRIS_GLOW, emissive_strength=0.9)
    b = Builder()
    build_torso(b)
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
        "tail_puff": 0.0,                  # 꼬리를 굵게 부풀리는 정도(Tail1 본의 굵기 방향 배율)
        "belly": 0.0,                      # 배가 부푸는 정도(숨쉬기, Belly 본의 굵기 방향 배율)
        "belly_pos": V((0, 0, 0)),         # 배가 몸보다 늦게 따라오는 출렁임
        "tongue": V((0, 0, 0)), "tongue_tip": V((0, 0, 0)), "tongue_pos": V((0, 0, 0)),
        "tongue_grow": 0.0,                # 내민 혀가 커지는 정도(Tongue 본의 고른 배율)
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
    fk("Belly", loc=p["belly_pos"])
    out["Belly"]["scale"] = (1.0 + p["belly"], 1.0, 1.0 + p["belly"])
    fk("Chest", p["chest"])
    fk("Neck", p["neck"])
    fk("Head", p["head"])
    fk("Jaw", (p["jaw"], 0, 0))
    fk("Tongue", p["tongue"], loc=p["tongue_pos"])
    out["Tongue"]["scale"] = (1.0 + p["tongue_grow"],) * 3
    fk("TongueTip", p["tongue_tip"])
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
TAIL_WRAP = [(0.20, 0.50, -0.84), (0.75, 0.30, -0.60), (0.95, -0.10, -0.30), (0.50, -0.86, -0.05),
             (0.0, -1.0, 0.0)]
# 침대에 엎드린 자세의 꼬리: 옆 사람에게 닿지 않게 몸에 바짝 붙는다
TAIL_PRONE = [(0.10, 0.55, -0.85), (0.45, 0.45, -0.75), (0.85, -0.45, -0.25), (0.15, -1.0, 0.0),
              (-0.15, -1.0, 0.0)]
# 앉은 자세의 꼬리: 바닥에 붙어 오른쪽 엉덩이를 돌아 앞으로 감긴다
TAIL_SIT = [(-0.30, 0.85, -0.45), (-0.80, 0.55, -0.22), (-0.98, 0.05, -0.08), (-0.85, -0.52, 0.0),
            (-0.50, -0.87, 0.0)]


def tail_flick(p, directions, amount):
    """바닥에 누운 꼬리의 끝 두 마디만 amount만큼 들어 올린다(꼬리 끝 까딱임)."""
    lifted = [V(d) for d in directions]
    lifted[-2].z += amount * 0.5
    lifted[-1].z += amount
    return tail_along(p, lifted)


def pose_stand():
    p = rest_pose()
    tail_curl(p, (-40, 10, 14, 18, 22))
    return p


def pose_sit():
    """앉기: 엉덩이를 바닥에 붙이고 등을 둥글게 세운다. 허벅지가 옆으로 불룩 나온다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.050, -0.192))
    p["hips"] = V((-45, 0, 0))
    p["spine"] = V((12, 0, 0))
    p["chest"] = V((22, 0, 0))
    p["neck"] = V((-4, 0, 0))
    p["head"] = V((15, 0, 0))
    # 앉으면 뱃살이 앞다리 사이로 밀려 내려와 다리가 짧아 보인다
    p["belly"] = 0.10
    p["belly_pos"] = V((0, -0.020, -0.040))
    for leg, x in (("FL", 0.056), ("FR", -0.056)):
        p[leg] = V((x, -0.228, 0.0))
        p[leg + "_shift"] = V((-0.024 if x > 0 else 0.024, 0.0, -0.040))
        p[leg + "_pole"] = V((0, 1, 0.2))
    for leg, x in (("HL", 0.128), ("HR", -0.128)):
        p[leg] = V((x, -0.050, 0.010))
        p[leg + "_foot"] = V((-8, 0, 10 if x > 0 else -10))
        p[leg + "_pole"] = V((0.45 if x > 0 else -0.45, -0.6, 1.0))
        p[leg + "_shift"] = V((0.010 if x > 0 else -0.010, 0.0, 0.0))
    tail_along(p, TAIL_SIT)
    return p


def pose_photo():
    """원본 사진: 앉아서 고개를 살짝 숙이고 카메라 쪽을 본다. 꼬리는 몸 뒤(왼쪽)로 감아 가린다."""
    p = pose_sit()
    p["neck"] = p["neck"] + V((4, 0, -10))
    p["head"] = p["head"] + V((6, 0, -14))
    tail_along(p, [(-d[0], d[1], d[2]) for d in TAIL_SIT])
    return p


def pose_back():
    """사진 02: 앉아서 고개를 오른쪽 아래로 돌리고 꼬리를 뒤로 길게 늘어뜨린다."""
    p = pose_sit()
    p["neck"] = p["neck"] + V((8, 0, -22))
    p["head"] = p["head"] + V((16, 0, -30))
    tail_along(p, [(-0.2, 1, -0.5), (-0.45, 1, -0.15), (-0.7, 1, 0), (-0.9, 1, 0), (-1.0, 0.9, 0)])
    return p


def pose_lying():
    """사진 04: 오른쪽 엉덩이로 누워 뒷다리를 왼쪽으로 뻗고, 왼앞발은 앞으로 내밀고 오른앞발은 접는다."""
    p = rest_pose()
    p["hips_pos"] = V((0.05, 0.03, -0.120))
    p["hips"] = V((0, -40, 8))
    p["spine"] = V((-4, 22, 0))
    p["chest"] = V((-12, 22, 0))
    p["neck"] = V((-16, -6, 22))
    p["head"] = V((4, -8, 34))
    p["FL"] = V((0.21, -0.435, 0.0))
    p["FL_foot"] = V((-15, 0, 30))
    p["FL_pole"] = V((-0.3, 0.3, 1))
    p["FL_shift"] = V((0.0, -0.03, -0.03))
    p["FR"] = V((-0.19, -0.27, 0.0))
    p["FR_foot"] = V((-10, 0, -40))
    p["FR_pole"] = V((-1, 0.6, 0.3))
    p["HL"] = V((0.25, 0.40, 0.10))
    p["HL_foot"] = V((-20, 0, 125))
    p["HL_pole"] = V((0.5, -1, 0.3))
    p["HR"] = V((0.22, 0.38, 0.0))
    p["HR_foot"] = V((-20, 0, 125))
    p["HR_pole"] = V((0.5, -1, 0.3))
    tail_along(p, [(0, 1, -0.3)] * TAIL_N)
    return p


def pose_loaf():
    """식빵 굽기: 배를 바닥에 붙이고 네 발을 몸 밑에 접어 넣는다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.02, -0.100))
    p["hips"] = V((2, 0, 0))
    p["spine"] = V((-2, 0, 0))
    p["chest"] = V((-4, 0, 0))
    p["neck"] = V((-22, 0, 0))
    p["head"] = V((24, 0, 0))
    for leg, x in (("FL", 0.064), ("FR", -0.064)):
        p[leg] = V((x, -0.200, 0.004))
        p[leg + "_pole"] = V((0, 1, -0.25))
    for leg, x in (("HL", 0.128), ("HR", -0.128)):
        p[leg] = V((x, 0.085, 0.006))
        p[leg + "_foot"] = V((-8, 0, 0))
        p[leg + "_pole"] = V((0.35 if x > 0 else -0.35, -1, 0.7))
    tail_along(p, TAIL_WRAP)
    p["lidL"] = p["lidR"] = 0.35
    return p


def pose_nap():
    """낮잠: 식빵 자세에서 턱을 바닥까지 내리고 눈을 감는다."""
    p = pose_loaf()
    p["hips"] = V((2, 5, 0))
    p["chest"] = V((0, 0, 0))
    p["neck"] = V((20, 0, 10))
    p["head"] = V((-6, 10, 12))
    p["lidL"] = p["lidR"] = 1.0
    p["earL"] = V((0, 12, 0))
    p["earR"] = V((0, 12, 0))
    tail_along(p, TAIL_WRAP)
    return p


def pose_prone():
    """엎드려 쉬기: 배와 가슴을 바닥에 붙이고 앞다리를 앞으로 뻗는다."""
    p = pose_loaf()
    p["hips_pos"] = V((0, -0.02, -0.092))
    p["hips"] = V((7, 0, 0))
    p["spine"] = V((2, 0, 0))
    p["chest"] = V((1, 0, 0))
    p["neck"] = V((-20, 0, 0))
    p["head"] = V((8, 0, 0))
    for side, s in (("L", 1), ("R", -1)):
        p["F" + side] = V((s * 0.070, -0.345, 0.004))
        p["F" + side + "_pole"] = V((s * 0.15, 1, 0.1))
        p["F" + side + "_shift"] = V((0, 0, -0.01))
    tail_along(p, TAIL_PRONE)
    p["lidL"] = p["lidR"] = 0.1
    return p


def pose_curl():
    """웅크려 자기: 몸을 왼쪽으로 둥글게 말아 턱을 발에 얹고 꼬리로 감싼다. 잠든 얼굴은 앞쪽을 향한다."""
    p = pose_loaf()
    p["hips_pos"] = V((0.16, -0.18, -0.092))
    p["hips"] = V((4, 0, -110))
    p["spine"] = V((2, 0, 40))
    p["chest"] = V((2, 0, 42))
    p["neck"] = V((38, 0, 34))
    p["head"] = V((-12, 0, 24))
    p["lidL"] = p["lidR"] = 1.0
    turn = Matrix.Rotation(math.radians(-55), 3, "Z")
    for leg, at, foot, pole, drop in (
        ("FL", (0.05, -0.13, 0.03), 20, (-0.5, 0.3, 0.2), 0.0),
        ("FR", (-0.03, -0.17, 0.03), 20, (-0.5, 0.3, 0.2), 0.0),
        ("HL", (0.05, 0.05, 0.004), -80, (0.2, -1, 0.1), -0.03),
        ("HR", (-0.10, 0.12, 0.03), -80, (0.2, -1, 0.1), -0.03),
    ):
        p[leg] = turn @ V(at)
        p[leg + "_foot"] = V((0, 0, foot))
        p[leg + "_pole"] = turn @ V(pole)
        p[leg + "_shift"] = V((0, 0, drop))
    tail_along(p, [turn @ V(d) for d in ((0.6, 0.5, -0.7), (0.95, -0.1, -0.35), (0.6, -0.8, -0.05),
                                         (-0.1, -1, 0), (-0.5, -0.8, 0))])
    return p


def pose_lap():
    """무릎에 앉기: 앞발을 가슴 앞으로 내밀고 팔꿈치를 바닥에 댄 자세."""
    p = pose_loaf()
    p["neck"] = V((-16, 0, 0))
    p["head"] = V((18, 0, 0))
    for leg, x in (("FL", 0.072), ("FR", -0.072)):
        p[leg] = V((x, -0.330, 0.006))
        p[leg + "_foot"] = V((-20, 0, 0))
        p[leg + "_pole"] = V((0, 1, 0.4))
    tail_along(p, TAIL_WRAP)
    p["lidL"] = p["lidR"] = 0.2
    return p


def pose_hide():
    """숨기: 납작 엎드려 귀를 눕히고 눈만 크게 뜬다."""
    p = pose_loaf()
    p["chest"] = V((0, 0, 0))
    p["neck"] = V((30, 0, 0))
    p["head"] = V((-24, 0, 0))
    p["earL"] = V((-18, 34, 0))
    p["earR"] = V((-18, 34, 0))
    p["lidL"] = p["lidR"] = -0.8
    tail_along(p, TAIL_WRAP)
    return p


def pose_eat():
    """먹기: 앞을 낮추고 고개를 바닥 가까이 숙인다."""
    p = pose_stand()
    p["hips_pos"] = V((0, -0.01, -0.02))
    p["hips"] = V((10, 0, 0))
    p["spine"] = V((4, 0, 0))
    p["chest"] = V((6, 0, 0))
    p["neck"] = V((30, 0, 0))
    p["head"] = V((10, 0, 0))
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.5))
    tail_curl(p, (-48, 10, 12, 12, 12))
    return p


def pose_held():
    """안겨 있기: 몸을 세워 살짝 뒤로 기대고 앞발은 팔 위에, 뒷다리와 꼬리는 아래로 늘어뜨린다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.150, -0.137))
    p["hips"] = V((-58, 0, 0))
    p["spine"] = V((4, 0, 0))
    p["chest"] = V((12, 0, 0))
    p["neck"] = V((14, 0, 0))
    p["head"] = V((30, 0, 0))
    for leg, x in (("FL", 0.066), ("FR", -0.066)):
        p[leg] = V((x, -0.330, 0.362))
        p[leg + "_foot"] = V((30, 0, 0))
        p[leg + "_pole"] = V((0, 0.4, -1))
    for leg, x in (("HL", 0.120), ("HR", -0.120)):
        p[leg] = V((x, -0.100, 0.000))
        p[leg + "_foot"] = V((46, 0, 0))
        p[leg + "_pole"] = V((0.2 if x > 0 else -0.2, -1, 0.2))
    tail_curl(p, (-50, -6, 24, 34, 30))
    return p


def pose_pat():
    """궁디팡팡 반응: 엉덩이를 들고 꼬리를 바짝 세운다."""
    p = pose_stand()
    p["hips_pos"] = V((0, 0.0, 0.028))
    p["hips"] = V((15, 0, 0))
    p["spine"] = V((-6, 0, 0))
    p["chest"] = V((-4, 0, 0))
    p["neck"] = V((-10, 0, 0))
    p["head"] = V((-6, 0, 0))
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.6))
    tail_curl(p, (52, 6, 2, -4, -10))
    p["lidL"] = p["lidR"] = 0.9
    p["earL"] = V((0, 14, 0))
    p["earR"] = V((0, 14, 0))
    return p


def pose_hiss():
    """하악질: 등을 아치로 세우고 귀를 뒤로 눕히고 꼬리를 부풀려 아래로 휜다."""
    p = pose_stand()
    p["hips_pos"] = V((0, 0.025, -0.016))
    p["hips"] = V((-20, 0, 0))
    p["spine"] = V((18, 0, 0))
    p["chest"] = V((16, 0, 0))
    p["neck"] = V((-6, 0, 0))
    p["head"] = V((-14, 0, 0))
    p["jaw"] = 40.0
    p["earL"] = V((-58, 40, 0))
    p["earR"] = V((-58, 40, 0))
    p["lidL"] = p["lidR"] = -0.9
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.4))
    tail_curl(p, (30, -16, -24, -28, -26))
    p["tail_puff"] = 0.7
    return p


def pose_belly():
    """배 보이기: 등을 바닥에 대고 벌렁 누워 앞발을 가슴 위로 든다. 젤리가 위를 향하고 얼굴은 옆을 본다."""
    p = rest_pose()
    p["hips_pos"] = V((0.0, 0.0, -0.204))
    p["hips"] = V((0, 170, 0))
    p["spine"] = V((4, -8, 8))
    p["chest"] = V((10, -16, 10))
    p["neck"] = V((7, -30, 0))
    p["head"] = V((2, -30, 0))
    # 몸이 뒤집혀 있어 왼다리가 -x 쪽에 온다
    for leg, x in (("FL", -0.085), ("FR", 0.100)):
        p[leg] = V((x, -0.210, 0.290))
        p[leg + "_foot"] = V((-50, 180, 0))
        p[leg + "_pole"] = V((0.4 if x > 0 else -0.4, 1, 0.5))
    for leg, x in (("HL", -0.190), ("HR", 0.185)):
        p[leg] = V((x, 0.185, 0.225))
        p[leg + "_foot"] = V((20, 180, 0))
        p[leg + "_pole"] = V((0.3 if x > 0 else -0.3, -1, 0.6))
    tail_along(p, [(0.15, 0.95, -0.08), (0.35, 0.92, 0.0), (0.60, 0.80, 0.0), (0.80, 0.60, 0.0),
                   (0.92, 0.38, 0.0)])
    p["lidL"] = p["lidR"] = 0.55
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
    """숨쉬기: 배와 옆구리가 부풀고 가슴이 살짝 들린다."""
    w = wave(t, cycles)
    p["belly"] += 0.028 * amp * (0.5 + 0.5 * w)
    p["chest"].x -= 0.8 * amp * w
    p["neck"].x += 0.6 * amp * w
    p["hips_pos"].z += 0.0015 * amp * w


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


WALK_PHASES = {"HL": 0.0, "FL": 0.24, "HR": 0.5, "FR": 0.74}
RUN_PHASES = {"HL": 0.0, "HR": 0.08, "FL": 0.46, "FR": 0.56}


def walk_pose(t, stride=0.215, tail=(-34, 10, 14, 18, 22)):
    """통통한 고양이의 걸음: 짧은 다리로 종종거리고 엉덩이가 씰룩이며 배가 반 박자 늦게 출렁인다."""
    p = pose_stand()
    tail_curl(p, tail)
    gait(p, t, WALK_PHASES, 0.62, {"F": stride, "H": stride}, {"F": 0.040, "H": 0.034}, toe=24.0, reach=0.3)
    hips_yaw = -7.0 * math.cos(2 * math.pi * t)
    chest_yaw = -5.0 * math.cos(2 * math.pi * (t - 0.24))
    p["hips"].z += hips_yaw
    p["hips"].y += 4.5 * math.sin(2 * math.pi * t)
    p["spine"].z += (chest_yaw - hips_yaw) * 0.5
    p["chest"].z += (chest_yaw - hips_yaw) * 0.5
    p["chest"].y -= 3.0 * math.sin(2 * math.pi * (t - 0.24)) + 4.5 * math.sin(2 * math.pi * t)
    p["neck"].z -= chest_yaw * 0.6
    p["head"].z -= chest_yaw * 0.4
    p["hips_pos"].z += -0.010 + 0.006 * math.cos(4 * math.pi * t)
    p["hips_pos"].x += 0.010 * math.sin(2 * math.pi * (t - 0.08))
    p["belly_pos"] = V((0.012 * math.sin(2 * math.pi * (t - 0.26)), 0.0, 0.005 * math.cos(4 * math.pi * (t - 0.14))))
    p["belly"] = 0.018 * math.cos(4 * math.pi * (t - 0.14))
    p["neck"].x += 2.5 * math.cos(4 * math.pi * (t - 0.05))
    sway_tail(p, t, 1.0, 6.0, 0.1)
    return p


def clip_idle(t):
    """서서 쉬기: 숨 두 번, 느린 꼬리 흔들림, 귀 쫑긋, 눈 깜빡임 두 번, 한 번 옆을 흘끗 본다."""
    p = pose_stand()
    breathe(p, t, 2.0)
    sway_tail(p, t, 1.0, 9.0)
    sway_tail(p, t, 3.0, 2.5, 0.2)
    look = pulse(t, 0.36, 0.50, 0.68)
    p["neck"].z += 9.0 * look
    p["head"].z += 11.0 * look
    p["head"].y += 4.0 * look
    p["hips_pos"].x += 0.004 * wave(t, 1.0, 0.1)
    blink(p, t, 0.22, 0.025)
    blink(p, t, 0.74, 0.025)
    twitch_ear(p, t, 0.15, "earL", 0.03)
    twitch_ear(p, t, 0.58, "earR", 0.03)
    twitch_ear(p, t, 0.88, "earL", 0.025)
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
    p["neck"].x -= 14 + 10 * cry
    p["head"].x -= 10 + 16 * cry
    p["jaw"] = 8 + 38 * cry
    p["lidL"] = p["lidR"] = -0.2 + 0.5 * cry
    p["earL"] = V((-18 * cry, 12 * cry, 0))
    p["earR"] = V((-18 * cry, 12 * cry, 0))
    return p


def clip_run(t):
    """우다다: 뒷발로 차고 앞발로 받는 질주. 묵직한 몸이 크게 출렁이고 배가 늦게 따라온다."""
    p = pose_stand()
    gait(p, t, RUN_PHASES, 0.30, {"F": 0.30, "H": 0.30}, {"F": 0.080, "H": 0.080}, toe=38.0, reach=0.5)
    stretch = math.sin(2 * math.pi * (t - 0.12))
    bob = math.sin(2 * math.pi * (t - 0.30))
    p["hips_pos"].z += -0.042 + 0.024 * bob
    p["hips"].x += 7.0 * math.sin(2 * math.pi * (t - 0.02))
    p["spine"].x += -5.0 * stretch
    p["chest"].x += 2.0 - 4.0 * stretch
    p["neck"].x += 14 + 7.0 * stretch
    p["head"].x += -10 + 3.0 * stretch
    p["belly_pos"] = V((0.0, 0.0, -0.014 * math.sin(2 * math.pi * (t - 0.48))))
    p["belly"] = 0.03 * math.sin(2 * math.pi * (t - 0.55))
    for leg in ("FL", "FR"):
        p[leg + "_pole"] = V((0, 1, 0.3))
    p["earL"] = V((-30, 10, 0))
    p["earR"] = V((-30, 10, 0))
    p["lidL"] = p["lidR"] = -0.5
    tail_curl(p, (-24 + 10 * wave(t, 1, 0.2), 4, 4, 7 * wave(t, 1, 0.1), 9 * wave(t, 1, 0.0)))
    return p


def clip_sit(t):
    p = pose_sit()
    breathe(p, t, 2.0, 0.9)
    tail_flick(p, TAIL_SIT, 0.40 * max(wave(t, 2.0, 0.1), 0.0))
    tilt = pulse(t, 0.55, 0.68, 0.86)
    p["head"].y += 5.0 * tilt
    p["head"].z -= 6.0 * tilt
    blink(p, t, 0.30, 0.025)
    blink(p, t, 0.80, 0.025)
    twitch_ear(p, t, 0.12, "earR", 0.03)
    twitch_ear(p, t, 0.62, "earL", 0.03)
    return p


def clip_loaf(t):
    p = pose_loaf()
    breathe(p, t, 2.0, 1.1)
    slow = pulse(t, 0.40, 0.52, 0.66)
    p["lidL"] += 0.65 * slow
    p["lidR"] += 0.65 * slow
    tail_flick(p, TAIL_WRAP, 0.22 * pulse(t, 0.70, 0.78, 0.90))
    twitch_ear(p, t, 0.18, "earL", 0.03)
    twitch_ear(p, t, 0.86, "earR", 0.03)
    return p


def clip_nap(t):
    p = pose_nap()
    breathe(p, t, 2.0, 1.8)
    p["spine"].x -= 1.0 * wave(t, 2.0)
    twitch_ear(p, t, 0.62, "earR", 0.025)
    tail_flick(p, TAIL_WRAP, 0.15 * pulse(t, 0.20, 0.26, 0.36))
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
    sit = pose_sit()
    head = solve(sit)["_pos"]["Head"]
    p["FL"] = V((0.030, head.y - 0.105 + 0.012 * lick, head.z - 0.150 + 0.026 * lick))
    p["FL_foot"] = V((62, 0, -20))
    p["FL_pole"] = V((0.9, 0.6, -0.4))
    p["hips"].y += -3
    p["chest"].z += -4
    p["neck"].x += 12 + 4 * lick
    p["neck"].z += 6
    p["head"].x += 14 + 6 * lick
    p["head"].y += 8
    p["jaw"] = 5 + 9 * lick
    p["tongue_pos"] = V((0, -0.020 * lick, 0))
    p["lidL"] = p["lidR"] = 0.75
    breathe(p, t, 1.0, 0.5)
    return p


def clip_scratch(t):
    """뒷발로 서서 앞의 기둥을 두 앞발로 번갈아 긁어내린다. 기둥 앞면은 원점에서 0.27 앞에 있다."""
    p = rest_pose()
    p["hips_pos"] = V((0, -0.010, -0.060))
    p["hips"] = V((-50, 0, 0))
    p["spine"] = V((-6, 0, 0))
    p["chest"] = V((4, 0, 0))
    p["neck"] = V((6, 0, 0))
    p["head"] = V((26, 0, 0))
    for leg, x in (("HL", 0.125), ("HR", -0.125)):
        p[leg] = V((x, 0.085, 0.0))
        p[leg + "_foot"] = V((0, 0, 12 if x > 0 else -12))
        p[leg + "_pole"] = V((0.3 if x > 0 else -0.3, -1, 0.3))
    pull = {}
    for leg, x, phase in (("FL", 0.050, 0.0), ("FR", -0.050, 0.5)):
        u = (t + phase) % 1.0
        # 앞 6할은 발톱을 박고 끌어내리고, 나머지는 기둥에서 떼어 다시 위로 뻗는다
        down = ease(u / 0.6) if u < 0.6 else 1.0 - ease((u - 0.6) / 0.4)
        off = pulse(u, 0.6, 0.8, 1.0)
        pull[leg] = down
        p[leg] = V((x * (1 + 0.5 * off), -0.268 + 0.055 * off, 0.735 - 0.290 * down))
        p[leg + "_foot"] = V((-82 + 34 * off - 14 * down, 0, 0))
        p[leg + "_pole"] = V((0.7 if x > 0 else -0.7, 0.8, -0.5))
    lean = pull["FL"] - pull["FR"]
    p["chest"].y += 7 * lean
    p["chest"].z += 5 * lean
    p["hips"].z -= 4 * lean
    p["hips_pos"].z += 0.010 * wave(t, 2.0, 0.1)
    p["head"].y -= 5 * lean
    p["head"].x += 3 * wave(t, 2.0)
    p["lidL"] = p["lidR"] = 0.35
    p["earL"] = V((-8, 8, 0))
    p["earR"] = V((-8, 8, 0))
    tail_along(p, [(0, 0.95, 0.10), (0.05, 0.95, 0.20), (0.05, 0.85, 0.45), (0.0, 0.60, 0.80), (0.0, 0.30, 0.95)])
    sway_tail(p, t, 1.0, 7.0)
    return p


def clip_peek(t):
    """숨숨집 입구: 앞발을 내밀고 엎드려 눈을 뜬 얼굴을 들고 두리번거린다."""
    p = pose_lap()
    look = wave(t)
    p["neck"] = V((-24, 0, 7 * look))
    p["head"] = V((6, 5 * look, 9 * look))
    p["lidL"] = p["lidR"] = 0.0
    breathe(p, t, 2.0)
    blink(p, t, 0.50, 0.03)
    twitch_ear(p, t, 0.30, "earL", 0.03)
    twitch_ear(p, t, 0.78, "earR", 0.03)
    return p


def clip_lie(t):
    """침대: 배를 붙이고 엎드려 앞발을 내밀고 고개를 든다."""
    p = pose_prone()
    look = pulse(t, 0.35, 0.48, 0.66)
    p["neck"].z += 8 * look
    p["head"].z += 10 * look
    p["head"].y += 4 * look
    breathe(p, t, 2.0)
    tail_flick(p, TAIL_PRONE, 0.22 * pulse(t, 0.70, 0.78, 0.90))
    blink(p, t, 0.22, 0.03)
    blink(p, t, 0.78, 0.03)
    twitch_ear(p, t, 0.14, "earL", 0.03)
    twitch_ear(p, t, 0.60, "earR", 0.03)
    return p


def clip_curl(t):
    """침대: 몸을 둥글게 말고 잔다."""
    p = pose_curl()
    breathe(p, t, 2.0, 1.8)
    twitch_ear(p, t, 0.62, "earR", 0.025)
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
    p["hips_pos"].z += -0.008 + 0.0012 * buzz
    p["belly"] = 0.012 + 0.010 * buzz
    p["chest"].x += 0.5 * buzz
    p["neck"].x -= 6
    p["head"].x -= 4
    p["head"].y += 3 * wave(t)
    p["lidL"] = p["lidR"] = 0.9
    p["earL"] = V((0, 10, 0))
    p["earR"] = V((0, 10, 0))
    knead = wave(t, 2.0)
    p["FL"].z += 0.028 * max(knead, 0.0)
    p["FR"].z += 0.028 * max(-knead, 0.0)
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


def clip_belly_up(t):
    """배 보이기: 벌렁 누워 좌우로 꿈틀거리며 든 앞발을 허우적댄다."""
    p = pose_belly()
    roll = wave(t)
    p["hips"].y += 9.0 * roll
    p["hips_pos"].x += 0.020 * roll
    p["spine"].z += 7.0 * wave(t, 1.0, 0.12)
    p["chest"].y -= 7.0 * wave(t, 1.0, 0.06)
    p["chest"].z += 5.0 * wave(t, 1.0, 0.2)
    p["head"].y += 10.0 * wave(t, 1.0, 0.15)
    p["neck"].x += 4.0 * wave(t, 1.0, 0.25)
    for leg, phase in (("FL", 0.0), ("FR", 0.5)):
        paddle = wave(t, 2.0, phase)
        p[leg].z += 0.022 * paddle
        p[leg].y += 0.026 * wave(t, 2.0, phase + 0.25)
        p[leg + "_foot"].x += 24.0 * paddle
    for leg, phase in (("HL", 0.15), ("HR", 0.65)):
        p[leg].y += 0.018 * wave(t, 1.0, phase)
        p[leg].z -= 0.012 + 0.012 * wave(t, 2.0, phase)
    breathe(p, t, 2.0, 1.5)
    for i in range(2, TAIL_N):
        p[f"tail{i + 1}"].z += 14.0 * wave(t, 2.0, -0.1 * i)
    blink(p, t, 0.35, 0.03)
    twitch_ear(p, t, 0.7, "earR", 0.03)
    return p


def one_shot(t, target, rise=0.25, hold=0.7, base=None):
    """대기 자세 → target → 대기 자세."""
    stand = base or clip_idle(0.0)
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


def clip_lick_nose(t):
    """코 핥기: 앉은 채 혀가 나와 코 위로 말려 올라가 한쪽으로 쓸고 들어간다(두 번)."""
    p = clip_sit(0.0)
    first, second = pulse(t, 0.08, 0.26, 0.46), pulse(t, 0.48, 0.66, 0.88)
    out = max(first, second)
    side = 1.0 if first >= second else -1.0
    p["jaw"] = 15.0 * out
    p["tongue_pos"] = V((0.0, -0.038 * out, 0.006 * out))
    p["tongue_grow"] = 0.55 * out
    p["tongue"] = V((-30.0 * out, 0.0, 14.0 * side * out))
    p["tongue_tip"] = V((-78.0 * out, 0.0, 8.0 * side * out))
    p["neck"].x -= 3.0 * out
    p["head"].x -= 7.0 * out
    p["head"].y += 4.0 * side * out
    p["lidL"] += 0.55 * out
    p["lidR"] += 0.55 * out
    p["earL"].y += 6.0 * out
    p["earR"].y += 6.0 * out
    return p


def clip_pat_react(t):
    p = one_shot(t, pose_pat(), 0.22, 0.74)
    wiggle = pulse(t, 0.2, 0.45, 0.8)
    p["hips"].z += 6 * wave(t, 4.0) * wiggle
    p["tail1"].z += 6 * wave(t, 4.0, 0.1) * wiggle
    p["hips_pos"].z += 0.006 * wave(t, 4.0, 0.25) * wiggle
    p["belly_pos"] = V((0.008 * wave(t, 4.0, -0.15) * wiggle, 0, 0))
    return p


def clip_pet_react(t):
    target = pose_stand()
    target["hips_pos"] = V((0, 0, -0.010))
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
        q["hips_pos"] = V((0.028 * sign, -0.02, -0.012))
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
    wind["hips_pos"] = V((0, 0.03, -0.010))
    wind["neck"] = V((-10, 0, 0))
    wind["head"] = V((-4, 0, 0))
    wind["jaw"] = 38.0
    wind["earL"] = V((-28, 16, 0))
    wind["earR"] = V((-28, 16, 0))
    wind["lidL"] = wind["lidR"] = -0.6
    snap = pose_stand()
    snap["hips_pos"] = V((0, -0.050, -0.014))
    snap["chest"] = V((6, 0, 0))
    snap["neck"] = V((14, 0, 0))
    snap["head"] = V((-12, 0, 8))
    snap["jaw"] = 4.0
    snap["earL"] = V((-28, 16, 0))
    snap["earR"] = V((-28, 16, 0))
    snap["lidL"] = snap["lidR"] = 0.3
    for leg in ("FL", "FR"):
        snap[leg + "_pole"] = V((0, 1, 0.4))
    return seq(t, [(0.0, stand), (0.28, wind), (0.42, snap), (0.62, snap), (1.0, stand)])


def clip_punch(t):
    """냥펀치: 윗몸을 세우며 오른앞발을 머리 위로 들었다가 앞으로 크게 내리친다."""
    stand = clip_idle(0.0)

    def rear(hips, paw, foot, twist, rest):
        q = pose_stand()
        q["hips_pos"] = V((0, 0.020, -0.012))
        q["hips"] = V((hips, 0, 0))
        q["spine"] = V((-4, 0, twist * 0.5))
        q["chest"] = V((6, 0, twist))
        q["neck"] = V((-hips * 0.4, 0, -twist * 0.8))
        q["head"] = V((-hips * 0.4, 0, -twist * 0.6))
        q["earL"] = q["earR"] = V((-22, 16, 0))
        q["lidL"] = q["lidR"] = -0.5
        q["FL"] = V(rest)
        q["FL_foot"] = V((40, 0, 0))
        q["FL_pole"] = V((0.3, 1, 0.2))
        q["FR"] = V(paw)
        q["FR_foot"] = V((foot, 0, 0))
        q["FR_pole"] = V((-0.9, 0.6, -0.2))
        tail_curl(q, (30, 4, -6, -14, -20))
        return q

    wind = rear(-30, (-0.150, -0.390, 0.630), -120, -14, (0.070, -0.320, 0.270))
    strike = rear(-16, (0.000, -0.500, 0.310), -50, 16, (0.070, -0.290, 0.180))
    through = rear(-8, (0.030, -0.420, 0.140), -10, 20, (0.070, -0.280, 0.120))
    return seq(t, [(0.0, stand), (2 / 7, wind), (4 / 7, strike), (5 / 7, through), (1.0, stand)])


# 이름: (함수, 길이 초, 시작·끝 기준). 기준 None = 반복 클립(처음과 끝이 같다),
# "idle"·"sit" = 한 번 재생 클립(그 클립의 첫 자세로 시작해 끝난다)
CLIPS = {
    "idle": (clip_idle, 6.0, None),
    "walk": (clip_walk, 0.6667, None),
    "run": (clip_run, 0.4, None),
    "sit": (clip_sit, 6.0, None),
    "loaf": (clip_loaf, 6.4, None),
    "groom": (clip_groom, 1.6, None),
    "nap": (clip_nap, 8.0, None),
    "meow": (clip_meow, 1.2, "idle"),
    "eat": (clip_eat, 1.2, None),
    "patReact": (clip_pat_react, 1.6, "idle"),
    "petReact": (clip_pet_react, 1.6, "idle"),
    "purr": (clip_purr, 2.0, None),
    "rub": (clip_rub, 2.2, "idle"),
    "followWalk": (clip_follow_walk, 0.6667, None),
    "held": (clip_held, 3.0, None),
    "lapSit": (clip_lap_sit, 3.2, None),
    "hiss": (clip_hiss, 1.2, "idle"),
    "bite": (clip_bite, 0.8, "idle"),
    "wailFollow": (clip_wail_follow, 0.6667, None),
    "hide": (clip_hide, 3.0, None),
    "lickNose": (clip_lick_nose, 2.0, "sit"),
    "bellyUp": (clip_belly_up, 4.0, None),
    "scratch": (clip_scratch, 1.0667, None),
    "peek": (clip_peek, 5.0667, None),
    "lie": (clip_lie, 6.0, None),
    "curl": (clip_curl, 6.0, None),
    "punch": (clip_punch, 0.4667, "idle"),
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
    for name, (fn, seconds, base) in CLIPS.items():
        first, last = solve(fn(0.0)), solve(fn(1.0))
        if base is None:
            gap = pose_gap(first, last)
        else:
            start = solve(CLIPS[base][0](0.0))
            gap = max(pose_gap(first, start), pose_gap(last, start))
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
        print(f"CLIP {name:11s} {clip.seconds:4.2f}s {'loop' if base is None else 'once←' + base:9s} "
              f"stretch {worst_stretch:.3f} low {low[0]:+.3f} {low[1]}")


# ---------- 사진과 실루엣 맞추기 ----------

def match_camera(cam):
    """cam = {"target", "az", "el", "dist", "roll"} → (위치, 오른쪽, 위, 앞). 원근 카메라."""
    target = V(cam["target"])
    pos = target + C._orbit(cam["az"], cam["el"]) * cam["dist"]
    forward = (target - pos).normalized()
    right = forward.cross(Z).normalized()
    up = right.cross(forward)
    roll = Quaternion(forward, math.radians(cam.get("roll", 0.0)))
    return pos, roll @ right, roll @ up, forward


_SOLID_TRIS = {}


def solid_tris(mesh):
    """수염·귀 털처럼 가는 가닥을 뺀 삼각형 목록((T, 3) 꼭짓점 번호)."""
    if mesh.name not in _SOLID_TRIS:
        mesh.data.calc_loop_triangles()
        tris = np.empty(len(mesh.data.loop_triangles) * 3, dtype=np.int32)
        mesh.data.loop_triangles.foreach_get("vertices", tris)
        tris = tris.reshape(-1, 3)
        thin = np.zeros(len(mesh.data.vertices), dtype=bool)
        thin[list(WHISKER_VERTS)] = True
        _SOLID_TRIS[mesh.name] = tris[~thin[tris].any(axis=1)]
    return _SOLID_TRIS[mesh.name]


def silhouette(mesh, cam, size=512):
    """지금 자세의 메시를 cam에서 본 실루엣((size, size) bool). 몸이 화면에 꽉 차게 맞춘다."""
    evaluated = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    co = np.empty(len(evaluated.data.vertices) * 3, dtype=np.float32)
    evaluated.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    tris = solid_tris(mesh)
    pos, right, up, forward = match_camera(cam)
    d = co - np.array(pos, dtype=np.float32)
    depth = d @ np.array(forward, dtype=np.float32)
    xy = np.stack([d @ np.array(right, dtype=np.float32), -(d @ np.array(up, dtype=np.float32))], axis=1)
    xy /= depth[:, None]
    used = xy[np.unique(tris)]
    lo, hi = used.min(axis=0), used.max(axis=0)
    px = (xy - (lo + hi) / 2) * (size * 0.96 / (hi - lo).max()) + size / 2
    mask = np.zeros((size, size), dtype=bool)
    for a, b, c in px[tris]:
        x0, x1 = int(max(min(a[0], b[0], c[0]), 0)), int(min(max(a[0], b[0], c[0]) + 1, size))
        y0, y1 = int(max(min(a[1], b[1], c[1]), 0)), int(min(max(a[1], b[1], c[1]) + 1, size))
        if x1 <= x0 or y1 <= y0:
            continue
        gx = np.arange(x0, x1, dtype=np.float32)[None, :] + 0.5
        gy = np.arange(y0, y1, dtype=np.float32)[:, None] + 0.5
        w0 = (b[0] - a[0]) * (gy - a[1]) - (b[1] - a[1]) * (gx - a[0])
        w1 = (c[0] - b[0]) * (gy - b[1]) - (c[1] - b[1]) * (gx - b[0])
        w2 = (a[0] - c[0]) * (gy - c[1]) - (a[1] - c[1]) * (gx - c[0])
        mask[y0:y1, x0:x1] |= ((w0 >= 0) & (w1 >= 0) & (w2 >= 0)) | ((w0 <= 0) & (w1 <= 0) & (w2 <= 0))
    return mask


def render_from(cam, mesh, path, resolution=900):
    """맞춤 카메라 자리에서 컬러로 한 장 찍는다(몸 전체가 들어오게 초점 거리를 잡는다)."""
    scene = bpy.context.scene
    evaluated = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    pos, right, up, forward = match_camera(cam)
    reach = 0.0
    for v in evaluated.data.vertices:
        d = v.co - pos
        reach = max(reach, abs(d.dot(right)) / d.dot(forward), abs(d.dot(up)) / d.dot(forward))
    camera = scene.camera
    camera.matrix_world = Matrix.Translation(pos) @ Matrix((right, up, -forward)).transposed().to_4x4()
    camera.data.lens = camera.data.sensor_width / (2 * reach * 1.08)
    camera.data.clip_start = 0.01
    scene.render.resolution_x = scene.render.resolution_y = resolution
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def save_mask(path, mask):
    h, w = mask.shape
    image = bpy.data.images.new("mask", w, h)
    rgba = np.repeat(mask[::-1].astype(np.float32).reshape(-1, 1), 4, axis=1)
    rgba[:, 3] = 1.0
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)


def match_pose(shot, values=None):
    """MATCH_SHOTS의 바탕 자세에 "이름.축" 값을 덮어쓴 자세. 축이 없으면 숫자 값."""
    spec = MATCH_SHOTS[shot]
    p = spec["pose"]()
    for key, value in (values if values is not None else spec["set"]).items():
        name, _, axis = key.partition(".")
        if axis:
            setattr(p[name], axis, value)
        else:
            p[name] = value
    return p


# 사진마다: 바탕 자세, 그 위에 덮어쓸 값("이름.축"), 원근 카메라. 값은 좌표 하강 탐색으로 찾아 적어 둔 것이다.
# 탐색은 몸·머리 회전, 발 놓는 자리, 꼬리, 카메라만 움직이고, 바닥을 뚫거나 다리가 늘어나는 자세는 버렸다.
MATCH_SHOTS = {
    "front34": {
        "photo": "seungjil-original.png", "mode": "white", "pose": pose_photo,
        "set": {
            "hips_pos.x": -0.047, "hips_pos.y": -0.097, "spine.y": 3.6, "neck.x": 12.4, "head.x": 13.58,
            "head.z": -6.0, "FL_pole.x": 0.3, "FR.x": -0.086, "HL.x": 0.021, "HR.x": -0.109,
            "HR_pole.x": 0.615, "tail1.z": -24.129,
        },
        "cam": {"target": (0, -0.05, 0.3), "az": -22, "el": -4.0, "dist": 2.2, "roll": 0},
    },
    "backTop": {
        "photo": "seungjil-ref/02-back-topdown-cutout.png", "mode": "alpha", "pose": pose_back,
        "set": {
            "hips_pos.x": 0.043, "hips_pos.y": -0.161, "spine.y": -8.0, "chest.x": 30.0, "neck.x": -20.0,
            "neck.y": 3.6, "neck.z": -30.0, "head.y": 8.0, "head.z": -62.0, "HL.x": 0.158,
            "HL_foot.y": 8.0, "HR.x": -0.098, "HR_pole.x": -0.359, "HR_pole.y": -0.9, "tail1.y": -20.878,
            "tail2.y": 11.992, "tail3.x": 17.985, "tail3.y": 1.96, "tail4.y": -11.183,
        },
        "cam": {"target": (0, 0.0, 0.25), "az": 179.6, "el": 67.3, "dist": 1.486, "roll": -35},
    },
    "lyingFront": {
        "photo": "seungjil-ref/04-lying-front-cutout.png", "mode": "alpha", "pose": pose_lying,
        "set": {
            "hips_pos.y": 0.009, "chest.x": -9.58, "chest.z": 2.42, "neck.x": -36.84, "neck.y": 10.0,
            "neck.z": 16.0, "head.y": 0.0, "head.z": 6.0, "FL.x": 0.24, "FL_foot.x": -11.4,
            "FL_foot.y": -8.8, "FL_foot.z": 38.0, "FL_pole.x": -1.2, "FL_pole.y": 0.6, "FL_pole.z": 0.7,
            "FR_foot.x": -18.0, "FR_pole.x": -1.3, "HL.x": 0.349, "HL.y": 0.455, "HL.z": 0.13,
            "HL_foot.x": 4.8, "HL_foot.y": -2.42, "HL_pole.y": -1.165, "HR.y": 0.367, "HR.z": 0.092,
            "tail2.x": 8.0, "tail3.y": -4.4, "tail4.x": 8.0,
        },
        "cam": {"target": (0.1, -0.2, 0.2), "az": 32.0, "el": 56.0, "dist": 0.891, "roll": 0},
    },
}


# ---------- 치수 ----------

def part_points(mesh, prefixes):
    """지금 자세에서 가장 큰 가중치의 본 이름이 prefixes로 시작하는 꼭짓점 좌표((N, 3))."""
    evaluated = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    names = {g.index: g.name for g in mesh.vertex_groups}
    out = []
    for v in evaluated.data.vertices:
        if v.index in WHISKER_VERTS:
            continue
        if names[max(v.groups, key=lambda g: g.weight).group].startswith(prefixes):
            out.append(tuple(v.co))
    return np.array(out)


def measure(arm, mesh):
    """비율 명세(`seungjil-proportions.md`)의 새 모델 열과 glb 치수를 찍는다. 단위는 머리 폭."""
    head = np.array([tuple(v - HEAD_C) for spec in HEAD_RINGS for v in head_ring(spec)])
    w = 2 * head[:, 0].max()
    top = head[:, 2].max()
    height = top - (hl(0, 0, HEAD_CHIN) - HEAD_C).z
    eye = eye_frame()["origin"] - HEAD_C
    ear_bi, ear_bo, ear_tip = (hl(x, 0, z) - HEAD_C for x, z in (EAR_BI, EAR_BO, EAR_TIP))
    nose_z = (hl(0, 0, -0.052) - HEAD_C).z
    apply_pose(arm, rest_pose())
    torso = part_points(mesh, ("Hips", "Spine", "Chest", "Belly"))
    body = part_points(mesh, ("Hips", "Spine", "Chest", "Belly", "Front", "Hind", "Neck", "Head", "Jaw", "Ear"))
    everything = part_points(mesh, ("",))
    chest_low = torso[(np.abs(torso[:, 1] + 0.185) < 0.035) & (np.abs(torso[:, 0]) < 0.06)][:, 2].min()
    neck_base_y = TORSO[8][0]
    length = torso[:, 1].max() - neck_base_y
    belly_w = 2 * np.abs(torso[:, 0]).max()
    apply_pose(arm, pose_sit())
    seated = part_points(mesh, ("Hips", "Spine", "Belly", "Hind"))
    seated_all = part_points(mesh, ("",))
    apply_pose(arm, rest_pose())
    rows = [
        ("앉았을 때 엉덩이·허벅지 폭", 2 * np.abs(seated[:, 0]).max()),
        ("어깨 폭", 2 * (FRONT_X + FRONT_LEG[1][1])),
        ("선 자세 몸통 폭(배)", belly_w),
        ("몸 길이(엉덩이 끝 → 목 밑동)", length),
        ("등 높이(선 자세)", torso[:, 2].max()),
        ("앞다리 보이는 길이", chest_low),
        ("앞다리 굵기", 2 * FRONT_LEG[4][1]),
        ("앞발 폭", 2 * FRONT_LEG[7][1]),
        ("뒷다리(무릎 아래) 길이", (KNEE - HOCK).length + HOCK.z),
        ("뒷발 굵기", 2 * HIND_LEG[7][1]),
        ("귀 끝 간격", 2 * ear_tip.x),
        ("귀 끝 높이(정수리 위로)", ear_tip.z - top),
        ("귀 안쪽 밑동 사이 간격", 2 * ear_bi.x),
        ("귀 길이(밑동 가운데 → 끝)", (ear_tip - (ear_bi + ear_bo) / 2).length),
        ("귀 밑동 폭", (ear_bo - ear_bi).length),
        ("꼬리 굵기", 2 * TAIL_RADII[2]),
        ("꼬리 길이", TAIL_SEG * TAIL_N),
        ("눈 폭", 2 * EYE_HALF_W),
        ("눈 중심 간격", 2 * eye.x),
        ("뜬 눈 높이(반쯤 감김)", (0.5 + LID_REST_T) * EYE_H),
        ("코 폭", 2 * 0.021 * HEAD_SX * HEAD_K),
        ("주둥이 폭(앞면)", 2 * 0.043 * HEAD_SX * HEAD_K),
        ("앉은 키(귀 끝 → 바닥)", seated_all[:, 2].max()),
    ]
    print(f"MEASURE 머리 폭 {w:.3f}m, 머리 높이 {height:.3f}m")
    for label, value in rows:
        print(f"MEASURE {label}: {value / w:.2f} ({value:.3f}m)")
    print(f"MEASURE 몸 길이 ÷ 몸 폭: {length / belly_w:.2f}")
    print(f"MEASURE 배 아래 틈 ÷ 등 높이: {torso[:, 2].min() / torso[:, 2].max():.2f}")
    print(f"MEASURE 머리 높이 ÷ 폭: {height / w:.2f}")
    print(f"MEASURE 눈 높이 위치: {(top - eye.z) / height:.2f}, 코 중심 높이 위치: {(top - nose_z) / height:.2f}")
    lo, hi = everything.min(axis=0), everything.max(axis=0)
    blo, bhi = body.min(axis=0), body.max(axis=0)
    print(f"SIZE 선 자세(수염 제외): 좌우 {lo[0]:+.3f}~{hi[0]:+.3f}, 앞뒤(앞이 -y) {lo[1]:+.3f}~{hi[1]:+.3f}, "
          f"높이 {lo[2]:+.3f}~{hi[2]:+.3f}; 꼬리 빼고 길이 {bhi[1] - blo[1]:.3f}, 폭 {bhi[0] - blo[0]:.3f}, "
          f"등 높이 {torso[:, 2].max():.3f}, 귀 끝 {bhi[2]:.3f}")
    for name in ("sit", "loaf", "nap", "lapSit", "held", "bellyUp", "hide"):
        apply_pose(arm, CLIPS[name][0](0.0))
        pts = part_points(mesh, ("",))
        lo, hi = pts.min(axis=0), pts.max(axis=0)
        print(f"SIZE {name}: 좌우 {lo[0]:+.3f}~{hi[0]:+.3f}, 앞뒤 {lo[1]:+.3f}~{hi[1]:+.3f}, 높이 {lo[2]:+.3f}~{hi[2]:+.3f}")
    apply_pose(arm, CLIPS["held"][0](0.0))
    rump = part_points(mesh, ("Hips", "Spine", "Belly"))
    paws = part_points(mesh, ("FrontPaw",))
    print(f"SIZE held 받침: 엉덩이 아랫면 높이 {rump[:, 2].min():+.3f}(앞뒤 {rump[:, 1].min():+.3f}~{rump[:, 1].max():+.3f}), "
          f"앞발 아랫면 높이 {paws[:, 2].min():+.3f}(앞뒤 {paws[:, 1].min():+.3f}~{paws[:, 1].max():+.3f})")
    apply_pose(arm, rest_pose())


# ---------- 렌더 ----------

def clip_frame(name, t):
    frames = bpy.data.actions[name].frame_range[1]
    return round(t * frames / CLIP_STEP) * CLIP_STEP


# 클립마다 대표 장면: (시각 0~1, 바라볼 점, 담을 높이, 방위각, 고도)
POSE_SHOTS = {
    "idle": (0.50, (0, -0.03, 0.30), 1.05, 40, 10),
    "walk": (0.25, (0, -0.03, 0.30), 1.05, 60, 8),
    "run": (0.38, (0, -0.03, 0.30), 1.15, 90, 4),
    "sit": (0.0, (0, -0.02, 0.34), 1.00, 35, 10),
    "loaf": (0.0, (0, -0.03, 0.22), 0.90, 35, 14),
    "groom": (0.38, (0, -0.02, 0.34), 1.00, 35, 10),
    "nap": (0.5, (0, -0.03, 0.20), 0.90, 35, 18),
    "meow": (0.4, (0, -0.03, 0.32), 1.05, 40, 8),
    "eat": (0.5, (0, -0.05, 0.28), 1.05, 55, 8),
    "patReact": (0.45, (0, -0.03, 0.34), 1.15, 70, 6),
    "petReact": (0.45, (0, -0.03, 0.32), 1.05, 40, 8),
    "purr": (0.12, (0, -0.03, 0.32), 1.05, 40, 8),
    "rub": (0.3, (0, -0.03, 0.32), 1.10, 25, 8),
    "followWalk": (0.25, (0, -0.03, 0.34), 1.15, 60, 8),
    "held": (0.0, (0, -0.10, 0.36), 1.25, 50, 6),
    "lapSit": (0.5, (0, -0.05, 0.22), 0.95, 35, 14),
    "hiss": (0.4, (0, -0.03, 0.32), 1.10, 40, 8),
    "bite": (0.45, (0, -0.06, 0.30), 1.05, 55, 8),
    "wailFollow": (0.16, (0, -0.03, 0.34), 1.10, 40, 8),
    "hide": (0.0, (0, -0.03, 0.20), 0.90, 30, 12),
    "lickNose": (0.26, (0, -0.02, 0.34), 1.00, 20, 8),
    "bellyUp": (0.25, (0, 0.0, 0.22), 1.10, 35, 40),
    "scratch": (0.30, (0, -0.02, 0.45), 1.25, 60, 8),
    "peek": (0.10, (0, -0.05, 0.24), 0.95, 20, 25),
    "lie": (0.0, (0, -0.03, 0.20), 1.05, 20, 25),
    "curl": (0.5, (0, -0.03, 0.18), 1.05, 20, 25),
    "punch": (0.29, (0, -0.10, 0.36), 1.25, 60, 8),
}


def set_floor(color, strength=1.0):
    """렌더 바닥을 단색으로 바꾼다(게임 바닥 위에서 어떻게 보이는지 볼 때)."""
    bsdf = next(n for n in bpy.data.materials["RenderFloor"].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
    bsdf.inputs["Emission Strength"].default_value = strength


def ffmpeg_join(inputs, graph, out):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print(f"SKIP {os.path.basename(out)} (ffmpeg 없음)")
        return False
    command = [ffmpeg, "-y", "-loglevel", "error"]
    for path in inputs:
        command += ["-i", path]
    subprocess.run(command + ["-filter_complex", graph, "-map", "[o]", "-frames:v", "1", out], check=True)
    return True


def render_all(arm, mesh, out_dir, sheet_dir=None):
    os.makedirs(out_dir, exist_ok=True)
    tmp = bpy.app.tempdir
    C.setup_render()
    look = (0, -0.03, 0.30)
    apply_pose(arm, pose_stand())
    C.render_views(out_dir, "seungjil", look, 1.10, resolution=(640, 640))
    C.render_view(os.path.join(out_dir, "seungjil-back.png"), look, 1.10, 180, 8, resolution=(640, 640))
    C.render_view(os.path.join(out_dir, "seungjil-top.png"), (0, 0.02, 0.30), 1.20, 0, 89, resolution=(640, 640))
    C.render_view(os.path.join(out_dir, "seungjil-face.png"), tuple(HEAD_C + V((0, 0, 0.02))), 0.40, 0, 6,
                  resolution=(640, 640))
    # 궁디팡팡 시점: 엉덩이가 화면을 향하고 살짝 위에서
    C.render_view(os.path.join(out_dir, "seungjil-rump.png"), (0, 0.05, 0.28), 0.95, 180, 24, resolution=(640, 640))
    C.show_clip(arm, "patReact", clip_frame("patReact", 0.45))
    C.render_view(os.path.join(out_dir, "seungjil-rump-pat.png"), (0, 0.05, 0.30), 0.95, 200, 24,
                  resolution=(640, 640))
    apply_pose(arm, match_pose("front34"))
    render_from(MATCH_SHOTS["front34"]["cam"], mesh, os.path.join(out_dir, "seungjil-pose-photo.png"), 640)
    head = solve(match_pose("front34"))["_pos"]["Head"]
    C.render_view(os.path.join(tmp, "photo-face.png"), (head.x - 0.01, head.y - 0.05, head.z + 0.012), 0.36, -16, 4,
                  resolution=(500, 500))
    for clip, (t, target, size, az, el) in POSE_SHOTS.items():
        C.show_clip(arm, clip, clip_frame(clip, t))
        C.render_view(os.path.join(out_dir, f"seungjil-pose-{clip}.png"), target, size, az, el,
                      resolution=(400, 400))
    # 걷기·달리기는 한 바퀴를 넷으로 나눠 나란히
    for clip in ("walk", "run"):
        frames = []
        for i in range(4):
            C.show_clip(arm, clip, clip_frame(clip, i / 4))
            frames.append(C.render_view(os.path.join(tmp, f"{clip}-{i}.png"), look, 1.10, 90, 6,
                                        resolution=(400, 400)))
        ffmpeg_join(frames, "[0][1][2][3]hstack=inputs=4,format=rgb24[o]",
                    os.path.join(out_dir, f"seungjil-cycle-{clip}.png"))
    game_size(arm, out_dir, tmp)
    if sheet_dir:
        # 점검용: 모든 클립을 네 시점씩 작게 찍는다(저장소에는 남기지 않는다)
        os.makedirs(sheet_dir, exist_ok=True)
        for name in CLIPS:
            for i, t in enumerate((0.0, 0.25, 0.5, 0.75)):
                C.show_clip(arm, name, clip_frame(name, t))
                C.render_view(os.path.join(sheet_dir, f"{name}-{i}.png"), (0, -0.02, 0.32), 1.30, 55, 12,
                              resolution=(320, 320))
    C.show_clip(arm, None, 0)
    compose_vs_photo(out_dir, tmp)


def game_size(arm, out_dir, tmp):
    """게임 크기 점검: 고양이 세로 40·60·80픽셀을 아스팔트색·잔디색 바닥 위에서(3배로 키워 붙인다)."""
    floors = {"asphalt": C.srgb("#3a3d44"), "grass": C.srgb("#74c157")}
    shots = [("stand", lambda: apply_pose(arm, pose_stand()), 0.62, 150, 38),
             ("sit", lambda: apply_pose(arm, pose_sit()), 0.70, 30, 38)]
    rows = []
    for floor, color in floors.items():
        set_floor(color)
        tiles = []
        for name, pose, tall, az, el in shots:
            pose()
            for px in (40, 60, 80):
                side = 120
                tiles.append(C.render_view(os.path.join(tmp, f"gs-{floor}-{name}-{px}.png"), (0, 0.0, 0.26),
                                           tall * side / px, az, el, resolution=(side, side)))
        row = os.path.join(tmp, f"gs-{floor}.png")
        ffmpeg_join(tiles, "".join(f"[{i}]" for i in range(len(tiles))) + f"hstack=inputs={len(tiles)}[o]", row)
        rows.append(row)
    set_floor((0.86, 0.88, 0.9), 0.75)
    ffmpeg_join(rows, "[0][1]vstack,scale=iw*3:ih*3:flags=neighbor,format=rgb24[o]",
                os.path.join(out_dir, "seungjil-game-size.png"))


def compose_vs_photo(out_dir, tmp):
    """원본 사진 | 같은 자세 렌더 | 얼굴 확대(사진 위, 렌더 아래)를 한 장으로 붙인다."""
    repo = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    photo = os.path.join(repo, "assets", "images", "seungjil-original.png")
    if not os.path.exists(photo):
        print("SKIP seungjil-vs-photo.png (원본 사진 없음)")
        return
    graph = ("[0]crop=1160:1760:40:420,scale=-2:700[a];[1]crop=416:608:112:16,scale=-2:700[b];"
             "[0]crop=760:760:390:420,scale=350:350[c];[2]scale=350:350[d];"
             "[c][d]vstack[e];[a][b][e]hstack=inputs=3,format=rgb24[o]")
    ffmpeg_join([photo, os.path.join(out_dir, "seungjil-pose-photo.png"), os.path.join(tmp, "photo-face.png")],
                graph, os.path.join(out_dir, "seungjil-vs-photo.png"))


def write_silhouettes(arm, mesh, out_dir):
    """사진 세 장과 같은 자세·카메라의 실루엣과, 비교 시트용 컬러 렌더를 out_dir에 쓴다."""
    os.makedirs(out_dir, exist_ok=True)
    for shot, spec in MATCH_SHOTS.items():
        apply_pose(arm, match_pose(shot))
        save_mask(os.path.join(out_dir, f"{shot}.png"), silhouette(mesh, spec["cam"], 768))
        render_from(spec["cam"], mesh, os.path.join(out_dir, f"{shot}-render.png"))
    # 사진 01(코 핥기)·03(배 보이기)는 실루엣을 재지 않고 같은 자세 렌더만 둔다
    for name, clip, t, target, size, az, el in (("lickNose", "lickNose", 0.26, None, 0.42, 4, 10),
                                                ("bellyUp", "bellyUp", 0.25, (0, 0.0, 0.18), 1.15, 120, 62)):
        C.show_clip(arm, clip, clip_frame(clip, t))
        if target is None:
            head = solve(CLIPS[clip][0](t))["_pos"]["Head"]
            target = (head.x, head.y - 0.04, head.z + 0.01)
        C.render_view(os.path.join(out_dir, f"{name}-render.png"), target, size, az, el, resolution=(900, 900))
    C.show_clip(arm, None, 0)


def main():
    args = C.parse_args({"--sheets": {"default": None}, "--silhouettes": {"default": None}})
    C.reset_scene()
    arm, mesh = build_model()
    print("TRIS", C.tri_count([mesh]))
    make_clips(arm, mesh)
    measure(arm, mesh)
    if args.renders:
        render_all(arm, mesh, args.renders, args.sheets)
    if args.silhouettes:
        if not args.renders:
            C.setup_render()
        write_silhouettes(arm, mesh, args.silhouettes)
    C.export_glb(args.out, [arm], frame_step=CLIP_STEP)


if __name__ == "__main__":
    main()
