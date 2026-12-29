""""분신 씅질이" 두 맵(광장·거실)의 소품을 처음부터 만든다(맵 하나에 glb 하나).

    BLENDER_ARGS="--map clonePlaza" assets/blender/export.sh props_clone \
        apps/client/public/models/props-clonePlaza.glb --max-kb 600
    BLENDER_ARGS="--map cloneLiving" assets/blender/export.sh props_clone \
        apps/client/public/models/props-cloneLiving.glb --max-kb 600

glb 약속(kind 노드, `_body`, 좌표, 크기)은 props.py와 같다. 광장의 마을 소품은 props.py의 함수를 그대로 쓴다.
거실 가구는 마이룸 가구(furnitureModels.ts)의 모양과 색을 고양이에게 집채만 하게 키운 것이다.
"""

import json
import math
import os
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__를 남기지 않는다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

import common as C  # noqa: E402
import props as P  # noqa: E402

# 마이룸 가구의 색
WOOD, WOOD_LIGHT, WOOD_DARK = "#c98d55", "#e2b27a", "#a8704a"
CREAM, PINK, MINT, BLUE, YELLOW = "#fff3df", "#f7a9b8", "#9fd8c4", "#8db8e8", "#ffd46b"
RED, GREEN, WHITE, SKY = "#e4685f", "#63ad5b", "#ffffff", "#bfe6fb"
# 북어
FISH, FISH_DARK, GOLD = "#f4bf45", "#d99a2b", "#eab63c"
BOOKS = [RED, YELLOW, BLUE, MINT, PINK, "#a98bd6", CREAM, GREEN]


def panel(p, x0, x1, z0, z1, y, color):
    """앞(-Y)에서만 보이는 한 겹 사각형."""
    p.poly([(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], [(0, 1, 2, 3)], color)


def disc(p, x, z, r, y, color, seg=14, sz=1.0):
    """앞(-Y)에서만 보이는 한 겹 원(타원)."""
    pts = [(x + r * math.cos(2 * math.pi * i / seg), y, z + r * sz * math.sin(2 * math.pi * i / seg))
           for i in range(seg)]
    p.poly(pts, [tuple(range(seg))], color)


def fish(p, center, length, color=FISH, axis="x", tilt=0.0, thick=1.0, yaw=0.0, roll=0.0):
    """북어 한 마리: 납작한 몸통 + 갈라진 꼬리 + 눈. axis="x"면 옆으로 눕고 "z"면 머리를 위로 매단다."""
    cx, cy, cz = center
    a = math.radians(tilt)
    turn = math.radians(yaw)
    lean = math.radians(roll)

    def place(x, y, z):
        y, z = y * math.cos(lean) - z * math.sin(lean), y * math.sin(lean) + z * math.cos(lean)
        return (cx + x * math.cos(turn) - y * math.sin(turn), cy + x * math.sin(turn) + y * math.cos(turn), cz + z)

    def at(u, v, w=0.0):
        # u = 머리→꼬리, v = 등→배, w = 두께
        u, v = u * math.cos(a) - v * math.sin(a), u * math.sin(a) + v * math.cos(a)
        if axis == "x":
            return place(u * length, w, v * length)
        return place(v * length, w, -u * length)

    body = [(-0.5, 0.0), (-0.34, 0.12), (0.0, 0.14), (0.3, 0.045), (0.3, -0.045), (0.0, -0.13),
            (-0.34, -0.11)]
    tail = [(0.27, 0.03), (0.5, 0.15), (0.43, 0.0), (0.5, -0.15), (0.27, -0.03)]
    for shape, c, t in ((body, color, length * 0.07 * thick), (tail, FISH_DARK, length * 0.035 * thick)):
        n = len(shape)
        verts = [at(u, v, -t) for u, v in shape] + [at(u, v, t) for u, v in shape]
        faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
        faces += [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
        p.poly(verts, [tuple(reversed(f)) for f in faces], c)
    for s in (-1, 1):
        eye = at(-0.37, 0.03, s * length * 0.072 * thick)
        p.box((length * 0.05, 0.012, length * 0.05), eye, "#5a3b26", rot=(roll, 0, yaw))


def ring(p, x, y, z, r0, r1, color, seg=20):
    """위를 보는 납작한 고리."""
    pts, faces = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        pts.append((x + r1 * math.cos(a), y + r1 * math.sin(a), z))
        pts.append((x + r0 * math.cos(a), y + r0 * math.sin(a), z))
    for i in range(seg):
        a, b = 2 * i, 2 * ((i + 1) % seg)
        faces.append((a, b, b + 1, a + 1))
    p.poly(pts, faces, color)


# ---------- 함께 쓰는 북어 그릇 ----------

def build_bowl(k):
    """길을 막지 않는 그릇. 바닥 고리는 먹을 수 있는 거리, 위에 뜬 북어는 멀리서 알아보는 표시."""
    p = k.body
    ring(p, 0, 0, 0.022, 0.8, 1.0, YELLOW, seg=28)
    ring(p, 0, 0, 0.018, 0.72, 0.8, WHITE, seg=28)
    # 코앞에서 먹는 씅질이의 앞발·가슴이 덜 뚫리도록 낮고 좁게 둔다
    p.cyl(0.24, 0.15, (0, 0, 0.02), RED, seg=14, r2=0.34, smooth=False, caps=False)
    ring(p, 0, 0, 0.17, 0.27, 0.36, WHITE, seg=14)
    p.cyl(0.29, 0.02, (0, 0, 0.11), "#f6d58a", seg=14, smooth=False)
    # 셋을 둥글게 두고 옆구리를 바깥 위로 눕혀 어느 쪽에서 와도 물고기 모양이 보인다
    for i, color in enumerate((FISH, "#ffd45e", "#eaa92c")):
        a = i * 120 + 90
        at = (0.11 * math.cos(math.radians(a)), 0.11 * math.sin(math.radians(a)), 0.23 + i * 0.012)
        fish(p, at, 0.52, color=color, tilt=10, thick=1.5, yaw=a + 90, roll=-50)
    # 머리 위에 뜬 큰 북어(씅질이 키보다 높다)
    fish(p, (0, 0, 2.3), 1.25, color="#ffcf3f", thick=1.4)
    p.cyl(0.0, 0.2, (0, 0, 1.68), "#ff9d2e", seg=4, r2=0.14, smooth=False)


# ---------- 광장 ----------

def build_statue(k):
    """분수 연못 가운데 받침 위에 앉은 금빛 이장님."""
    p = k.body
    stone, pale, water = "#cfc8b8", "#ece6d6", "#8fd6f2"
    for sx, sy, x, y in ((3.9, 0.35, 0, -1.775), (3.9, 0.35, 0, 1.775), (0.35, 3.2, -1.775, 0), (0.35, 3.2, 1.775, 0)):
        p.box((sx, sy, 0.62), (x, y, 0.31), stone, bevel=0.05)
        p.box((sx + 0.06, sy + 0.06, 0.12), (x, y, 0.66), pale, bevel=0.03)
    p.box((3.2, 3.2, 0.42), (0, 0, 0.21), water)
    for x in (-1.775, 1.775):
        for y in (-1.775, 1.775):
            p.cyl(0.22, 0.3, (x, y, 0.72), PINK, seg=8, r2=0.3, smooth=False)
            p.sphere(0.24, (x, y, 1.1), GREEN, subdiv=1)
    p.box((1.9, 1.9, 0.55), (0, 0, 0.55), stone, bevel=0.06)
    p.box((1.5, 1.5, 1.3), (0, 0, 1.45), pale, bevel=0.07, taper=0.92)
    p.box((1.7, 1.7, 0.2), (0, 0, 2.18), stone, bevel=0.05)
    for s in (-1, 1):  # 네 면 명패 + 물줄기
        p.box((0.8, 0.05, 0.36), (0, s * 0.74, 1.45), GOLD)
        p.box((0.05, 0.8, 0.36), (s * 0.74, 0, 1.45), GOLD)
        fish(p, (0, s * 0.78, 1.45), 0.6, color="#fff0b8")
        p.beam((s * 0.95, 0, 0.95), (s * 1.35, 0, 1.0), 0.09, "#d4f2ff")
        p.beam((s * 1.35, 0, 1.0), (s * 1.55, 0, 0.45), 0.09, "#d4f2ff")
    cat, dim, eye = "#f0bd3e", "#d39a27", "#3f7d52"
    z = 2.28
    p.box((1.15, 1.25, 1.35), (0, 0.18, z + 0.68), cat, taper=(0.7, 0.62), bevel=0.2)
    for x in (-0.28, 0.28):
        p.box((0.28, 0.3, 1.15), (x, -0.42, z + 0.58), cat, bevel=0.07)
        p.box((0.34, 0.42, 0.18), (x, -0.5, z + 0.09), dim, bevel=0.06)
        p.sphere(0.42, (x * 1.9, 0.35, z + 0.4), cat, subdiv=2, scale=(0.75, 1.1, 1))
    hz = z + 1.86
    p.box((1.18, 0.92, 0.94), (0, -0.16, hz), cat, bevel=0.24)
    p.box((0.5, 0.2, 0.3), (0, -0.66, hz - 0.2), "#ffd972", bevel=0.08)
    p.box((0.14, 0.06, 0.1), (0, -0.77, hz - 0.11), "#b5663d")
    for s in (-1, 1):
        p.cyl(0.3, 0.72, (s * 0.37, -0.12, hz + 0.36), cat, seg=4, r2=0.0, rot=(0, s * 14, 45), smooth=False)
        p.box((0.26, 0.06, 0.2), (s * 0.27, -0.63, hz + 0.1), eye, bevel=0.03)
        p.box((0.07, 0.03, 0.18), (s * 0.27, -0.67, hz + 0.1), "#22301f")
        for dz, a in ((-0.14, 6), (-0.3, -10)):
            p.box((0.6, 0.03, 0.035), (s * 0.66, -0.66, hz + dz), WHITE, rot=(0, -s * a, 0))
    p.box((0.95, 0.7, 0.14), (0, -0.16, hz - 0.54), RED, bevel=0.05)  # 목걸이
    p.sphere(0.13, (0, -0.55, hz - 0.62), GOLD, subdiv=1)
    p.beam((0.1, 0.7, z + 0.2), (0.85, 0.7, z + 0.3), 0.24, cat)
    p.beam((0.85, 0.7, z + 0.3), (0.95, 0.2, z + 1.0), 0.22, cat)
    p.beam((0.95, 0.2, z + 1.0), (0.82, 0.05, z + 1.5), 0.2, dim)


def build_hedge_round(k):
    """둥근 덤불 여럿을 겹친 회양목(발자국 4x2). 마을 것은 각져서 멀리서 상자로 보인다."""
    p = k.body
    for x, y, z, r, color in (
        (-1.28, 0.0, 0.42, 0.6, "#5aa84f"), (-0.45, 0.14, 0.46, 0.66, "#6fbd63"),
        (0.45, -0.12, 0.45, 0.66, "#5aa84f"), (1.28, 0.02, 0.42, 0.6, "#6fbd63"),
        (-0.9, -0.34, 0.42, 0.46, "#80c96b"), (0.02, -0.38, 0.4, 0.46, "#80c96b"),
        (0.88, 0.34, 0.42, 0.46, "#80c96b"), (-0.05, 0.36, 0.5, 0.48, "#5aa84f"),
    ):
        p.sphere(r, (x, y, z - 0.08), color, subdiv=2, scale=(1, 1, 0.82))
    for i, (x, y, z) in enumerate((
        (-1.45, -0.3, 0.82), (-0.6, -0.42, 0.8), (-0.3, 0.3, 0.99), (0.5, -0.45, 0.86),
        (1.05, 0.2, 0.88), (1.6, -0.25, 0.66), (0.1, -0.74, 0.58), (-1.0, -0.66, 0.62),
    )):
        p.sphere(0.09, (x, y, z - 0.08), WHITE if i % 2 else YELLOW, subdiv=1)


def build_stall(k):
    p = k.body
    p.box((5.7, 1.5, 0.16), (0, -0.05, 1.3), WOOD_LIGHT, bevel=0.03)
    p.box((5.5, 1.35, 1.2), (0, 0.0, 0.62), WOOD)
    for x in (-1.9, 0.0, 1.9):
        p.box((1.6, 0.06, 0.8), (x, -0.7, 0.64), CREAM, bevel=0.02)
        fish(p, (x, -0.76, 0.64), 1.2)
    for x in (-2.75, 2.75):
        for y in (-0.75, 0.75):
            p.box((0.16, 0.16, 3.1), (x, y, 1.55), WOOD_DARK)
    # 줄무늬 천막(앞으로 기운다)
    for i in range(10):
        x = -2.7 + i * 0.6
        color = RED if i % 2 == 0 else CREAM
        p.box((0.6, 2.0, 0.12), (x, 0, 3.3), color, rot=(12, 0, 0))
        p.box((0.58, 0.06, 0.3), (x, -0.98, 2.94), color)
    for i in range(7):
        x = -2.1 + i * 0.7
        p.box((0.02, 0.02, 0.35), (x, -0.55, 2.83), "#8a6a48")
        fish(p, (x, -0.55, 2.32), 0.72, axis="z")
    for i, x in enumerate((-1.8, -0.4, 1.0, 2.1)):
        p.cyl(0.34, 0.22, (x, 0.1, 1.38), [MINT, YELLOW, PINK, BLUE][i], seg=10, r2=0.42, smooth=False)
        fish(p, (x, 0.1, 1.72), 0.7, tilt=20 if i % 2 else -16)


def build_rack(k):
    """북어 덕장: 낮은 받침 + 세모 틀 + 두 줄로 매단 북어. 틀 사이로 뒤가 보인다."""
    p = k.body
    p.box((3.8, 0.8, 0.22), (0, 0, 0.11), WOOD, bevel=0.04)
    p.box((3.6, 0.64, 0.06), (0, 0, 0.25), "#e5d3a1")
    for x in (-1.78, 1.78):
        for s in (-1, 1):
            p.beam((x, s * 0.36, 0.1), (x, 0, 2.5), 0.14, WOOD_DARK)
    for z in (1.55, 2.45):
        p.beam((-1.95, 0, z), (1.95, 0, z), 0.1, WOOD_LIGHT)
    for row, z in enumerate((2.0, 1.1)):
        for i in range(6):
            x = -1.45 + i * 0.58 + row * 0.12
            p.box((0.02, 0.02, 0.12), (x, 0, z + 0.42), "#8a6a48")
            fish(p, (x, 0, z), 0.74, axis="z", color=FISH if (i + row) % 2 else "#ffd45e")


def build_crates(k):
    p = k.body

    def crate(cx, cy, cz, s, h):
        p.box((s, s, h), (cx, cy, cz + h / 2), WOOD_LIGHT, bevel=0.03)
        for dz in (0.1, h - 0.1):
            p.box((s + 0.06, s + 0.06, 0.1), (cx, cy, cz + dz), WOOD)
        fish(p, (cx, cy - s / 2 - 0.02, cz + h / 2), s * 0.72)

    crate(-0.42, -0.35, 0, 0.95, 0.75)
    crate(0.45, 0.3, 0, 0.95, 0.75)
    crate(-0.3, 0.42, 0, 0.8, 0.65)
    crate(0.02, -0.02, 0.75, 0.9, 0.62)
    for i, x in enumerate((-0.2, 0.18)):
        fish(p, (x, -0.02 + i * 0.1, 1.46), 0.8, tilt=18 - i * 34)


def build_balloons(k):
    p = k.body
    p.box((0.7, 0.7, 0.3), (0, 0, 0.15), MINT, bevel=0.08)
    p.sphere(0.12, (0, 0, 0.36), GOLD, subdiv=1)
    balloons = [((0.0, 0.0, 3.6), RED), ((0.46, 0.1, 3.05), YELLOW), ((-0.44, 0.14, 3.15), BLUE),
                ((0.1, -0.44, 2.85), PINK), ((-0.14, 0.42, 2.65), MINT), ((-0.34, -0.3, 3.75), "#a98bd6")]
    for loc, color in balloons:
        p.sphere(0.36, loc, color, subdiv=2, scale=(1, 1, 1.2), smooth=True)
        p.beam((0, 0, 0.36), (loc[0], loc[1], loc[2] - 0.42), 0.018, WHITE)


def build_picnic(k):
    """밟고 지나가는 납작한 돗자리(씅질이 발이 잠기지 않는 두께)."""
    p = k.body
    n, size = 6, 3.8
    cell = size / n
    for i in range(n):
        for j in range(n):
            x, y = -size / 2 + i * cell, -size / 2 + j * cell
            color = "#ef8f86" if (i + j) % 2 == 0 else CREAM
            p.poly([(x, y, 0.014), (x + cell, y, 0.014), (x + cell, y + cell, 0.014), (x, y + cell, 0.014)],
                   [(0, 1, 2, 3)], color)
    ring(p, 0.8, 0.6, 0.02, 0.0, 0.55, WHITE, seg=14)
    fish(p, (0.8, 0.6, 0.06), 0.8, thick=0.5)
    ring(p, -0.9, -0.7, 0.02, 0.0, 0.42, BLUE, seg=14)
    ring(p, -0.9, -0.7, 0.026, 0.0, 0.3, WHITE, seg=14)


# ---------- 거실: 벽 ----------

WALL_H = 9.0
# 벽 면은 칸(1m)의 안쪽 경계보다 뒤에 둔다: 벽에 붙은 씅질이의 코가 덜 묻힌다
WALL_Y = -0.2


def wall_base(p):
    y = WALL_Y
    panel(p, -2.5, 2.5, 0.0, 0.32, y, WOOD_DARK)
    panel(p, -2.5, 2.5, 0.32, 2.5, y, "#f0cf9f")
    for i in range(5):  # 아랫벽 판자 장식
        x = -2.0 + i * 1.0
        panel(p, x - 0.36, x + 0.36, 0.62, 2.2, y - 0.012, "#f8ddb4")
    panel(p, -2.5, 2.5, 2.5, 2.74, y - 0.02, WOOD)
    stripes = 10
    for i in range(stripes):  # 벽지
        x = -2.5 + i * 0.5
        panel(p, x, x + 0.5, 2.74, 8.4, y, "#fdeed3" if i % 2 else "#f9e2c2")
    for row, z in enumerate((3.9, 5.5, 7.1)):  # 벽지의 작은 북어 무늬 대신 점
        for i in range(5):
            disc(p, -2.25 + i * 1.0 + (0.5 if row % 2 else 0), z, 0.09, y - 0.008, "#f0c79a", seg=8)
    panel(p, -2.5, 2.5, 8.4, 8.62, y - 0.02, WOOD_LIGHT)
    panel(p, -2.5, 2.5, 8.62, WALL_H, y, WHITE)


def build_wall(k):
    wall_base(k.body)


def build_wall_window(k):
    p = k.body
    wall_base(p)
    y = WALL_Y
    panel(p, -1.62, 1.62, 2.95, 6.85, y - 0.03, WHITE)
    panel(p, -1.45, 1.45, 4.2, 6.68, y - 0.04, "#a9dcfa")
    panel(p, -1.45, 1.45, 3.12, 4.2, y - 0.04, "#d8f1fd")
    for x, z, r in ((-0.75, 5.75, 0.3), (-0.45, 5.85, 0.36), (-0.12, 5.72, 0.27), (0.7, 4.75, 0.25), (0.98, 4.82, 0.3)):
        disc(p, x, z, r, y - 0.05, WHITE, sz=0.7)
    for x, z, r in ((-0.9, 3.12, 0.62), (0.15, 3.12, 0.48), (1.0, 3.12, 0.6)):  # 창밖 나무
        pts = [(x + r * math.cos(math.pi * i / 8), y - 0.055, z + r * math.sin(math.pi * i / 8)) for i in range(9)]
        pts = [(max(-1.45, min(1.45, a)), b, c) for a, b, c in pts]
        p.poly(pts, [tuple(range(9))], "#8fd07a")
    panel(p, -0.05, 0.05, 3.12, 6.68, y - 0.06, WHITE)
    panel(p, -1.45, 1.45, 4.85, 4.95, y - 0.061, WHITE)
    panel(p, -1.8, 1.8, 2.82, 3.02, y - 0.07, WOOD_LIGHT)
    for s in (-1, 1):  # 커튼
        for i, c in enumerate((PINK, "#fbc3cd", PINK)):
            x0 = s * (1.45 + i * 0.26)
            x1 = s * (1.45 + (i + 1) * 0.26)
            panel(p, min(x0, x1), max(x0, x1), 2.9, 7.05, y - 0.08 - i % 2 * 0.01, c)
        panel(p, s * 1.82 - 0.4, s * 1.82 + 0.4, 4.1, 4.34, y - 0.1, YELLOW)
    panel(p, -2.4, 2.4, 7.05, 7.2, y - 0.1, WOOD_DARK)


def cat_portrait(p, x, z, s, y):
    """액자 속 씅질이: 검정 얼굴, 크고 뾰족한 귀, 초록 눈, 흰 수염."""
    fur, eye = "#2b2933", "#8dff5a"
    disc(p, x, z - s * 0.75, s * 0.62, y, fur, sz=0.75)
    disc(p, x, z, s * 0.62, y - 0.006, fur, sz=0.86)
    for d in (-1, 1):
        tri = [(x + d * s * 0.62, z + s * 0.1), (x + d * s * 0.58, z + s * 0.98), (x + d * s * 0.08, z + s * 0.46)]
        if d < 0:
            tri = list(reversed(tri))
        p.poly([(a, y - 0.009, b) for a, b in tri], [(0, 1, 2)], fur)
        disc(p, x + d * s * 0.25, z + s * 0.06, s * 0.14, y - 0.012, eye, seg=10)
        disc(p, x + d * s * 0.25, z + s * 0.06, s * 0.04, y - 0.018, fur, seg=6, sz=2.4)
        for dz in (-0.14, -0.28):
            panel(p, min(x + d * s * 0.3, x + d * s * 0.85), max(x + d * s * 0.3, x + d * s * 0.85),
                  z + s * dz, z + s * (dz + 0.035), y - 0.018, WHITE)
    disc(p, x, z - s * 0.17, s * 0.07, y - 0.018, PINK, seg=6)


def build_wall_photo(k):
    p = k.body
    wall_base(p)
    y = WALL_Y
    frames = [(-0.55, 5.0, 2.5, 3.0, GOLD, "#bfe6fb"), (1.55, 5.75, 1.2, 1.3, RED, CREAM),
              (1.55, 4.05, 1.2, 1.2, MINT, "#ffe1e8")]
    for x, z, w, h, frame, back in frames:
        panel(p, x - w / 2, x + w / 2, z - h / 2, z + h / 2, y - 0.03, frame)
        panel(p, x - w / 2 + 0.14, x + w / 2 - 0.14, z - h / 2 + 0.14, z + h / 2 - 0.14, y - 0.04, back)
    cat_portrait(p, -0.55, 5.05, 0.95, y - 0.05)
    cat_portrait(p, 1.55, 5.75, 0.4, y - 0.05)
    # 작은 액자에는 북어 그림
    panel(p, 1.2, 1.85, 3.98, 4.14, y - 0.05, FISH)
    p.poly([(1.82, y - 0.05, 4.06), (2.0, y - 0.05, 3.88), (2.0, y - 0.05, 4.24)], [(0, 1, 2)], FISH_DARK)


def build_wall_door(k):
    p = k.body
    wall_base(p)
    y = WALL_Y
    panel(p, -1.75, 1.75, 0.0, 6.4, y - 0.03, WOOD)
    panel(p, -1.52, 1.52, 0.0, 6.18, y - 0.04, "#fff8ec")
    for z0, z1 in ((3.55, 5.8), (1.95, 3.2)):
        for x0, x1 in ((-1.2, -0.15), (0.15, 1.2)):
            panel(p, x0, x1, z0, z1, y - 0.05, "#f2e3c8")
    disc(p, 1.15, 3.4, 0.14, y - 0.07, GOLD)
    # 고양이 문
    panel(p, -0.62, 0.62, 0.22, 1.55, y - 0.06, WOOD_LIGHT)
    panel(p, -0.48, 0.48, 0.34, 1.36, y - 0.07, MINT)


# ---------- 거실: 가구 ----------

def legs(p, x, y, h, r, color=WOOD_DARK):
    for sx in (-x, x):
        for sy in (-y, y):
            p.cyl(r * 0.75, h, (sx, sy, 0), color, seg=10, r2=r)


def seat(k, w, cushions, body, soft):
    """마이룸 소파(seat)를 키운 것. 바깥 폭 w, 깊이 3.6, 등받이 뒤가 +Y."""
    p = k.body
    d = 3.6
    legs(p, w / 2 - 0.45, d / 2 - 0.45, 0.45, 0.2)
    p.box((w - 0.06, d - 0.06, 0.95), (0, 0, 0.9), body, bevel=0.22)
    p.box((w - 0.2, 0.95, 3.0), (0, d / 2 - 0.5, 2.7), body, bevel=0.42, smooth=True)
    arm = 0.95
    for s in (-1, 1):
        p.box((arm, d, 1.95), (s * (w / 2 - arm / 2), 0, 1.45), body, bevel=0.4, smooth=True)
    inner = w - 2 * arm
    cw = inner / cushions
    for i in range(cushions):
        x = -inner / 2 + cw * (i + 0.5)
        p.box((cw - 0.06, d - 1.0, 0.7), (x, -0.4, 1.66), soft, bevel=0.24, smooth=True)
        p.box((cw - 0.12, 0.65, 1.7), (x, d / 2 - 1.15, 2.85), soft, rot=(-7, 0, 0), bevel=0.28, smooth=True)


def build_sofa(k):
    seat(k, 11.6, 3, "#6fa9dc", "#b4d9f4")
    p = k.body
    p.box((1.5, 0.55, 1.45), (-4.05, 0.25, 2.65), YELLOW, rot=(0, -14, 0), bevel=0.26, smooth=True)
    p.box((1.5, 0.55, 1.45), (4.05, 0.25, 2.65), PINK, rot=(0, 14, 0), bevel=0.26, smooth=True)
    # 뒤판: 남쪽 통로에서 보는 면이 밋밋하지 않게
    for x in (-3.6, 0.0, 3.6):
        p.box((3.2, 0.08, 1.9), (x, 1.76, 2.35), "#8ec0e8", bevel=0.03)


def build_armchair(k):
    seat(k, 3.6, 1, "#f0ab52", "#ffd68e")


def build_tv(k):
    p = k.body
    legs(p, 4.45, 0.55, 0.4, 0.18)
    p.box((9.6, 1.6, 1.6), (0, 0, 1.2), WOOD, bevel=0.12)
    p.box((9.8, 1.75, 0.2), (0, 0, 2.05), WOOD_LIGHT, bevel=0.06)
    for x in (-3.3, 3.3):
        p.box((2.6, 0.1, 1.0), (x, -0.83, 1.2), WOOD_LIGHT, bevel=0.04)
        p.sphere(0.13, (x, -0.93, 1.2), YELLOW, subdiv=2)
    panel(p, -1.55, 1.55, 0.7, 1.7, -0.81, "#8a5e3f")
    p.box((2.4, 0.5, 0.35), (0, -0.6, 0.9), CREAM, bevel=0.06)
    p.box((2.2, 0.6, 0.2), (0, 0.1, 2.25), "#6b6577", bevel=0.05)
    p.box((0.6, 0.3, 0.6), (0, 0.15, 2.55), "#6b6577")
    p.box((8.4, 0.45, 4.3), (0, 0.15, 4.75), "#6b6577", bevel=0.12)
    y = -0.09
    panel(p, -3.95, 3.95, 2.85, 6.65, y, "#9fd8f8")
    panel(p, -3.95, 3.95, 2.85, 4.6, y - 0.004, "#cdeefd")
    for x, r in ((-2.4, 1.3), (0.6, 0.9), (2.7, 1.2)):
        pts = [(max(-3.95, min(3.95, x + r * 1.3 * math.cos(math.pi * i / 10))), y - 0.01,
                2.85 + r * math.sin(math.pi * i / 10)) for i in range(11)]
        p.poly(pts, [tuple(range(11))], "#8fce6e")
    disc(p, 2.7, 5.8, 0.45, y - 0.012, "#ffe27a")
    cat_portrait(p, -1.0, 4.65, 1.05, y - 0.02)
    # 화면 속 북어
    for x, z in ((1.0, 4.4), (1.9, 3.6)):
        panel(p, x - 0.45, x + 0.3, z - 0.14, z + 0.14, y - 0.02, FISH)
        p.poly([(x + 0.25, y - 0.022, z), (x + 0.6, y - 0.022, z - 0.3), (x + 0.6, y - 0.022, z + 0.3)],
               [(0, 1, 2)], FISH_DARK)
    for x in (-4.55, 4.55):  # 스피커
        p.box((0.7, 0.8, 1.7), (x, 0.1, 3.0), WOOD_LIGHT, bevel=0.14)
        for z, r in ((2.65, 0.24), (3.35, 0.16)):
            disc(p, x, z, r, -0.31, "#6b6577")


def build_bookshelf(k):
    p = k.body
    w, d, h = 5.7, 1.5, 7.4
    # 뒤판·선반은 옆판보다 조금 들여 겹친 면이 깜빡이지 않게 한다
    p.box((w - 0.1, 0.16, h - 0.1), (0, d / 2 - 0.11, h / 2), WOOD_DARK)
    for s in (-1, 1):
        p.box((0.25, d, h), (s * (w / 2 - 0.125), 0, h / 2), WOOD, bevel=0.06)
    shelves = (0.15, 2.0, 3.85, 5.65, h - 0.15)
    for z in shelves:
        p.box((w - 0.06, d - 0.08, 0.24), (0, 0, z), WOOD_LIGHT, bevel=0.05)
    for row, z in enumerate(shelves[:-1]):
        x = -w / 2 + 0.35
        end = [1.1, 0.4, 1.35, 0.9][row]  # 장식 앞에서 끝낸다
        i = 0
        while True:
            n = i * 7 + row * 5
            bw = 0.24 + (n % 3) * 0.07
            if x + bw > end:
                break
            bh = 1.05 + (n % 4) * 0.13
            p.box((bw, 1.0, bh), (x + bw / 2, -0.05, z + 0.12 + bh / 2), BOOKS[(i * 3 + row) % len(BOOKS)])
            x += bw + 0.03
            i += 1
    # 빈 자리의 장식
    p.cyl(0.36, 0.5, (1.55, -0.1, 2.12), "#d97f55", seg=10, r2=0.46, smooth=False)
    p.sphere(0.5, (1.55, -0.1, 3.0), GREEN, subdiv=1)
    p.sphere(0.55, (1.95, -0.1, 4.52), YELLOW, subdiv=2)
    fish(p, (1.8, -0.4, 6.15), 1.5, tilt=12)
    p.box((1.1, 1.0, 0.5), (1.7, -0.05, 0.52), MINT, bevel=0.1)


def build_shelf(k):
    """낮은 칸막이 선반. 앞뒤 어느 쪽에서 봐도 칸이 있다."""
    p = k.body
    w, d, h = 5.7, 0.82, 3.3
    p.box((w - 0.1, 0.1, h - 0.2), (0, 0, h / 2), MINT)
    for i in range(4):
        x = -w / 2 + 0.1 + i * (w - 0.2) / 3
        p.box((0.2, d, h), (x, 0, h / 2), WOOD_LIGHT, bevel=0.05)
    for z in (0.12, 1.65, h - 0.1):
        p.box((w - 0.06, d - 0.04, 0.2), (0, 0, z), WOOD_LIGHT, bevel=0.05)
    items = [RED, YELLOW, BLUE, PINK, "#a98bd6", GREEN]
    for s in (-1, 1):
        y = s * 0.24
        for col in range(3):
            cx = -1.83 + col * 1.83
            for row, z in enumerate((0.22, 1.75)):
                c = items[(col * 2 + row + (s > 0) * 3) % len(items)]
                kind = (col + row + (s > 0)) % 3
                if kind == 0:
                    for j in range(3):
                        bh = 0.85 + (j % 2) * 0.2
                        p.box((0.26, 0.34, bh), (cx - 0.4 + j * 0.34, y, z + bh / 2), items[(col + j + row) % 6])
                elif kind == 1:
                    p.sphere(0.34, (cx, y * 0.9, z + 0.34), c, subdiv=1, scale=(1, 0.6, 1))
                else:
                    p.box((1.0, 0.34, 0.7), (cx, y, z + 0.35), c, bevel=0.08)


def build_bed(k):
    p = k.body
    legs(p, 2.55, 2.55, 0.5, 0.26)
    p.box((5.7, 5.6, 0.7), (0, -0.05, 0.8), WOOD, bevel=0.12)
    p.box((5.8, 0.4, 3.1), (0, 2.7, 1.85), WOOD_LIGHT, bevel=0.2)
    p.box((4.8, 0.14, 1.3), (0, 2.46, 2.5), WOOD, bevel=0.06)
    p.box((5.8, 0.34, 1.4), (0, -2.75, 0.95), WOOD_LIGHT, bevel=0.14)
    p.box((5.3, 5.15, 0.8), (0, 0, 1.45), CREAM, bevel=0.26, smooth=True)
    p.box((5.6, 3.6, 0.75), (0, -0.8, 1.66), "#8fb9e6", bevel=0.3, smooth=True)
    p.box((5.66, 0.66, 0.8), (0, 0.8, 1.68), "#dcecff", bevel=0.3, smooth=True)
    for x in (-1.7, 0.0, 1.7):
        for y in (-1.8, -0.5):
            p.cyl(0.28, 0.03, (x, y, 2.04), YELLOW, seg=10, smooth=False)
    for x in (-1.35, 1.35):
        p.box((2.1, 1.1, 0.5), (x, 1.75, 2.0), WHITE, rot=(9, 0, 0), bevel=0.24, smooth=True)


def build_table(k):
    """높은 탁자: 다리 넷 + 테두리. 가운데가 비어 있어 위에서도 밑의 씅질이가 보인다."""
    p = k.body
    for x in (-3.5, 3.5):
        for y in (-2.5, 2.5):
            p.cyl(0.24, 2.75, (x, y, 0), WOOD, seg=10, r2=0.34)
            p.cyl(0.36, 0.12, (x, y, 0), WOOD_DARK, seg=10, smooth=False)
    for y in (-2.65, 2.65):
        p.box((7.8, 0.42, 0.24), (0, y, 2.86), WOOD_LIGHT, bevel=0.08)
    for x in (-3.69, 3.69):
        p.box((0.42, 4.9, 0.24), (x, 0, 2.86), WOOD_LIGHT, bevel=0.08)
    p.cyl(0.34, 0.42, (3.0, -2.0, 2.98), BLUE, seg=12, r2=0.42, smooth=False)
    p.cyl(0.36, 0.02, (3.0, -2.0, 3.395), "#8bbf6a", seg=12, smooth=False)


def build_cattower(k):
    p = k.body
    soft, sisal, band = "#f3dcc0", "#d9ab68", "#eac48a"

    def post(x, y, z0, z1, r):
        p.cyl(r, z1 - z0, (x, y, z0), sisal, seg=12, smooth=False)
        z = z0 + 0.2
        while z < z1 - 0.15:
            p.cyl(r + 0.035, 0.11, (x, y, z), band, seg=12, smooth=False, caps=False)
            z += 0.38

    def shelf(r, x, y, z):
        p.cyl(r, 0.24, (x, y, z - 0.3), "#c9a07a", seg=16, smooth=False)
        p.cyl(r - 0.06, 0.18, (x, y, z - 0.08), soft, seg=16, r2=r - 0.14, smooth=False)

    p.box((2.8, 2.8, 0.3), (0, 0, 0.15), "#c9a07a", bevel=0.1)
    p.box((2.55, 2.55, 0.08), (0, 0, 0.33), soft, bevel=0.02)
    post(0, 0.25, 0.3, 4.9, 0.3)
    post(-0.8, -0.6, 0.3, 1.9, 0.2)
    post(0.85, 0.6, 0.3, 3.5, 0.2)
    shelf(0.68, -0.75, -0.65, 2.15)
    shelf(0.68, 0.72, 0.68, 3.75)
    shelf(1.3, 0, 0.1, 5.3)
    ring(p, 0, 0.1, 5.42, 0.95, 1.22, PINK, seg=18)
    post(0, 0.55, 5.3, 6.4, 0.18)
    shelf(0.6, 0, 0.55, 6.75)
    p.beam((0.6, -0.8, 5.0), (0.6, -0.8, 3.9), 0.035, "#6b6577")
    p.sphere(0.24, (0.6, -0.8, 3.72), RED, subdiv=2)
    p.sphere(0.27, (0.8, -0.8, 0.62), BLUE, subdiv=2)


def build_plant(k):
    p = k.body
    p.cyl(0.62, 1.25, (0, 0, 0.02), "#d97f55", seg=14, r2=0.85, smooth=False)
    p.cyl(0.93, 0.28, (0, 0, 1.2), "#eb9668", seg=14, smooth=False)
    p.cyl(0.8, 0.05, (0, 0, 1.45), "#8a6448", seg=14, smooth=False)
    p.cyl(0.1, 1.9, (0, 0, 1.45), "#7a9a4e", seg=8)
    greens = ["#4f9e55", "#6fbd63", "#8ad07a"]
    for i in range(15):
        tier = 0 if i < 7 else 1 if i < 12 else 2
        a = i * 2.4
        out = (0.62, 0.45, 0.16)[tier]
        z = (2.35, 3.25, 4.15)[tier]
        lift = (-22, -45, -68)[tier]
        p.sphere(0.62, (out * math.cos(a), out * math.sin(a), z), greens[(i + tier) % 3], subdiv=1,
                 scale=(1.0, 0.55, 0.22), rot=(0, lift, math.degrees(a)))


def build_floorlamp(k):
    p = k.body
    p.cyl(0.42, 0.18, (0, 0, 0), WOOD_DARK, seg=14, smooth=False)
    p.cyl(0.08, 5.6, (0, 0, 0.15), WOOD, seg=8)
    p.sphere(0.18, (0, 0, 5.6), YELLOW, subdiv=1)
    p.cyl(0.95, 1.35, (0, 0, 5.55), "#ffe6a3", seg=16, r2=0.55, smooth=False, caps=False)
    ring(p, 0, 0, 6.9, 0.0, 0.55, "#fff5cf", seg=16)
    for r, z in ((0.96, 5.55), (0.56, 6.86)):
        p.cyl(r, 0.09, (0, 0, z), "#e9a94f", seg=16, smooth=False, caps=False)
    p.beam((0.6, 0.3, 5.5), (0.6, 0.3, 4.6), 0.03, WOOD_DARK)
    p.sphere(0.13, (0.6, 0.3, 4.55), RED, subdiv=1)


def build_cushion(k):
    p = k.body
    for i in range(10):
        a = i * math.pi / 5
        p.sphere(0.48, (0.92 * math.cos(a), 0.92 * math.sin(a), 0.33), CREAM if i % 2 else PINK,
                 subdiv=2, scale=(1, 1, 0.62), smooth=True)
    p.sphere(0.95, (0, 0, 0.36), "#fbc3cd", subdiv=2, scale=(1.05, 1.05, 0.5), smooth=True)
    p.sphere(0.17, (0, 0, 0.83), RED, subdiv=1, scale=(1, 1, 0.6))


def build_box(k):
    p = k.body
    card, tape, dark = "#dcae72", "#f3dba8", "#c2925a"
    p.box((2.75, 2.75, 2.05), (0, 0, 1.03), card, bevel=0.05)
    p.box((2.78, 0.55, 0.04), (0, 0, 2.08), tape)
    for s in (-1, 1):
        p.box((0.05, 0.55, 0.65), (s * 1.39, 0, 1.75), tape)
        p.box((2.79, 0.03, 0.05), (0, 0, 2.065 + s * 0.001), dark)
        fish(p, (0, s * 1.4, 0.95), 1.7, color="#a8693c")
    p.box((0.7, 0.03, 0.42), (0.75, -1.39, 1.6), WHITE)


def build_books(k):
    p = k.body
    for i, (w, d, color, a) in enumerate(((1.85, 1.6, BLUE, 4), (1.65, 1.45, RED, -9), (1.45, 1.3, GREEN, 13))):
        z = 0.02 + i * 0.47
        p.box((w, d, 0.08), (0, 0, z + 0.04), color, rot=(0, 0, a))
        p.box((w - 0.12, d - 0.08, 0.3), (0.05, 0, z + 0.23), CREAM, rot=(0, 0, a))
        p.box((w, d, 0.08), (0, 0, z + 0.42), color, rot=(0, 0, a))


def build_yarn(k):
    p = k.body

    def stripes(f):
        c = f.calc_center_median()
        return "#f2788a" if int((c.z + c.x * 0.6 + 8) / 0.22) % 2 else "#fba3b1"

    p.sphere(0.92, (0, 0, 0.95), stripes, subdiv=3)
    for rot in ((28, 0, 0), (-40, 25, 0)):
        pts = [(0.94 * math.cos(2 * math.pi * i / 18), 0.94 * math.sin(2 * math.pi * i / 18), 0) for i in range(19)]
        m = P.trs((0, 0, 0.95), rot)
        for a, b in zip(pts, pts[1:]):
            p.beam(m @ P.V(a), m @ P.V(b), 0.07, "#fff0f2")
    p.beam((0.6, -0.6, 0.4), (0.95, -0.85, 0.06), 0.08, "#f2788a")


def build_mug(k):
    p = k.body
    p.cyl(0.66, 2.05, (-0.12, 0, 0.02), WHITE, seg=16, r2=0.74, smooth=True)
    p.cyl(0.76, 0.14, (-0.12, 0, 2.0), "#ef8f86", seg=16, smooth=False, caps=False)
    ring(p, -0.12, 0, 2.141, 0.0, 0.68, "#c98f63", seg=16)
    ring(p, -0.12, 0, 2.145, 0.62, 0.76, "#ef8f86", seg=16)
    for a, b in (((0.55, 0, 1.65), (0.92, 0, 1.55)), ((0.92, 0, 1.55), (0.92, 0, 0.75)), ((0.92, 0, 0.75), (0.52, 0, 0.55))):
        p.beam(a, b, 0.2, "#ef8f86", depth=0.3, bevel=0.05)
    fish(p, (-0.12, -0.74, 1.05), 0.95)
    fish(p, (-0.12, 0.74, 1.05), 0.95)


def build_slipper(k):
    p = k.body
    for x, y, a in ((-0.66, 0.05, 8), (0.66, -0.12, -6)):
        p.box((1.15, 2.6, 0.3), (x, y, 0.15), "#fbc3cd", rot=(0, 0, a), bevel=0.14, smooth=True)
        m = P.trs((x, y, 0), (0, 0, a))
        toe = m @ P.V((0, -0.58, 0.3))
        p.sphere(0.6, toe, PINK, subdiv=2, scale=(0.98, 1.15, 0.85), rot=(0, 0, a), smooth=True)
        for dx in (-0.24, 0.24):
            ear = m @ P.V((dx, -0.62, 0.66))
            p.cyl(0.17, 0.26, ear, PINK, seg=4, r2=0.0, rot=(0, 0, a + 45), smooth=False)


# ---------- 맵별 목록 ----------

PLAZA = [
    ("fence", P.build_fence), ("tree", P.build_tree), ("bench", P.build_bench_pink),
    ("hedge", build_hedge_round), ("flowerbed", P.build_flowerbed), ("lamp", P.build_lamp_box),
    ("billboard", P.build_billboard), ("sign_bugeo", P.build_sign_bugeo),
    ("clone_bowl", build_bowl), ("clone_statue", build_statue), ("clone_stall", build_stall),
    ("clone_rack", build_rack), ("clone_crates", build_crates), ("clone_balloons", build_balloons),
    ("clone_picnic", build_picnic),
]

LIVING = [
    ("clone_bowl", build_bowl), ("clone_wall", build_wall), ("clone_wall_window", build_wall_window),
    ("clone_wall_door", build_wall_door), ("clone_wall_photo", build_wall_photo),
    ("clone_table", build_table), ("clone_sofa", build_sofa), ("clone_armchair", build_armchair),
    ("clone_tv", build_tv), ("clone_bookshelf", build_bookshelf), ("clone_shelf", build_shelf),
    ("clone_bed", build_bed), ("clone_cattower", build_cattower), ("clone_plant", build_plant),
    ("clone_floorlamp", build_floorlamp), ("clone_cushion", build_cushion), ("clone_box", build_box),
    ("clone_books", build_books), ("clone_yarn", build_yarn), ("clone_mug", build_mug),
    ("clone_slipper", build_slipper),
]

KINDS = {"clonePlaza": PLAZA, "cloneLiving": LIVING}


def load_maps():
    """packages/shared의 게임 맵을 tsx로 읽는다(빠진 kind 검사와 조감 렌더용)."""
    tsx = sorted(P.glob.glob(os.path.join(P.ROOT, "node_modules/.pnpm/tsx@*/node_modules/tsx/dist/cli.mjs")))
    code = ("import { CLONE_MAPS } from './packages/shared/src/maps/clone.ts';"
            "import { PROP_FOOTPRINTS } from './packages/shared/src/maps/types.ts';"
            "console.log(JSON.stringify({ maps: CLONE_MAPS, footprints: PROP_FOOTPRINTS }));")
    out = subprocess.run(["node", tsx[-1], "-e", code], cwd=P.ROOT, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def main():
    args = C.parse_args({"--map": {"required": True, "choices": list(KINDS)}})
    C.reset_scene()
    # 마을 소품(전광판·간판)의 글자 면 재질까지 박승마을 것을 쓴다. 안 쓰는 재질은 내보내지 않는다
    mats = P.make_materials("parkseung")
    nodes = []
    for name, fn in KINDS[args.map]:
        k = P.Kind(name, mats)
        fn(k)
        node = k.finish()
        # 벽은 `_glow` 층(빛 없이 색 그대로)으로 낸다: 조명 층이면 9m 벽이 방 절반에 그림자를 드리운다
        if name.startswith("clone_wall"):
            for child in node.children:
                child.name = f"{name}_glow"
        nodes.append(node)

    data = load_maps()
    m = data["maps"][args.map]
    used = {p["kind"] for p in m["props"]}
    built = {n.name for n in nodes}
    if used != built:
        raise SystemExit(f"맵과 모델의 kind가 다르다: 모델 없음 {used - built}, 안 씀 {built - used}")
    P.report(nodes, data["footprints"])
    C.export_glb(args.out, nodes)

    if args.renders:
        os.makedirs(args.renders, exist_ok=True)
        C.setup_render(resolution=(1400, 1000))
        bpy.data.objects["RenderFloor"].hide_render = True
        P.SURFACE_COLORS.update({"wood": "#e8c795", "rug": "#f4b9a8"})
        P.map_render(os.path.join(args.renders, f"props-{args.map}-map.png"), nodes,
                     {n.name: n for n in nodes}, {**m, "heightAt": "flat", "decorationSlots": []},
                     res=(1400, 1000), az=0, el=58, size=36)


if __name__ == "__main__":
    main()
