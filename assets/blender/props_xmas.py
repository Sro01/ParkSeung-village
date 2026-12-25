"""크리스마스 마을(이벤트 맵 xmas) 소품을 처음부터 만든다.

    blender -b -P assets/blender/props_xmas.py -- \
        --out apps/client/public/models/props-xmas.glb --renders assets/blender/renders

노드·원점·앞면 규칙은 props.py와 같고, 빛나는 자식이 둘 더 있다(둘 다 버텍스 컬러가 화면 색).
`<kind>_glow` = 계속 켜진 빛, `<kind>_twinkle` = 반짝이는 전구(알파 = 전구마다 다른 위상 0~1).
"""

import math
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import common as C  # noqa: E402
import props as P  # noqa: E402

V = Vector
TAU = 2 * math.pi
GOLDEN = 0.618034

P.COL.update({
    "snow": "#f1f6ff", "snow_shade": "#d5e2f3", "ice": "#c4e3f7",
    "fir": "#267a50", "fir_light": "#349563", "fir_dark": "#1b5a3d",
    "xred": "#e22f3a", "xred_dark": "#b51f2b", "xgreen": "#259a57", "xgold": "#ffc83d",
    "log": "#9c6540", "log_light": "#b87c4e", "log_dark": "#6e4630", "cut": "#dcb27c",
    "warm": "#ffd27a", "cream": "#fff1d6", "coal": "#26262c", "cocoa": "#5a2f1b",
})
WARM = "#ffd27a"  # 아치·창틀·가로등 전구. 머리 위 줄과 나무는 BULBS로 섞는다
BULBS = ["#ffd56b", "#ff5a4d", "#58d68d", "#5ab8ff", "#ff8be0"]


def tetra(loc, r, turn):
    """삼각형 4개짜리 전구의 (꼭짓점, 면). 세로 모서리와 가로 모서리를 엇걸어 어느 쪽에서도 마름모에 가깝게 보인다."""
    c, s = math.cos(turn), math.sin(turn)
    x, y, z = loc
    vs = [(x + r * (u * c - v * s), y + r * (u * s + v * c), z + r * w)
          for u, v, w in ((0, -0.4, 1.25), (0, -0.4, -1.25), (1, 0.4, 0), (-1, 0.4, 0))]
    return vs, [(0, 1, 2), (0, 3, 1), (0, 2, 3), (1, 3, 2)]


class XKind(P.Kind):
    def __init__(self, name, mats):
        super().__init__(name, mats)
        self.twinkle = P.Part()
        self._bulbs = 0

    def spark(self, loc, r=0.07, color=WARM):
        """작은 사면체 전구(삼각형 4개). 가까이서 볼 일이 적은 곳에 쓴다."""
        self._bulbs += 1
        self.twinkle.alpha = (self._bulbs * GOLDEN) % 1.0
        self.twinkle.poly(*tetra(loc, r, self._bulbs * 2.4), color or BULBS[self._bulbs % len(BULBS)])

    def spark_line(self, a, b, n, r=0.07, color=WARM):
        a, b = V(a), V(b)
        for i in range(n):
            self.spark(a.lerp(b, (i + 0.5) / n), r, color)

    def finish(self):
        for suffix in ("body", "glow", "twinkle"):
            part = getattr(self, suffix)
            if part.bm.faces:
                part.to_object(f"{self.name}_{suffix}", self.mats[suffix], self.node)
            else:
                part.bm.free()
        return self.node


# ---------- 공용 조각 ----------

def rng(i, salt=0):
    """자리마다 정해진 0~1 값."""
    v = math.sin(i * 127.1 + salt * 311.7) * 43758.5453
    return v - math.floor(v)


def ring(r, z, seg, phase=0.0):
    return [V((r * math.cos(TAU * i / seg + phase), r * math.sin(TAU * i / seg + phase), z)) for i in range(seg)]


def tier(p, r, z, h, r_top, seg, green, salt, snow=0.62, under=True, top=True):
    """침엽수 한 층: 가지 끝이 들쭉날쭉한 원뿔 + 위를 덮은 눈. 전구를 매달 수 있게 옆면의 아래·위 고리를 돌려준다."""
    base = ring(1, 0, seg, rng(salt) * TAU)
    lower = [V((b.x * k, b.y * k, z + dz)) for i, b in enumerate(base)
             for k, dz in [(r, 0.0) if i % 2 == 0 else (r * 0.8, h * 0.13)]]
    upper = [V((b.x * r_top, b.y * r_top, z + h)) for b in base]
    vs = lower + upper + [V((0, 0, z + h * 0.22))]
    fs = [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)]
    p.poly(vs, fs, green)
    if under:
        p.poly(vs, [((i + 1) % seg, i, 2 * seg) for i in range(seg)], "fir_dark")
    cap_low, cap_up = [], []
    for i in range(seg):
        t = 1 - snow * (0.75 + 0.5 * rng(i, salt)) if i % 2 else 1 - snow * 1.18
        q = lower[i].lerp(upper[i], max(0.12, t))
        out = V((q.x, q.y, 0)).normalized()
        cap_low.append(q + out * 0.035 + V((0, 0, 0.03)))
        cap_up.append(upper[i] + out * 0.05 + V((0, 0, 0.05)))
    p.poly(cap_low + cap_up, fs + ([tuple(range(seg, 2 * seg))] if top else []), "snow")
    return lower, upper


def on_tier(rings, turn, f, lift):
    """층 옆면 위의 점: turn = 둘레 0~1, f = 아래에서 위로 0~1, lift = 바깥으로 띄우는 거리."""
    lower, upper = rings
    n = len(lower)
    at = (turn % 1.0) * n
    i, t = int(at) % n, at % 1.0
    q = lower[i].lerp(lower[(i + 1) % n], t).lerp(upper[i].lerp(upper[(i + 1) % n], t), f)
    return q + V((q.x, q.y, 0)).normalized() * lift


def snow_cap(p, w, d, loc, h=0.12):
    p.box((w, d, h), (loc[0], loc[1], loc[2] + h / 2), "snow", taper=(0.88, 0.82))


def gift(p, x, y, z, size, color, ribbon, rot=0.0):
    sx, sy, sz = size
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    p.box(size, (x, y, z + sz / 2), color, rot=(0, 0, rot))
    p.box((sx + 0.03, sy * 0.2, sz + 0.03), (x, y, z + sz / 2), ribbon, rot=(0, 0, rot))
    p.box((sx * 0.2, sy + 0.03, sz + 0.03), (x, y, z + sz / 2), ribbon, rot=(0, 0, rot))
    for side in (-1, 1):
        o = side * min(sx, 0.7) * 0.17
        p.box((min(sx, 0.7) * 0.34, 0.09, 0.13), (x + o * c, y + o * s, z + sz + 0.08), ribbon,
              rot=(0, side * -28, rot))


def icicle(p, x, y, z, length):
    p.cyl(0.045, length, (x, y, z), "ice", seg=4, r2=0.0, rot=(180, 0, 0), smooth=False)


def wire(p, points, r=0.02, color="coal"):
    """삼각 단면 전선."""
    pts = [V(q) for q in points]
    for a, b in zip(pts, pts[1:]):
        d = (b - a).normalized()
        side = d.cross(V((0, 0, 1)))
        side = side.normalized() if side.length > 1e-4 else V((1, 0, 0))
        up = side.cross(d)
        tri = [side * r - up * r * 0.6, up * r, side * -r - up * r * 0.6]
        p.poly([a + t for t in tri] + [b + t for t in tri], [(i, i + 3, (i + 1) % 3 + 3, (i + 1) % 3) for i in range(3)], color)


def star(p, center, r, color="#ffe066", thick=0.16):
    cx, cy, cz = center
    rim = [V((cx + (r if i % 2 == 0 else r * 0.45) * math.sin(TAU * i / 10), cy,
              cz + (r if i % 2 == 0 else r * 0.45) * math.cos(TAU * i / 10))) for i in range(10)]
    vs = rim + [V((cx, cy - thick, cz)), V((cx, cy + thick, cz))]
    fs = [(i, 10, (i + 1) % 10) for i in range(10)] + [((i + 1) % 10, 11, i) for i in range(10)]
    p.poly(vs, fs, lambda f: color if f.normal.x + f.normal.z > 0 else "#ffc93c")


def stripes(p, x, y, z0, z1, r, n, colors=("snow", "xred"), seg=8):
    h = (z1 - z0) / n
    for i in range(n):
        p.cyl(r, h, (x, y, z0 + h * i), colors[i % 2], seg=seg, caps=False)


def wreath(p, x, y, z, r, bow=True):
    for i in range(8):
        a = TAU * i / 8
        p.box((r * 0.95, 0.1, r * 0.5), (x + r * math.cos(a), y, z + r * math.sin(a)),
              "fir_light" if i % 2 else "fir", rot=(0, -math.degrees(a) + 90, 0))
    if bow:
        for s in (-1, 1):
            p.box((r * 0.6, 0.08, r * 0.35), (x + s * r * 0.3, y - 0.07, z - r), "xred", rot=(0, s * 24, 0))


# ---------- 트리 광장 ----------

def build_xmas_tree(k):
    p = k.body
    p.cyl(0.42, 1.6, (0, 0, 0), "log_dark", seg=8)
    p.cyl(2.2, 0.22, (0, 0, 0), "snow", seg=14, r2=1.7, smooth=False)
    tiers = [(3.35, 1.15, 2.35, 1.5), (2.85, 2.65, 2.15, 1.2), (2.3, 4.1, 1.95, 0.9),
             (1.75, 5.45, 1.75, 0.6), (1.2, 6.7, 1.5, 0.3), (0.72, 7.8, 1.25, 0.06)]
    for t, (r, z, h, top) in enumerate(tiers):
        rings = tier(p, r, z, h, top, 18, "fir" if t % 2 else "fir_light", t + 3, snow=0.5, top=False)
        # 가지 끝을 따라 도는 전구 줄과 눈 바로 아래 한 줄
        for n, f in ((round(r * 11), 0.04), (round(r * 9), 0.2), (round(r * 7), 0.38)):
            for i in range(n):
                k.spark(on_tier(rings, (i + 0.5 * (t % 2)) / n + f, f, 0.08), 0.095, None)
        m = max(4, round(r * 3))
        for i in range(m):
            p.sphere(0.17, on_tier(rings, (i + 0.25 + 0.5 * (t % 2)) / m, 0.19, 0.08),
                     ["xred", "xgold", "#4aa3e8", "#f3f0ff"][(i + t) % 4], subdiv=1, smooth=True)
    k.twinkle.alpha = 0.0
    star(k.twinkle, (0, 0, 9.3), 0.7)  # 전구와 한 메시에 두어 드로우콜을 아낀다
    boxes = [(-1.9, -1.9, 1.0, 0.8, "xred", "xgold", 12), (-0.75, -2.35, 0.75, 0.55, "#4aa3e8", "snow", -8),
             (0.45, -2.2, 0.95, 0.95, "xgreen", "xred", 6), (1.75, -2.0, 0.8, 0.6, "xgold", "xred", -18),
             (2.3, -0.8, 0.8, 0.75, "#9c6ade", "xgold", 80), (2.2, 0.8, 0.9, 0.6, "xred", "snow", 95),
             (-2.35, -0.4, 0.75, 0.6, "snow", "xgreen", 88), (-2.2, 1.0, 0.95, 0.8, "xgold", "xgreen", 100),
             (-0.9, 2.2, 0.9, 0.7, "xgreen", "xgold", 5), (0.8, 2.25, 0.8, 0.9, "#4aa3e8", "xgold", -10)]
    for x, y, w, h, color, ribbon, rot in boxes:
        gift(p, x, y, 0, (w, w * 0.85, h), color, ribbon, rot)


def build_gift_pile(k):
    p = k.body
    gift(p, -0.5, 0.02, 0, (0.85, 0.8, 0.65), "xgreen", "xgold", 4)
    gift(p, 0.42, 0.05, 0, (0.8, 0.75, 0.5), "xred", "snow", -6)
    gift(p, -0.42, 0.05, 0.65, (0.5, 0.5, 0.38), "#4aa3e8", "snow", 24)
    gift(p, 0.45, 0.02, 0.5, (0.55, 0.5, 0.4), "xgold", "xred", 14)


def build_santa_sled(k):
    p = k.body
    for x in (-0.72, 0.72):
        path = [(x, 2.1, 0.08), (x, -1.4, 0.08), (x, -1.95, 0.22), (x, -2.22, 0.55), (x, -2.1, 0.88), (x, -1.85, 0.95)]
        for a, b in zip(path, path[1:]):
            p.beam(a, b, 0.09, "xgold", depth=0.12)
        for y in (-1.0, 0.3, 1.5):
            p.beam((x, y, 0.1), (x * 0.86, y, 0.5), 0.08, "xgold")
        # 옆판: 뒤가 높고 가운데가 낮은 곡선
        side = [(-1.75, 0.5), (1.95, 0.5), (2.1, 1.65), (1.5, 1.5), (0.5, 1.02), (-0.7, 0.98), (-1.5, 1.35), (-1.95, 1.3)]
        s = 1 if x > 0 else -1
        rings = [[V((s * w, y, z)) for y, z in side] for w in (0.72, 0.84)]
        verts, faces = C.loft(rings)
        p.poly(verts, faces if s > 0 else [tuple(reversed(f)) for f in faces], "xred")
        for a, b in zip(side[2:], side[3:]):
            p.beam((s * 0.78, a[0], a[1] + 0.03), (s * 0.78, b[0], b[1] + 0.03), 0.16, "xgold", depth=0.09)
    p.box((1.5, 3.7, 0.12), (0, 0.1, 0.52), "log_dark")
    p.box((1.5, 0.12, 0.85), (0, -1.78, 0.9), "xred_dark", rot=(14, 0, 0))
    p.box((1.5, 0.12, 1.2), (0, 2.0, 1.1), "xred_dark", rot=(-7, 0, 0))
    p.box((1.44, 0.7, 0.3), (0, -0.55, 0.75), "cream", bevel=0.05)
    p.sphere(0.72, (0, 1.05, 1.15), "#a8402f", subdiv=2, scale=(1, 0.95, 1.0))
    p.cyl(0.24, 0.3, (0, 1.05, 1.75), "#a8402f", seg=8, r2=0.42)
    p.cyl(0.27, 0.1, (0, 1.05, 1.74), "xgold", seg=8)
    gift(p, -0.3, 0.2, 0.58, (0.55, 0.5, 0.5), "xgreen", "xgold", 10)
    gift(p, 0.35, 0.18, 0.58, (0.5, 0.5, 0.65), "#4aa3e8", "snow", -12)
    gift(p, 0.05, 1.05, 1.98, (0.3, 0.3, 0.12), "xgold", "xred", 20)


def build_candy_cane(k):
    p = k.body
    pts = [V((-0.18, 0, z)) for z in (0, 0.27, 0.54, 0.81, 1.08, 1.35, 1.62, 1.89)]
    pts += [V((0.09 - 0.27 * math.cos(math.pi * i / 6), 0, 1.89 + 0.27 * math.sin(math.pi * i / 6))) for i in range(1, 7)]
    pts.append(V((0.36, 0, 1.72)))
    seg = 7
    rings = []
    for i, q in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        out = V((d.z, 0, -d.x))
        rings.append([q + (out * math.cos(TAU * j / seg) + V((0, 1, 0)) * math.sin(TAU * j / seg)) * 0.115
                      for j in range(seg)])
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        p.poly(a + b, [(j, (j + 1) % seg, seg + (j + 1) % seg, seg + j) for j in range(seg)],
               "xred" if i % 2 else "snow", smooth=True)
    p.poly(rings[-1], [tuple(range(seg))], "snow")
    p.cyl(0.34, 0.16, (-0.1, 0, 0), "snow", seg=8, r2=0.2, smooth=False)
    for s in (-1, 1):
        p.box((0.24, 0.1, 0.16), (-0.18 + s * 0.13, -0.13, 1.5), "xgreen", rot=(0, s * 25, 0))


def light_pole(p, x, y, h, seg=5):
    p.box((0.4, 0.4, 0.2), (x, y, 0.1), "snow", taper=0.7)
    p.cyl(0.075, h - 0.05, (x, y, 0.05), "log_dark", seg=seg, caps=False)
    snow_cap(p, 0.26, 0.26, (x, y, h - 0.02), 0.12)


def build_light_string(k):
    """전구가 카메라 높이(2~4m)보다 위에 걸리게 해 화면 앞을 가리지 않는다."""
    for x in (-3.5, 3.5):
        light_pole(k.body, x, 0, 4.88)

    def sag(x):
        return 4.24 + 0.5 * (x / 3.5) ** 2
    wire(k.body, [(x, 0, sag(x)) for x in [-3.5 + 7 * i / 8 for i in range(9)]])
    for i in range(28):
        x = -3.5 + 7 * (i + 0.5) / 28
        k.spark((x, 0, sag(x) - 0.12), 0.08, None)


def build_light_canopy(k):
    """트리 꼭대기에서 기둥 셋으로 늘어지는 전구 줄. 트리 중심은 원점에서 뒤(+Y)로 5m."""
    for deg in (-15, 15, 45):
        a = math.radians(deg)
        out = V((math.sin(a), -math.cos(a), 0))
        tree = V((0, 5, 0))
        pole = tree + out * 8.7
        light_pole(k.body, pole.x, pole.y, 5.2)
        start, end = tree + out * 0.5 + V((0, 0, 8.45)), pole + V((0, 0, 5.0))

        def line(t):
            return start.lerp(end, t) - V((0, 0, 2.2 * t * (1 - t)))
        wire(k.body, [line(i / 9) for i in range(10)])
        n = 40
        for i in range(n):
            k.spark(line((i + 0.5) / n) - V((0, 0, 0.13)), 0.09, None)


def build_light_arch(k):
    p = k.body
    pts = [V((-2.5, 0, 0)), V((-2.5, 0, 1.45)), V((-2.5, 0, 2.9))]
    pts += [V((-2.5 * math.cos(math.pi * i / 14), 0, 2.9 + 2.5 * math.sin(math.pi * i / 14))) for i in range(1, 14)]
    pts += [V((2.5, 0, 2.9)), V((2.5, 0, 1.45)), V((2.5, 0, 0))]
    for a, b in zip(pts, pts[1:]):
        p.beam(a, b, 0.09, "xgreen")
    for x in (-2.5, 2.5):
        p.cyl(0.32, 0.22, (x, 0, 0), "snow", seg=7, r2=0.2, smooth=False)
    total = 0.0
    step = 0.25
    for a, b in zip(pts, pts[1:]):
        d = (b - a).length
        while total < d:
            q = a.lerp(b, total / d)
            for y in (-0.09, 0.09):
                k.spark(q + V((0, y, 0)), 0.08)
            total += step
        total -= d
    star(k.glow, (0, 0, 5.62), 0.3, thick=0.09)


def light_tube(k, points, sparks=0.42, r=0.035):
    """빛나는 관으로 그린 선 + 그 위의 반짝이."""
    pts = [V(q) for q in points]
    for a, b in zip(pts, pts[1:]):
        k.glow.beam(a, b, r * 2, "#ffc65c")
        n = max(1, round((b - a).length / sparks))
        k.spark_line(a, b, n, 0.075, "#fff3cf")


def build_light_deer(k):
    """전구 사슴: 옆모습 두 장을 등뼈로 이은 뼈대."""
    k.body.box((0.9, 1.9, 0.08), (0, 0, 0.04), "snow", taper=0.9)
    for s in (-1, 1):
        x = 0.17 * s
        light_tube(k, [(x, -0.45, 0.05), (x, -0.42, 0.62), (x, -0.5, 1.12), (x, 0.5, 1.08), (x, 0.58, 0.6), (x, 0.55, 0.05)])
        light_tube(k, [(x, -0.42, 0.62), (x, 0.1, 0.72), (x, 0.58, 0.6)], sparks=0.6)
        light_tube(k, [(x, -0.5, 1.12), (x * 0.6, -0.72, 1.58), (x * 0.5, -1.0, 1.45)])
        light_tube(k, [(x * 0.6, -0.68, 1.58), (s * 0.24, -0.6, 1.9), (s * 0.36, -0.7, 2.15)], sparks=0.3)
        light_tube(k, [(s * 0.24, -0.6, 1.9), (s * 0.4, -0.42, 2.0)], sparks=0.3)
    k.glow.box((0.12, 0.1, 0.1), (0, -1.0, 1.45), "#ff4b3a")


def build_light_star(k):
    rim = [((1.25 if i % 2 == 0 else 0.55) * math.sin(TAU * i / 10), 0,
            1.6 + (1.25 if i % 2 == 0 else 0.55) * math.cos(TAU * i / 10)) for i in range(11)]
    light_tube(k, rim, sparks=0.2, r=0.045)
    for i in range(0, 10, 2):
        light_tube(k, [(0, 0, 1.6), rim[i]], sparks=0.5, r=0.025)
    for x in (-0.55, 0.55):
        k.body.box((0.08, 0.08, 0.9), (x, 0.03, 0.45), "log_dark")
    k.body.box((1.8, 0.5, 0.12), (0, 0, 0.06), "snow", taper=0.85)


def build_light_snowflake(k):
    for i in range(6):
        a = TAU * i / 6
        d, side = V((math.sin(a), 0, math.cos(a))), V((math.cos(a), 0, -math.sin(a)))
        c = V((0, 0, 1.6))
        for q0, q1 in ((c, c + d * 1.25), (c + d * 0.6, c + d * 0.95 + side * 0.36), (c + d * 0.6, c + d * 0.95 - side * 0.36)):
            k.glow.beam(q0, q1, 0.07, "#a9d8ff")
            k.spark_line(q0, q1, 4 if q0 == c else 2, 0.08, "#f2faff")
    k.body.box((0.1, 0.1, 0.5), (0, 0, 0.25), "log_dark")
    k.body.box((1.5, 0.5, 0.12), (0, 0, 0.06), "snow", taper=0.85)


def build_light_gift(k):
    """모서리와 리본이 빛나는 선물 상자."""
    w, h = 0.42, 0.8
    k.body.box((w * 2, w * 2, h), (0, 0, h / 2 + 0.02), "#8e2433")
    for x in (-w, w):
        for y in (-w, w):
            k.glow.box((0.06, 0.06, h), (x, y, h / 2 + 0.02), "#ffc65c")
        k.glow.box((0.06, w * 2, 0.06), (x, 0, h), "#ffc65c")
        k.glow.box((w * 2, 0.06, 0.06), (0, x, h), "#ffc65c")
    k.glow.box((0.13, w * 2 + 0.04, h + 0.03), (0, 0, h / 2 + 0.02), "#ffe39a")
    k.glow.box((w * 2 + 0.04, 0.13, h + 0.03), (0, 0, h / 2 + 0.02), "#ffe39a")
    for s in (-1, 1):
        k.glow.box((0.34, 0.12, 0.17), (s * 0.18, 0, h + 0.13), "#ffe39a", rot=(0, -28 * s, 0))
        for z in (0.2, 0.62):
            k.spark((s * 0.25, -w - 0.03, z), 0.07)
            k.spark((s * 0.25, w + 0.03, z), 0.07)


def build_pond_lights(k):
    """연못 가장자리(얼음 사각형 셋의 바깥선)를 따라 꽂은 낮은 전구. 눈사람 마당 둘레에도 같이 쓴다."""
    corners = [(-3.3, 5.0), (3.3, 5.0), (5.4, 4.0), (6.5, 1.8), (6.5, -1.8), (5.4, -4.0),
               (3.3, -5.0), (-3.3, -5.0), (-5.4, -4.0), (-6.5, -1.8), (-6.5, 1.8), (-5.4, 4.0)]
    for i, (x0, y0) in enumerate(corners):
        x1, y1 = corners[(i + 1) % len(corners)]
        n = max(2, round(math.hypot(x1 - x0, y1 - y0) / 0.95))
        for j in range(n):
            x, y = x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n
            k.body.cyl(0.02, 0.3, (x, y, 0), "coal", seg=3, caps=False)
            k.spark((x, y, 0.36), 0.08, None)
            k.spark((x + (x1 - x0) / n / 2, y + (y1 - y0) / n / 2, 0.08), 0.06, None)


def script_letters(part, text, size, center, y, color, offset=0.0, resolution=2):
    """필기체 글자판. 앞뒤 어디서 봐도 바로 읽히게 y만큼 띄운 두 장을 등지고 세운다."""
    curve = bpy.data.curves.new(text, "FONT")
    curve.body, curve.size, curve.offset, curve.resolution_u = text, size, offset, resolution
    curve.font = bpy.data.fonts.load(os.path.join(P.HERE, "fonts", "Pacifico-Regular.ttf"), check_existing=True)
    obj = bpy.data.objects.new(text, curve)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj)
    xs = [v.co.x for v in mesh.vertices]
    mid = (min(xs) + max(xs)) / 2
    faces = [tuple(f.vertices) for f in mesh.polygons]
    for s in (1, -1):
        part.poly([(center[0] + s * (v.co.x - mid), center[1] - s * y, center[2] + v.co.y) for v in mesh.vertices], faces, color)
    bpy.data.meshes.remove(mesh)


def build_xmas_arch(k):
    """지팡이 사탕 기둥 위로 전구 아치를 두르고 그 안에 네온 필기체를 건 입구."""
    p = k.body
    for x in (-2.5, 2.5):
        p.box((0.85, 0.85, 0.3), (x, 0, 0.15), "snow", taper=0.8)
        stripes(p, x, 0, 0.25, 4.25, 0.2, 10)
        wreath(p, x, -0.27, 2.2, 0.3)
    arch = [V((-2.5 * math.cos(math.pi * i / 16), 0, 4.2 + 1.75 * math.sin(math.pi * i / 16))) for i in range(17)]
    for a, b in zip(arch, arch[1:]):
        p.beam(a, b, 0.2, "fir")
        for y in (-0.14, 0.14):
            k.spark_line(a + V((0, y, 0)), b + V((0, y, 0)), 4, 0.08, None)
    p.beam((-2.4, 0, 3.26), (2.4, 0, 3.26), 0.09, "xgold")
    for x, z in ((-1.0, 5.3), (0.55, 5.0)):
        wire(p, [(x, 0, z), (x, 0, 4.2 + 1.75 * math.sqrt(1 - (x / 2.5) ** 2))])
    for text, size, z in (("Merry", 1.75, 4.58), ("Christmas", 1.85, 3.31)):
        script_letters(p, text, size, (0, 0, z), 0.05, "xred_dark", offset=0.035, resolution=1)
        script_letters(k.glow, text, size, (0, 0, z), 0.09, "#ffe7a8")
    star(k.glow, (0, 0, 6.2), 0.42, thick=0.12)


# ---------- 오두막 ----------

def cabin_window(k, x, y, z, w, h, axis="y", normal=-1):
    """따뜻한 창(빛나는 유리 + 틀 + 창턱의 눈)."""
    def put(part, u, v, su, sv, depth, off, color):
        size = (su, depth, sv) if axis == "y" else (depth, su, sv)
        loc = (x + u, y + normal * off, z + v) if axis == "y" else (x + normal * off, y + u, z + v)
        part.box(size, loc, color)
    put(k.body, 0, 0, w + 0.2, h + 0.2, 0.1, 0.02, "cream")
    put(k.glow, 0, 0, w, h, 0.1, 0.05, "warm")
    put(k.body, 0, 0, 0.07, h, 0.1, 0.08, "cream")
    put(k.body, 0, 0.02, w, 0.07, 0.1, 0.08, "cream")
    put(k.body, 0, -h / 2 - 0.1, w + 0.3, 0.13, 0.24, 0.1, "snow")


def build_cabin(k):
    p = k.body
    p.box((5.5, 4.4, 0.3), (0, 0, 0.15), "stone_dark")
    for i in range(7):  # 통나무 벽: 층마다 폭을 엇갈려 모서리가 맞물려 보인다
        a = 0.12 if i % 2 else 0.0
        p.box((5.3 - a, 4.1 + a, 0.38), (0, 0, 0.49 + i * 0.38), "log" if i % 2 else "log_light")
    eave, ridge, hw, hd = 2.75, 4.7, 3.0, 2.5
    tri = [(-2.62, eave), (0, ridge - 0.28), (2.62, eave)]
    verts, faces = C.loft([[V((x, y, z)) for x, z in tri] for y in (-2.02, 2.02)])
    p.poly(verts, faces, "log")

    def roof(lo, hi, w, d, color):
        sec = [(-w, eave - 0.18 + lo), (0, ridge - 0.12 + lo), (w, eave - 0.18 + lo),
               (w, eave - 0.18 + hi), (0, ridge - 0.12 + hi), (-w, eave - 0.18 + hi)]
        vs, fs = C.loft([[V((x, y, z)) for x, z in reversed(sec)] for y in (-d, d)])
        p.poly(vs, fs, color)
    roof(-0.12, 0.06, hw - 0.06, hd - 0.06, "log_dark")
    roof(0.06, 0.36, hw, hd, lambda f: "snow" if f.normal.z > 0.2 else "snow_shade")

    slope = (ridge - eave + 0.06) / hw
    for i in range(9):
        x = -2.7 + i * 0.675
        z = ridge - 0.22 - abs(x) * slope
        icicle(p, x, -hd + 0.06, z, 0.16 + 0.22 * rng(i, 1))
    for s in (-1, 1):
        for i in range(8):
            icicle(p, s * (hw - 0.1), -2.2 + i * 0.63, eave - 0.25, 0.18 + 0.3 * rng(i, 2 + s))
        k.spark_line((0, -hd - 0.05, ridge - 0.06), (s * hw, -hd - 0.05, eave - 0.12), 19, 0.075, None)
        k.spark_line((s * (hw + 0.04), -2.4, eave - 0.14), (s * (hw + 0.04), 2.4, eave - 0.14), 20, 0.075, None)

    # 문과 창 둘레 전구
    for x in (-0.68, 0.68):
        k.spark_line((x, -2.2, 0.35), (x, -2.2, 2.35), 6)
    for s in (-1, 1):
        for x in (-0.58, 0.58):
            k.spark_line((s * 1.7 + x, -2.17, 1.1), (s * 1.7 + x, -2.17, 2.15), 4, 0.06)
        k.spark_line((s * 1.7 - 0.58, -2.17, 2.18), (s * 1.7 + 0.58, -2.17, 2.18), 4, 0.06)
    k.spark_line((0, -hd + 0.2, ridge + 0.3), (0, hd - 0.1, ridge + 0.3), 18, 0.075, None)

    # 문·차양·리스
    p.box((1.3, 0.12, 2.15), (0, -2.08, 1.35), "cream")
    p.box((1.06, 0.14, 2.0), (0, -2.12, 1.3), "xred")
    k.glow.box((0.42, 0.1, 0.34), (0, -2.17, 2.0), "warm")
    wreath(p, 0, -2.24, 1.42, 0.24)
    p.box((0.09, 0.09, 0.09), (0.4, -2.22, 1.15), "xgold")
    p.box((1.6, 0.42, 0.16), (0, -2.28, 0.08), "stone")
    snow_cap(p, 1.5, 0.34, (0, -2.24, 2.42), 0.14)
    for s in (-1, 1):
        cabin_window(k, s * 1.7, -2.05, 1.6, 0.95, 0.95)
        cabin_window(k, s * 2.65, 0.0, 1.6, 1.1, 0.95, axis="x", normal=s)
        p.box((0.2, 0.24, 0.32), (s * 0.88, -2.2, 2.05), "coal")  # 문 옆 등
        k.glow.box((0.22, 0.26, 0.18), (s * 0.88, -2.2, 2.05), "#ffe29a")
        p.box((1.2, 0.3, 0.22), (s * 1.7, -2.24, 0.78), "xgreen")
    cabin_window(k, 0, 2.05, 1.6, 1.1, 0.95, normal=1)
    k.glow.cyl(0.3, 0.1, (0, -2.0, 3.35), "warm", seg=8, rot=(90, 0, 0), smooth=False)  # 다락 둥근 창
    p.box((0.6, 0.08, 0.06), (0, -2.12, 3.35), "cream")
    p.box((0.06, 0.08, 0.6), (0, -2.12, 3.35), "cream")

    p.box((0.75, 0.75, 2.2), (1.5, 0.9, 4.1), "stone_dark")
    for i, z in enumerate((3.95, 4.35, 4.75)):
        p.box((0.8, 0.8, 0.12), (1.5, 0.9, z), "stone" if i % 2 else "brick")
    p.box((0.9, 0.9, 0.12), (1.5, 0.9, 5.17), "stone")
    snow_cap(p, 0.92, 0.92, (1.5, 0.9, 5.23), 0.17)


# ---------- 모닥불·핫초코 ----------

def flame(p, x, y, z, r, h, lean, spin):
    """아래 노랑 → 위 주황빨강으로 색이 바뀌는 불꽃 한 갈래."""
    seg = 6
    prof = [(0.6, 0.0), (1.0, 0.22), (0.72, 0.52), (0.34, 0.8)]
    rings = []
    for rr, t in prof:
        bend = lean * t * t
        rings.append([V((x + bend * math.cos(spin) + rr * r * math.cos(TAU * i / seg + t * 1.4),
                         y + bend * math.sin(spin) + rr * r * math.sin(TAU * i / seg + t * 1.4), z + h * t))
                      for i in range(seg)])
    cols = ["#fff2a8", "#ffc744", "#ff8f2a"]
    for a, b, c in zip(rings, rings[1:], cols):
        p.poly(a + b, [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)], c)
    tip = V((x + lean * math.cos(spin), y + lean * math.sin(spin), z + h))
    p.poly(rings[-1] + [tip], [(i, (i + 1) % seg, seg) for i in range(seg)], "#ff5a1f")


def build_campfire(k):
    p = k.body
    p.cyl(0.92, 0.06, (0, 0, 0), "#4a4038", seg=14, smooth=False)
    for i in range(11):
        a = TAU * i / 11
        s = 0.21 + 0.05 * rng(i, 5)
        p.sphere(s, (0.8 * math.cos(a), 0.8 * math.sin(a), 0.14), ["stone_dark", "gray", "stone"][i % 3],
                 subdiv=1, scale=(1, 1, 0.85), rot=(0, 0, i * 40))
        if i % 3 == 0:
            p.sphere(s * 0.75, (0.83 * math.cos(a), 0.83 * math.sin(a), 0.24), "snow", subdiv=1, scale=(1, 1, 0.5))
    for i in range(6):
        a = TAU * i / 6 + 0.3
        c, s = math.cos(a), math.sin(a)
        p.beam((0.62 * c, 0.62 * s, 0.1), (-0.12 * c, -0.12 * s, 0.86), 0.17, "log_dark" if i % 2 else "log", bevel=0.03)
    for i in range(7):
        a = i * 2.4
        k.glow.box((0.17, 0.15, 0.1), (0.42 * math.cos(a), 0.42 * math.sin(a), 0.1), "#ff5a1f", rot=(0, 0, i * 31))
    flame(k.glow, 0, 0, 0.14, 0.36, 1.46, 0.12, 0.4)
    for i in range(5):
        a = TAU * i / 5 + 0.5
        flame(k.glow, 0.33 * math.cos(a), 0.33 * math.sin(a), 0.12, 0.2 + 0.04 * rng(i, 9),
              0.75 + 0.35 * rng(i, 8), 0.1, a + 2)


def build_log_seat(k):
    p = k.body
    p.cyl(0.25, 2.0, (-1.0, 0, 0.21), "log", seg=10, rot=(0, 90, 0))
    for x in (-1.005, 0.985):
        p.cyl(0.2, 0.02, (x, 0, 0.21), "cut", seg=10, rot=(0, 90, 0), smooth=False)
    for x in (-0.62, 0.62):  # 구르지 않게 받친 돌
        p.box((0.24, 0.58, 0.14), (x, 0, 0.07), "stone_dark", taper=0.8)
    p.box((0.18, 0.24, 0.05), (0, -0.1, 0.44), "log_light")
    p.sphere(0.2, (-0.8, 0.24, 0.06), "snow", subdiv=1, scale=(1.6, 0.6, 0.6))


def build_stump_seat(k):
    p = k.body
    p.cyl(0.35, 0.44, (0, 0, 0), "log", seg=9, r2=0.3)
    p.cyl(0.27, 0.02, (0, 0, 0.44), "cut", seg=9, smooth=False)
    p.cyl(0.13, 0.01, (0, 0, 0.455), "log_light", seg=7, smooth=False)


def mug(p, x, y, z, color, s=1.0):
    p.cyl(0.085 * s, 0.17 * s, (x, y, z), color, seg=7)
    p.cyl(0.068 * s, 0.012 * s, (x, y, z + 0.165 * s), "cocoa", seg=7, smooth=False)
    p.box((0.07 * s, 0.03 * s, 0.1 * s), (x + 0.115 * s, y, z + 0.085 * s), color)


def build_cocoa_stand(k):
    p = k.body
    # 카운터(앞 -Y)
    p.box((3.6, 0.7, 0.95), (0, -0.55, 0.475), "log")
    for i in range(9):
        p.box((0.36, 0.06, 0.8), (-1.6 + i * 0.4, -0.92, 0.45), "xred" if i % 2 else "cream")
    p.box((3.9, 0.95, 0.1), (0, -0.52, 1.0), "log_light")
    p.box((3.7, 0.1, 2.75), (0, 0.9, 1.375), "log")
    p.box((3.5, 0.32, 0.07), (0, 0.72, 1.5), "log_light")
    for i in range(7):
        mug(p, -1.35 + i * 0.45, 0.7, 1.535, ["xred", "cream", "xgreen"][i % 3])
    for x in (-1.85, 1.85):
        p.box((0.14, 0.14, 2.45), (x, -0.88, 1.22), "cream")
        p.box((0.14, 0.14, 2.95), (x, 0.88, 1.47), "cream")
    # 줄무늬 천막
    n = 10
    w = 4.0 / n
    for i in range(n):
        x0, x1 = -2.0 + i * w, -2.0 + (i + 1) * w
        color = "snow" if i % 2 else "xred"
        sec = [(-1.0, 2.42), (0.98, 3.0), (0.98, 3.1), (-1.0, 2.52)]
        verts, faces = C.loft([[V((x, y, z)) for y, z in sec] for x in (x0, x1)])
        p.poly(verts, faces, color)
        p.poly([(x0, -1.0, 2.5), (x0, -1.0, 2.24), ((x0 + x1) / 2, -1.0, 2.12), (x1, -1.0, 2.24), (x1, -1.0, 2.5)],
               [(0, 1, 2, 3, 4)], color)
        p.poly([(x0, -0.98, 2.5), (x0, -0.98, 2.24), ((x0 + x1) / 2, -0.98, 2.12), (x1, -0.98, 2.24), (x1, -0.98, 2.5)],
               [(4, 3, 2, 1, 0)], color)
        if abs(x0 + x1) > 1.3:  # 간판 앞은 비운다
            k.glow.box((0.11, 0.09, 0.13), ((x0 + x1) / 2, -1.06, 2.5), WARM, rot=(0, 45, 0))
    snow = [(0.42, 2.92), (1.0, 3.08), (0.95, 3.26), (0.52, 3.06)]
    verts, faces = C.loft([[V((x, y, z)) for y, z in snow] for x in (-2.0, 2.0)])
    p.poly(verts, faces, "snow")
    # 큰 냄비와 국자
    p.cyl(0.3, 0.06, (-0.95, -0.5, 1.05), "coal", seg=10)
    p.cyl(0.33, 0.46, (-0.95, -0.5, 1.1), "xred_dark", seg=12, r2=0.37)
    p.cyl(0.39, 0.05, (-0.95, -0.5, 1.54), "xgold", seg=12)
    p.cyl(0.33, 0.012, (-0.95, -0.5, 1.59), "cocoa", seg=12, smooth=False)
    for s in (-1, 1):
        p.box((0.12, 0.18, 0.06), (-0.95 + s * 0.42, -0.5, 1.42), "xgold")
    p.beam((-0.88, -0.45, 1.5), (-0.62, -0.3, 2.0), 0.045, "gray")
    # 카운터 위 머그컵·마시멜로 병
    for x, y, c in ((-0.25, -0.75, "cream"), (0.05, -0.72, "xred"), (0.35, -0.76, "xgreen")):
        mug(p, x, y, 1.05, c, 1.25)
    p.cyl(0.17, 0.34, (0.95, -0.55, 1.05), "ice", seg=8)
    for i in range(5):
        p.box((0.11, 0.11, 0.1), (0.95 + 0.07 * math.cos(i * 1.3), -0.55 + 0.07 * math.sin(i * 1.3), 1.42), "snow", rot=(0, 0, i * 25))
    gift(p, 1.5, -0.5, 1.05, (0.32, 0.3, 0.26), "xgreen", "xgold", 15)
    # 김이 나는 머그컵 간판
    p.box((1.25, 0.1, 0.95), (0, -0.98, 2.85), "log_dark", bevel=0.04)
    p.box((1.1, 0.04, 0.8), (0, -1.04, 2.85), "#7a2b2f")
    k.glow.box((0.46, 0.08, 0.36), (-0.06, -1.08, 2.72), "#fff0d0", taper=(1.12, 1))
    p.box((0.44, 0.09, 0.07), (-0.06, -1.085, 2.87), "cocoa")
    for z, w in ((2.82, 0.16), (2.65, 0.16)):
        k.glow.box((w, 0.05, 0.05), (0.24, -1.08, z), "#fff0d0")
    k.glow.box((0.05, 0.05, 0.22), (0.31, -1.08, 2.735), "#fff0d0")
    for x in (-0.18, 0.04):
        k.glow.box((0.045, 0.05, 0.13), (x, -1.08, 3.0), "#fff0d0", rot=(0, 24, 0))
        k.glow.box((0.045, 0.05, 0.13), (x, -1.08, 3.11), "#fff0d0", rot=(0, -24, 0))
    # 천막 아래 등
    for x in (-1.35, 0, 1.35):
        p.beam((x, -0.45, 2.55), (x, -0.45, 2.1), 0.025, "coal")
        p.box((0.24, 0.24, 0.05), (x, -0.45, 2.12), "coal")
        k.glow.box((0.18, 0.18, 0.24), (x, -0.45, 1.98), "#ffdf94", bevel=0.04)


# ---------- 눈싸움터 ----------

def snow_wall(k, courses, h):
    p = k.body
    salt = len(courses)
    z = 0.0
    for j, n in enumerate(courses):
        w = 3.0 / 3
        xs = [-1.0, 0.0, 1.0] if n == 3 else ([-1.0, 1.0] if n == 2 else [-1.25, -0.5, 0.5, 1.25])
        for i, x in enumerate(xs):
            bw = (0.5 if abs(x) > 1.2 else w) if n == 4 else w
            d = 0.96 - j * 0.05
            # 위로 드러나는 덩이만 모서리를 깎는다
            exposed = j == len(courses) - 1 or (n == 3 and courses[j + 1] == 2)
            p.box((bw - 0.03, d, h + 0.02), (x, 0.02 * (rng(i + j * 5, salt) - 0.5), z + h / 2),
                  "snow" if (i + j) % 2 else "#e3edf9", bevel=0.07 if exposed else 0.0,
                  taper=1.0 if exposed else (0.97, 0.95))
        z += h
    if len(courses) == 2:  # 낮은 벽 윗선을 두른 작은 전구
        for y in (-0.45, 0.45):
            k.spark_line((-1.5, y, z - 0.03), (1.5, y, z - 0.03), 13, 0.055, None)


def build_fort_flag(k, color, dark):
    p = k.body
    p.cyl(0.3, 0.3, (0, 0, 0), "snow", seg=8, r2=0.18, smooth=False)
    stripes(p, 0, 0, 0.2, 3.25, 0.06, 8, ("cream", color), seg=6)
    p.sphere(0.11, (0, 0, 3.29), "xgold", subdiv=1)
    for i in range(22):  # 깃대를 감은 전구
        k.spark((0.11 * math.cos(i * 0.9), 0.11 * math.sin(i * 0.9), 0.35 + i * 0.09), 0.055, None)
    prev = None
    for i in range(4):  # 물결치는 깃발
        x = 0.06 + i * 0.4
        y = 0.09 * math.sin(i * 1.7)
        half = 0.42 - i * 0.05
        cur = [V((x, y, 2.72 - half)), V((x, y, 2.72 + half))]
        if prev:
            quad = [prev[0], cur[0], cur[1], prev[1]]
            p.poly(quad, [(0, 1, 2, 3)], color if i != 2 else dark)
            p.poly([q + V((0, 0.01, 0)) for q in quad], [(3, 2, 1, 0)], color if i != 2 else dark)
        prev = cur


# ---------- 나무·작은 것 ----------

def snowman(p, balls, scarf, hat, s=1.0):
    """balls = 아래부터 (반지름, 가운데 높이). 꾸미기 메뉴의 모양을 미리 보여 준다."""
    for r, z in balls:
        p.sphere(r, (0, 0, z), "snow", subdiv=2 if r > 0.45 else 1, smooth=True)
    hr, hz = balls[-1]
    neck = hz - hr * 0.95
    front = -hr * 0.93
    p.cyl(hr * 1.12, 0.13 * s, (0, 0, neck - 0.04), scarf, seg=9)
    p.box((0.15 * s, 0.08, 0.42 * s), (hr * 0.5, -hr * 1.2, neck - 0.2 * s), scarf, rot=(8, 0, 6))
    for x in (-1, 1):
        p.box((0.07 * s, 0.05, 0.08 * s), (x * hr * 0.36, front, hz + hr * 0.25), "coal")
    p.cyl(0.05 * s, 0.26 * s, (0, front + 0.02, hz - 0.02), "#ff8a2a", seg=5, r2=0.0, rot=(90, 0, 0))
    body_r, body_z = balls[-2]
    for x in (-1, 1):
        p.beam((x * body_r * 0.8, 0, body_z + 0.05), (x * (body_r + 0.42 * s), -0.05, body_z + 0.34 * s),
               0.045, "log_dark")
    top = hz + hr * 0.8
    if hat == "top":
        p.cyl(hr * 1.2, 0.05, (0, 0, top - 0.03), "coal", seg=10)
        p.cyl(hr * 0.78, 0.33, (0, 0, top), "coal", seg=10)
        p.cyl(hr * 0.81, 0.08, (0, 0, top + 0.02), "xred", seg=10)
    elif hat == "santa":
        p.cyl(hr * 0.95, 0.1, (0, 0, top - 0.08), "snow", seg=9)
        p.cyl(hr * 0.86, 0.4, (0, 0, top), "xred", seg=9, r2=0.04)
        p.sphere(0.08, (0, 0, top + 0.4), "snow", subdiv=1)
    else:
        for x in (-1, 1):
            p.cyl(hr * 0.42, hr * 0.95, (x * hr * 0.55, 0, top - 0.06), "coal", seg=4, r2=0.0, smooth=False)


def build_dress_up_cart(k):
    """눈사람 꾸미기 재료를 담은 손수레."""
    p = k.body
    p.box((1.7, 0.8, 0.08), (0, 0, 0.5), "log")
    for y in (-0.4, 0.4):
        p.box((1.76, 0.07, 0.32), (0, y, 0.64), "xgreen")
    for x in (-0.86, 0.86):
        p.box((0.07, 0.8, 0.32), (x, 0, 0.64), "xgreen")
    for y in (-0.44, 0.44):
        p.cyl(0.32, 0.07, (-0.4, y + 0.035, 0.32), "log_dark", seg=10, rot=(90, 0, 0), smooth=False)
        p.cyl(0.1, 0.1, (-0.4, y + 0.05, 0.32), "xgold", seg=6, rot=(90, 0, 0), smooth=False)
        p.box((0.08, 0.08, 0.5), (0.7, y * 0.8, 0.25), "log_dark")
    for i in range(5):  # 당근
        p.cyl(0.07, 0.42, (-0.66 + 0.09 * i, -0.22 + 0.1 * (i % 3), 0.72), "#ff8a2a", seg=5, r2=0.01,
              rot=(24 - i * 14, i * 9 - 16, 0))
    p.cyl(0.24, 0.04, (-0.08, 0.05, 0.86), "coal", seg=9)
    p.cyl(0.16, 0.26, (-0.08, 0.05, 0.88), "coal", seg=9)
    p.cyl(0.165, 0.06, (-0.08, 0.05, 0.9), "xred", seg=9)
    p.cyl(0.2, 0.09, (0.4, 0.12, 0.8), "snow", seg=8)
    p.cyl(0.17, 0.34, (0.4, 0.12, 0.88), "xred", seg=8, r2=0.03)
    p.sphere(0.07, (0.4, 0.12, 1.24), "snow", subdiv=1)
    for x, c in ((0.3, "xred"), (0.52, "xgold"), (0.72, "#4aa3e8")):  # 옆판에 걸친 목도리
        p.box((0.17, 0.5, 0.06), (x, -0.22, 0.82), c)
        p.box((0.17, 0.05, 0.42), (x, -0.46, 0.63), c)
        p.box((0.17, 0.06, 0.06), (x, -0.465, 0.45), "cream")
    for i in range(3):  # 팔로 쓸 나뭇가지
        p.beam((0.7, 0.25 - i * 0.1, 0.6), (0.8 - i * 0.12, 0.3 - i * 0.12, 1.45 - i * 0.12), 0.04, "log_dark")


def build_snow_drift(k):
    p = k.body
    for x, y, rx, ry, h in ((-0.35, 0.02, 0.66, 0.46, 0.5), (0.45, -0.05, 0.54, 0.4, 0.34)):
        rings = [[V((x + c.x * rx * f, y + c.y * ry * f, h * t)) for c in ring(1, 0, 7, x)]
                 for f, t in ((1, 0), (0.72, 0.68), (0.3, 1.0))]
        for a, b in zip(rings, rings[1:]):
            p.poly(a + b, [(i, (i + 1) % 7, 7 + (i + 1) % 7, 7 + i) for i in range(7)], "snow", smooth=True)
        p.poly(rings[-1], [tuple(range(7))], "snow")


def build_reindeer(k):
    p = k.body
    fur, dark, light = "#a8714a", "#7a4c30", "#ead2b4"
    p.box((0.52, 1.1, 0.52), (0, 0.15, 0.98), fur, bevel=0.07)
    p.box((0.4, 0.9, 0.06), (0, 0.15, 0.72), light)
    for x in (-0.17, 0.17):
        for y in (-0.27, 0.57):
            p.box((0.13, 0.14, 0.72), (x, y, 0.38), fur)
            p.box((0.15, 0.17, 0.12), (x, y, 0.06), dark)
    p.beam((0, -0.3, 1.1), (0, -0.52, 1.5), 0.27, fur)
    p.cyl(0.24, 0.12, (0, -0.42, 1.18), "xred", seg=7, rot=(28, 0, 0))
    p.sphere(0.07, (0, -0.66, 1.16), "xgold", subdiv=1)
    p.box((0.34, 0.4, 0.32), (0, -0.62, 1.55), fur, bevel=0.05)
    p.box((0.24, 0.2, 0.2), (0, -0.85, 1.48), light)
    p.box((0.12, 0.09, 0.1), (0, -0.95, 1.54), "xred")
    p.box((0.16, 0.1, 0.16), (0, 0.73, 1.14), light)
    for s in (-1, 1):
        p.box((0.05, 0.04, 0.08), (s * 0.165, -0.75, 1.6), "coal")
        p.box((0.2, 0.05, 0.1), (s * 0.24, -0.5, 1.66), fur, rot=(0, s * 20, 0))
        p.beam((s * 0.1, -0.54, 1.68), (s * 0.3, -0.48, 1.95), 0.05, light)
        p.beam((s * 0.2, -0.51, 1.82), (s * 0.24, -0.68, 1.97), 0.045, light)


def build_firewood(k):
    p = k.body
    for x in (-0.94, 0.94):
        p.box((0.08, 0.7, 0.95), (x, 0, 0.475), "log_dark")
    for j, n in enumerate((6, 5, 6)):
        for i in range(n):
            x = (i - (n - 1) / 2) * 0.3
            p.cyl(0.145, 0.8, (x, 0.4, 0.17 + j * 0.27), lambda f: "cut" if abs(f.normal.y) > 0.9 else "log",
                  seg=6, rot=(90, 0, 0))
    snow_cap(p, 1.95, 0.85, (0, 0, 0.9), 0.2)


def build_pine(k, h, r, n, seg, salt, lights=()):
    """lights = 층마다 두를 전구 줄 [(맨 아래층 전구 수, 층 안에서의 높이 0~1), ...]."""
    p = k.body
    trunk = h * 0.11
    p.cyl(r * 0.16, trunk + 0.3, (0, 0, 0), "log_dark", seg=4, caps=False, smooth=False)
    span = (h - trunk) / (n * 0.62 + 0.38)
    for i in range(n):
        f = i / n
        top = i == n - 1
        # 밑면은 카메라보다 늘 아래라 그리지 않는다
        rings = tier(p, r * (1 - f * 0.72), trunk + span * 0.62 * i, span, 0.03 if top else r * (1 - f) * 0.3,
                     seg, "fir_light" if i % 2 else "fir", salt + i, snow=0.6, under=False, top=False)
        for count, t in lights:
            m = round(count * (1 - f * 0.72))
            for j in range(m):
                k.spark(on_tier(rings, (j + t * 3) / m, t, 0.06), 0.08, None)


def build_pine_lit(k):
    build_pine(k, 5.0, 1.3, 3, 10, 23, lights=((20, 0.05), (16, 0.2), (12, 0.36)))
    star(k.body, (0, 0, 4.98), 0.24, thick=0.08)


def build_lamp(k):
    p = k.body
    p.box((0.4, 0.4, 0.24), (0, 0, 0.12), "coal", bevel=0.03)
    p.cyl(0.07, 3.1, (0, 0, 0.2), "coal", seg=6, caps=False)
    p.box((0.3, 0.3, 0.06), (0, 0, 3.3), "coal")
    k.glow.box((0.26, 0.26, 0.4), (0, 0, 3.53), "#ffe09a", taper=1.15)
    for x in (-0.15, 0.15):
        for y in (-0.15, 0.15):
            p.box((0.035, 0.035, 0.42), (x, y, 3.53), "coal")
    p.box((0.42, 0.42, 0.1), (0, 0, 3.78), "coal", taper=0.7)
    snow_cap(p, 0.4, 0.4, (0, 0, 3.83), 0.15)
    wreath(p, 0, -0.1, 2.75, 0.2)
    for i in range(26):  # 기둥을 감은 전구
        a, z = i * 0.75, 0.33 + i * 0.086
        k.glow.poly(*tetra((0.12 * math.cos(a), 0.12 * math.sin(a), z), 0.06, a), BULBS[i % 5] if i % 2 else WARM)


def build_bench(k):
    P.build_bench_wood(k)
    snow_cap(k.body, 1.9, 0.14, (0, 0.26, 0.9), 0.07)


def build_fence(k):
    """이어 붙여 쓰므로 기둥은 가운데 하나만 둔다."""
    p = k.body
    p.cyl(0.11, 0.98, (0, 0, 0), "log_dark", seg=4, rot=(0, 0, 45), caps=False, smooth=False)
    snow_cap(p, 0.24, 0.24, (0, 0, 0.96), 0.1)

    def rail(y, z0, z1, faces, color):
        """이웃 칸에 가리는 양 끝과 안 보이는 면을 뺀 가로대."""
        vs = [(x, sy * y, z) for x in (-1, 1) for sy, z in ((-1, z0), (-1, z1), (1, z1), (1, z0))]
        p.poly(vs, [(i, i + 4, (i + 1) % 4 + 4, (i + 1) % 4) for i in faces], color)
    rail(0.035, 0.295, 0.425, (0, 1, 2), "log_light")
    rail(0.035, 0.635, 0.765, (0, 2), "log_light")
    rail(0.05, 0.76, 0.82, (0, 1, 2), "snow")
    for i in range(8):
        x = -0.875 + i * 0.25
        k.spark((x, 0, 0.86 + 0.14 * x * x), 0.06, None)


def build_all(mats):
    makers = {
        "xmas_tree": build_xmas_tree, "gift_pile": build_gift_pile, "santa_sled": build_santa_sled,
        "candy_cane": build_candy_cane, "light_canopy": build_light_canopy, "light_arch": build_light_arch,
        "light_deer": build_light_deer, "light_star": build_light_star, "light_snowflake": build_light_snowflake,
        "light_gift": build_light_gift, "pond_lights": build_pond_lights, "snow_pine_lit": build_pine_lit,
        "light_string": build_light_string, "xmas_arch": build_xmas_arch,
        "cabin": build_cabin,
        "campfire": build_campfire, "log_seat": build_log_seat, "stump_seat": build_stump_seat,
        "cocoa_stand": build_cocoa_stand,
        "snow_wall_low": lambda k: snow_wall(k, [3, 4], 0.55),
        "snow_wall_high": lambda k: snow_wall(k, [3, 4, 3, 2], 0.475),
        "fort_flag_red": lambda k: build_fort_flag(k, "xred", "xred_dark"),
        "fort_flag_green": lambda k: build_fort_flag(k, "xgreen", "#146437"),
        "snowman_dad": lambda k: snowman(k.body, [(0.52, 0.42), (0.38, 1.08), (0.28, 1.6)], "xred", "top"),
        "snowman_mom": lambda k: snowman(k.body, [(0.48, 0.4), (0.34, 1.0), (0.26, 1.47)], "xgreen", "santa"),
        "snowman_kid": lambda k: snowman(k.body, [(0.36, 0.28), (0.25, 0.77)], "xgold", "cat", 0.7),
        "dress_up_cart": build_dress_up_cart, "snow_drift": build_snow_drift,
        "reindeer": build_reindeer, "firewood": build_firewood,
        "snow_pine_l": lambda k: build_pine(k, 7.0, 1.75, 4, 7, 11),
        "snow_pine_m": lambda k: build_pine(k, 5.0, 1.3, 3, 6, 23),
        "snow_pine_s": lambda k: build_pine(k, 2.6, 0.8, 3, 7, 37, lights=((9, 0.06), (7, 0.34))),
        "lamp": build_lamp, "bench": build_bench, "fence": build_fence,
        "sign_parkseung": lambda k: (
            P.build_arrow_sign(k, "sign_parkseung_face", "SignParkseungFace", "#2e7d32", -1),
            snow_cap(k.body, 1.0, 0.16, (0.09, -0.03, 2.075), 0.08)),
    }
    nodes = []
    for name, fn in makers.items():
        k = XKind(name, mats)
        fn(k)
        nodes.append(k.finish())
    return nodes


def make_materials():
    mats = P.make_materials("xmas")
    bpy.data.materials.remove(mats["glow"])
    for name in ("glow", "twinkle"):
        mats[name] = C.make_material("Prop" + name.capitalize(), (1, 1, 1), roughness=1.0, vertex_color="Color")
    # 알파(위상)는 재질이 써야 glb에 실린다
    tree = mats["twinkle"].node_tree
    vc = next(n for n in tree.nodes if n.type == "VERTEX_COLOR")
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    tree.links.new(vc.outputs["Alpha"], bsdf.inputs["Alpha"])
    return mats


def render_night(nodes, m, out_dir):
    """달빛 + 스스로 빛나는 부분만으로 찍는다(게임의 밤 분위기 확인용)."""
    os.makedirs(out_dir, exist_ok=True)
    by_name = {n.name: n for n in nodes}
    C.setup_render(sun_strength=1.1, ambient=0.5, rim_strength=0.5, background=C.srgb("#4a5f96"))
    bpy.data.lights["KeySun"].color = C.srgb("#b9cdff")
    bpy.data.objects["RenderFloor"].scale = (6, 6, 1)
    for name in ("PropGlow", "PropTwinkle"):
        tree = bpy.data.materials[name].node_tree
        bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        vc = next(n for n in tree.nodes if n.type == "VERTEX_COLOR")
        for link in list(bsdf.inputs["Alpha"].links):
            tree.links.remove(link)
        bsdf.inputs["Alpha"].default_value = 1.0
        tree.links.new(vc.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
        bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
        for link in list(bsdf.inputs["Base Color"].links):
            tree.links.remove(link)

    def lineup(name, kinds, **kw):
        P.lineup_render(os.path.join(out_dir, f"props-xmas-{name}.png"), nodes, by_name, kinds, **kw)
    lineup("tree", ["xmas_tree"], az=0, el=8, res=(900, 1000), extra=1.15)
    lineup("cabins", ["cabin", "xmas_arch"], az=28, el=16)
    lineup("fire", ["campfire", "log_seat", "stump_seat", "cocoa_stand"], az=18, el=16, gap=0.6)
    lineup("play", ["santa_sled", "gift_pile", "snow_wall_low", "snow_wall_high", "fort_flag_red",
                    "firewood"], az=35, el=16, gap=0.6)
    lineup("yard", ["snowman_dad", "snowman_kid", "snowman_mom", "dress_up_cart", "snow_drift", "reindeer"],
           az=25, el=14, gap=0.5)
    lineup("lights", ["light_arch", "light_deer", "light_star", "light_snowflake", "light_gift", "snow_pine_lit"],
           az=25, el=10, gap=0.6)
    lineup("small", ["snow_pine_l", "snow_pine_m", "snow_pine_s", "lamp", "candy_cane", "light_string",
                     "bench", "fence", "sign_parkseung"], az=20, el=12, gap=0.5)
    P.map_render(os.path.join(out_dir, "props-xmas-map.png"), nodes, by_name, m, el=50, size=52)


def main():
    args = C.parse_args()
    C.reset_scene()
    nodes = build_all(make_materials())
    data = P.load_maps()
    if not data:
        raise SystemExit("맵 데이터를 읽지 못했다")
    m = data["maps"]["xmas"]
    missing = sorted({p["kind"] for p in m["props"]} - {n.name for n in nodes})
    if missing:
        raise SystemExit(f"맵에 있는데 모델이 없는 kind: {missing}")
    P.report(nodes, data["footprints"])
    counts = {n.name: C.tri_count(n.children) for n in nodes}
    print("MAP TRIS", sum(counts[p["kind"]] for p in m["props"]))
    C.export_glb(args.out, nodes)
    if args.renders:
        render_night(nodes, m, args.renders)


main()
