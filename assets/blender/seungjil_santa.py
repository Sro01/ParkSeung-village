"""씅질이 산타 옷(모자·저고리·띠)을 만든다. 씅질이 뼈대에 스킨된 옷 메시만 따로 내보낸다.

    BLENDER_ARGS="--sheets /tmp/santa-sheets" assets/blender/export.sh seungjil_santa \
        apps/client/public/models/seungjil-santa.glb --max-kb 200 --max-tris 3000 --root Seungjil

몸통·앞다리 치수와 본 가중치를 `seungjil.py`에서 그대로 가져와 겉면만 부풀리므로, 씅질이 몸을 고치면 이 스크립트도 다시 돌린다.
"""

import math
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import common as C  # noqa: E402
import seungjil as S  # noqa: E402

V = Vector

# 푸른 달빛에서도 검은 털과 갈리게 순수한 빨강보다 조금 밝고 옅다
RED = C.srgb((232, 54, 52))
RED_DARK = C.srgb((196, 34, 42))
FLUFF = C.srgb((250, 247, 240))
FLUFF_SHADE = C.srgb((214, 218, 230))
BELT = C.srgb((26, 24, 28))
GOLD = C.srgb((255, 196, 52))


class Cloth(S.Fur):
    """위를 보는 면은 밝게, 아래를 보는 면은 어둡게 두 색을 섞는다."""

    def __init__(self, light, dark):
        self.light, self.dark = light, dark

    def __call__(self, normal):
        return S.mix(self.dark, self.light, min(max(0.55 + 0.6 * normal.z, 0.0), 1.0))


RED_CLOTH = Cloth(RED, RED_DARK)
WHITE_FLUFF = Cloth(FLUFF, FLUFF_SHADE)


def mix_weights(a, b, t):
    out = {k: w * (1.0 - t) for k, w in a.items()}
    for k, w in b.items():
        out[k] = out.get(k, 0.0) + w * t
    return {k: w for k, w in out.items() if w > 1e-4}


class Tube:
    """씅질이 몸을 만든 단면 고리들. 고리 번호와 둘레 번호를 실수로 받아 겉면의 점·법선·가중치를 돌려준다."""

    def __init__(self, rings, weights):
        self.rings, self.weights = rings, weights
        self.n = len(rings[0])
        last = len(rings) - 1
        self.normals = []
        for r, ring in enumerate(rings):
            along = [rings[min(r + 1, last)][i] - rings[max(r - 1, 0)][i] for i in range(self.n)]
            mid = sum(ring, V()) / self.n
            row = []
            for i in range(self.n):
                normal = along[i].cross(ring[(i + 1) % self.n] - ring[i - 1]).normalized()
                row.append(normal if normal.dot(ring[i] - mid) > 0 else -normal)
            self.normals.append(row)

    def at(self, s, i, lift=0.0):
        """고리 s(실수), 둘레 i(정수)의 겉면에서 lift만큼 띄운 점과 가중치."""
        r = min(int(s), len(self.rings) - 2)
        t, i = s - r, i % self.n
        p = self.rings[r][i].lerp(self.rings[r + 1][i], t)
        normal = self.normals[r][i].lerp(self.normals[r + 1][i], t).normalized()
        return p + normal * lift, mix_weights(self.weights[r][i], self.weights[r + 1][i], t)

    def frame(self, s, i):
        p, w = self.at(s, i)
        normal = (self.at(s, i, 1.0)[0] - p).normalized()
        along = self.at(min(s + 0.05, len(self.rings) - 1.0), i)[0] - self.at(max(s - 0.05, 0.0), i)[0]
        along = (along - normal * along.dot(normal)).normalized()
        return p, normal, along, w


def torso_tube():
    b = S.Builder()
    S.build_torso(b)
    n = S.TORSO_SEGS
    return Tube([b.verts[r * n:(r + 1) * n] for r in range(len(S.TORSO))],
                [b.weights[r * n:(r + 1) * n] for r in range(len(S.TORSO))])


def front_leg_tube():
    rings = [S.ring_body(c, S.X, S.Y, wx, wy, wy, n=14, power=2.1)[0] for c, wx, wy, _ in S.FRONT_LEG]
    return Tube(rings, [[w] * 14 for *_, w in S.FRONT_LEG])


def torso_ring_at(y):
    """앞뒤 위치 y가 몇 번째 고리인지(실수)."""
    ys = [spec[0] for spec in S.TORSO]
    for r in range(len(ys) - 1):
        if ys[r] >= y >= ys[r + 1]:
            return r + (ys[r] - y) / (ys[r] - ys[r + 1])
    raise ValueError(y)


# ---------- 저고리 ----------

SLEEVE_LIFT = 0.010
COLLAR_S = 8.0
BELT_Y = -0.048
BELT_HALF = 0.019


def upness(i):
    """둘레 번호 i가 등(1)과 배(0) 사이 어디인지."""
    return 0.5 + 0.5 * math.sin(2 * math.pi * i / S.TORSO_SEGS + math.pi / 2)


def suit_lift(i):
    """배 쪽은 얇게 띄워 배를 보일 때 접은 앞발이 옷에 묻히지 않게 한다."""
    return 0.007 + 0.007 * upness(i)


def hem_s(i):
    """밑단 고리 위치. 등 쪽만 엉덩이까지 길고 옆·배는 짧아, 엎드리거나 앉을 때 나오는 뒷무릎을 비켜 간다."""
    return torso_ring_at(0.006 + 0.124 * upness(i) ** 3)


def shell(b, tube, rows, lift, color, mirror=False):
    """tube 겉면을 lift만큼 띄운 옷감. lift는 둘레 번호 → 높이, rows는 둘레 번호 → 고리 위치 함수의 목록."""
    pairs = [tube.at(row(i), i, lift(i)) for row in rows for i in range(tube.n)]
    verts, faces = C.loft([[p for p, _ in pairs[r * tube.n:(r + 1) * tube.n]] for r in range(len(rows))],
                          cap_start=False, cap_end=False)
    b.add(verts, faces, color, [w for _, w in pairs], mirror=mirror, smooth=True)


def fluff_ring(b, tube, where, lift, thick, wide, mirror=False, bumps=0.16):
    """tube를 한 바퀴 두르는 도톰한 털 테. bumps만큼 굵기가 번갈아 바뀌어 털 뭉치처럼 보인다."""
    sides = 7
    rings, weights = [], []
    for i in range(tube.n):
        p, normal, along, w = tube.frame(where(i), i)
        k = 1.0 + (bumps if i % 2 else -bumps * 0.5)
        ring = []
        for j in range(sides):
            a = 2 * math.pi * j / sides
            ring.append(p + normal * (lift + thick * k * math.cos(a)) + along * (wide * k * math.sin(a)))
        rings.append(ring)
        weights += [w] * sides
    closed_loop(b, rings, WHITE_FLUFF, weights, mirror)


def closed_loop(b, rings, color, weights, mirror=False, smooth=True):
    """단면 고리들을 처음과 끝까지 이어 도넛 모양으로 만든다."""
    n = len(rings[0])
    verts = [p for ring in rings for p in ring]
    faces = []
    for r in range(len(rings)):
        a, c = r * n, ((r + 1) % len(rings)) * n
        faces += [(a + j, a + (j + 1) % n, c + (j + 1) % n, c + j) for j in range(n)]
    centers = [sum(ring, V()) / n for ring in rings]

    def outward(c):
        return c - min(centers, key=lambda m: (m - c).length_squared)

    b.add(verts, faces, color, weights, orient=outward, mirror=mirror, smooth=smooth)


def build_suit(b):
    torso = torso_tube()
    belt_s = torso_ring_at(BELT_Y)
    middle = [belt_s, 5.0, 5.5, 6.0, 6.5, 7.0, 7.5, COLLAR_S]
    rows = [lambda i, u=u: hem_s(i) + (middle[0] - hem_s(i)) * u for u in (0.0, 0.33, 0.67)]
    rows += [lambda i, s=s: s for s in middle]
    shell(b, torso, rows, suit_lift, RED_CLOTH)
    fluff_ring(b, torso, hem_s, 0.012, 0.017, 0.022)
    fluff_ring(b, torso, lambda i: COLLAR_S, 0.012, 0.021, 0.024)

    # 앞섶: 목에서 배까지 가운데를 따라 내려가는 흰 털
    down = S.TORSO_SEGS // 2
    rings, weights = [], []
    steps = 12
    for k in range(steps + 1):
        s = COLLAR_S + (hem_s(down) - COLLAR_S) * k / steps
        p, normal, _, w = torso.frame(s, down)
        half = 0.021 * (1.12 if k % 2 else 0.95)
        rings.append([p + S.X * (half * x) + normal * (suit_lift(down) + h)
                      for x, h in ((-1.0, -0.008), (-0.75, 0.007), (0.0, 0.011), (0.75, 0.007), (1.0, -0.008))])
        weights += [w] * 5
    verts, faces = C.loft(rings)
    b.add(verts, faces, WHITE_FLUFF, weights, smooth=True)

    # 띠
    rings, weights = [], []
    for i in range(torso.n):
        p, normal, along, w = torso.frame(belt_s, i)
        rings.append([p + normal * h + along * a for h, a in
                      ((0.004, -BELT_HALF), (0.021, -BELT_HALF), (0.021, BELT_HALF), (0.004, BELT_HALF))])
        weights += [w] * 4
    closed_loop(b, rings, BELT, weights, smooth=False)
    # 버클은 위에서 내려다보는 게임 화면에서 보이게 등에 하나, 배를 보일 때 보이게 배에 하나
    for i in (0, down):
        build_buckle(b, torso.frame(belt_s, i))

    leg = front_leg_tube()
    sleeve_end = 4.05
    shell(b, leg, [lambda i, s=s: s for s in (0.0, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, sleeve_end)], lambda i: SLEEVE_LIFT,
          RED_CLOTH, mirror=True)
    fluff_ring(b, leg, lambda i: sleeve_end, 0.008, 0.013, 0.017, mirror=True, bumps=0.12)


def build_buckle(b, frame):
    p, normal, along, w = frame
    across = S.X
    w_out, h_out, bar = 0.034, 0.028, 0.009
    low, high = 0.018, 0.029

    def at(x, y, h):
        return p + across * x + along * y + normal * h

    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    outer = [(x * w_out, y * h_out) for x, y in corners]
    inner = [(x * (w_out - bar), y * (h_out - bar)) for x, y in corners]
    rings = [[at(*o, low), at(*o, high), at(*n, high), at(*n, low)] for o, n in zip(outer, inner)]
    closed_loop(b, rings, GOLD, [w] * 16, smooth=False)
    pin = [at(x, y, h) for h in (low, high - 0.002) for x, y in
           ((-0.004, -h_out + bar), (0.004, -h_out + bar), (0.004, h_out * 0.55), (-0.004, h_out * 0.55))]
    b.add(pin, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], GOLD, [w] * 8)


# ---------- 모자 ----------

HAT_BASE = S.hl(0.0, -0.022, 0.108)
HAT_PITCH = math.radians(12)   # 이마 쪽으로 숙인 정도
# 고깔 가운데 선: (좌우, 앞뒤, 높이), 반지름. 왼쪽 뒤로 접혀 귀 뒤로 처진다
HAT_SPINE = [
    ((0.000, 0.000, 0.000), 0.060),
    ((0.002, 0.004, 0.030), 0.055),
    ((0.008, 0.012, 0.062), 0.046),
    ((0.021, 0.024, 0.090), 0.037),
    ((0.042, 0.038, 0.108), 0.029),
    ((0.066, 0.052, 0.110), 0.022),
    ((0.087, 0.063, 0.098), 0.015),
    ((0.101, 0.070, 0.079), 0.009),
]
POM_R = 0.024


def build_hat(b):
    turn = Matrix.Rotation(HAT_PITCH, 3, "X")
    w = {"Head": 1}

    def place(p):
        return HAT_BASE + turn @ V(p)

    n = 14
    spine = [V(p) for p, _ in HAT_SPINE]
    rings = []
    for k, (_, r) in enumerate(HAT_SPINE):
        axis = (spine[min(k + 1, len(spine) - 1)] - spine[max(k - 1, 0)]).normalized() if k else V((0, 0, 1))
        side = (S.X - axis * axis.dot(S.X)).normalized() if abs(axis.x) < 0.95 else S.Y
        front = axis.cross(side)
        rings.append([place(spine[k] + side * (r * math.cos(2 * math.pi * i / n))
                            + front * (r * 0.92 * math.sin(2 * math.pi * i / n))) for i in range(n)])
    verts, faces = C.loft(rings)
    b.add(verts, faces, RED_CLOTH, w, smooth=True)

    brim, sides, count = [], 7, 18
    for i in range(count):
        a = 2 * math.pi * i / count
        out = V((math.cos(a), math.sin(a) * 0.94, 0.0))
        k = 1.12 if i % 2 else 0.94
        brim.append([place(out * (0.062 + 0.015 * k * math.cos(t)) + V((0, 0, 0.004 + 0.018 * k * math.sin(t))))
                     for t in (2 * math.pi * j / sides for j in range(sides))])
    closed_loop(b, brim, WHITE_FLUFF, w)

    pom = bpy.data.meshes.new("Pom")
    bm = C.bmesh.new()
    C.bmesh.ops.create_icosphere(bm, subdivisions=2, radius=POM_R)
    bm.to_mesh(pom)
    bm.free()
    tip = spine[-1] + (spine[-1] - spine[-2]).normalized() * POM_R * 0.6
    b.add([place(tip + v.co) for v in pom.vertices], [tuple(p.vertices) for p in pom.polygons], WHITE_FLUFF, w)


def build_costume(arm):
    material = C.make_material("SeungjilSanta", (1, 1, 1), roughness=0.85, vertex_color="Color")
    b = S.Builder()
    build_suit(b)
    build_hat(b)
    return b.build("SeungjilSantaMesh", [material], arm)


# ---------- 점검 ----------

def covered_points(cat):
    """옷이 덮어야 하는 몸 꼭짓점 번호(허리~목 앞, 앞다리 소매 안)."""
    torso = [r * S.TORSO_SEGS + i for r in range(5, 8) for i in range(S.TORSO_SEGS)]
    sleeve = [S.ring_body(c, S.X, S.Y, wx, wy, wy, n=14, power=2.1)[0] for c, wx, wy, _ in S.FRONT_LEG[1:4]]
    spots = {(round(p.x * side, 4), round(p.y, 4), round(p.z, 4)) for ring in sleeve for p in ring for side in (1, -1)}
    legs = [v.index for v in cat.data.vertices
            if (round(v.co.x, 4), round(v.co.y, 4), round(v.co.z, 4)) in spots]
    return torso + legs


def report_poke(arm, cat, suit):
    """클립마다 옷 밖으로 몸이 튀어나온 꼭짓점 수와 옷의 가장 낮은 높이를 찍는다."""
    covered = covered_points(cat)
    for name in S.CLIPS:
        poke, low, worst = 0, 1.0, 0.0
        for k in range(8):
            C.show_clip(arm, name, S.clip_frame(name, k / 8))
            graph = bpy.context.evaluated_depsgraph_get()
            suit_tree, cat_tree = (BVHTree.FromObject(o, graph) for o in (suit, cat))
            body = cat.evaluated_get(graph).data
            low = min(low, min(v.co.z for v in suit.evaluated_get(graph).data.vertices))
            for vi in covered:
                p, normal = body.vertices[vi].co, body.vertices[vi].normal
                under = suit_tree.ray_cast(p, -normal, 0.03)[3]
                shown = suit_tree.ray_cast(p, normal, 0.06)[0] is None and \
                    cat_tree.ray_cast(p + normal * 0.001, normal, 0.06)[0] is None
                if under is not None and shown:
                    poke += 1
                    worst = max(worst, under)
        print(f"POKE {name}: {poke}곳(가장 깊은 곳 {worst * 1000:.1f}mm), 옷 최저 높이 {low:+.3f}m")


SHEET_VIEWS = [(0, 8), (90, 8), (180, 24), (20, 70), (-50, 14)]


def render_sheets(arm, out_dir, names, size=260):
    """클립마다 한 장: 가로 = 앞·옆·뒤·위·비스듬히, 세로 = 두 시각."""
    os.makedirs(out_dir, exist_ok=True)
    tmp = bpy.app.tempdir
    for name in names:
        shot = S.POSE_SHOTS[name]
        tiles = []
        for t in (shot[0], (shot[0] + 0.5) % 1.0):
            C.show_clip(arm, name, S.clip_frame(name, t))
            for az, el in SHEET_VIEWS:
                tiles.append(C.render_view(os.path.join(tmp, f"{name}-{len(tiles)}.png"), shot[1], shot[2] * 1.05,
                                           az, el, resolution=(size, size)))
        n = len(SHEET_VIEWS)
        rows = "".join("".join(f"[{r * n + i}]" for i in range(n)) + f"hstack=inputs={n}[r{r}];" for r in range(2))
        S.ffmpeg_join(tiles, rows + "[r0][r1]vstack,format=rgb24[o]", os.path.join(out_dir, f"{name}.png"))


def render_previews(arm, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    S.apply_pose(arm, S.pose_stand())
    C.render_views(out_dir, "santa", (0, -0.03, 0.33), 1.10, resolution=(640, 640))
    C.render_view(os.path.join(out_dir, "santa-back.png"), (0, -0.03, 0.33), 1.10, 180, 24, resolution=(640, 640))
    C.render_view(os.path.join(out_dir, "santa-face.png"), tuple(S.HEAD_C + V((0, 0, 0.05))), 0.48, 0, 6,
                  resolution=(640, 640))
    S.apply_pose(arm, S.pose_sit())
    C.render_view(os.path.join(out_dir, "santa-sit.png"), (0, -0.02, 0.36), 1.0, 30, 10, resolution=(640, 640))
    render_night(arm, out_dir)


def render_night(arm, out_dir):
    """밤 맵 점검: 어두운 푸른 달빛만, 그리고 옆에 모닥불(따뜻한 점광원)이 있을 때."""
    night = C.srgb((52, 66, 104))
    S.set_floor(night, 0.5)
    background = next(n for n in bpy.context.scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*night, 1.0)
    for name, energy, color in (("KeySun", 0.7, (0.55, 0.68, 1.0)), ("RimSun", 0.5, (0.5, 0.65, 1.0))):
        light = bpy.data.objects[name].data
        light.energy, light.color = energy, color
    data = bpy.data.lights.new("Campfire", "POINT")
    data.color, data.energy = (1.0, 0.55, 0.22), 0.0
    C.link(bpy.data.objects.new("Campfire", data)).location = (1.0, -0.9, 0.5)
    S.apply_pose(arm, S.pose_stand())
    for label, watts in (("moon", 0.0), ("fire", 45.0)):
        data.energy = watts
        for view, az, el in (("front", 25, 14), ("back", 200, 30)):
            C.render_view(os.path.join(out_dir, f"santa-night-{label}-{view}.png"), (0, -0.03, 0.33), 1.10, az, el,
                          resolution=(480, 480))


def main():
    args = C.parse_args({"--sheets": {"default": None}, "--only": {"default": None}})
    C.reset_scene()
    arm, cat = S.build_model()
    suit = build_costume(arm)
    print("TRIS", C.tri_count([suit]))
    # 옷만 내보낸다: 몸은 잠시 뼈대에서 떼고, 클립은 아직 만들지 않았다
    cat.parent = None
    C.export_glb(args.out, [arm])
    cat.parent = arm
    if not (args.renders or args.sheets):
        return
    S.make_clips(arm, cat)
    report_poke(arm, cat, suit)
    C.setup_render()
    if args.renders:
        render_previews(arm, args.renders)
    if args.sheets:
        render_sheets(arm, args.sheets, args.only.split(",") if args.only else S.CLIPS)


if __name__ == "__main__":
    main()
