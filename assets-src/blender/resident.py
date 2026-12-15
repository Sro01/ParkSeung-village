"""주민 캐릭터(남/여) 모델·리그·클립·렌더를 처음부터 만든다.

    blender -b -P assets-src/blender/resident.py -- --variant male \
        --out apps/client/public/models/resident-male.glb --renders assets-src/blender/renders

블록형(로블록스풍) 독자 디자인. 옷은 파츠 표시·재질 색으로 갈아입는다(Top·Bottom·Hat 재질은 흰색에 가깝다).
남/여는 파츠·본·클립 이름이 같고 체형·머리 모양만 다르다.
"""

import math
import os
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True  # 저장소에 __pycache__를 남기지 않는다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402

V = Vector

# ---------- 체형 ----------

BODY = {
    "male": {
        "torso_w": 0.58, "torso_d": 0.30, "torso_taper": 1.08, "hips_w": 0.56,
        "arm_w": 0.18, "arm_d": 0.19, "leg_w": 0.21, "leg_d": 0.22, "leg_x": 0.135,
        "head": (0.40, 0.38, 0.40), "neck": (0.17, 0.15),
    },
    "female": {
        "torso_w": 0.48, "torso_d": 0.27, "torso_taper": 0.98, "hips_w": 0.50,
        "arm_w": 0.145, "arm_d": 0.16, "leg_w": 0.19, "leg_d": 0.20, "leg_x": 0.12,
        "head": (0.38, 0.36, 0.38), "neck": (0.14, 0.13),
    },
}

# 공통 높이(m). 블렌더 좌표: 위 +Z, 앞 -Y, 왼쪽 +X
SOLE, ANKLE, KNEE, HIP = 0.0, 0.10, 0.42, 0.78
HIPS_BOTTOM, HIPS_TOP = 0.68, 0.88
TORSO_BOTTOM, TORSO_TOP = 0.82, 1.34
SHOULDER, ELBOW, WRIST, HAND_END = 1.27, 1.03, 0.80, 0.66
NECK_BOTTOM, HEAD_BOTTOM = 1.32, 1.40
SHORT_SLEEVE_END, SHORT_PANTS_END = 1.12, 0.50

# 기본 색(sRGB). 옷·모자 재질은 클라이언트가 색을 덮어쓰므로 흰색에 가깝게 두되,
# 압축(dedup)에서 한 재질로 합쳐지지 않게 값을 조금씩 다르게 둔다.
SKIN = "#c98e62"
HAIR = "#3a2a20"
SHOES = "#2d2c33"
TOP_BASE = (0.95, 0.95, 0.95)
BOTTOM_BASE = (0.94, 0.94, 0.94)
HAT_BASE = (0.93, 0.93, 0.93)
EYE = C.srgb((26, 20, 18))
EYE_SHINE = C.srgb((250, 250, 250))
BROW = C.srgb((52, 36, 28))
MOUTH = C.srgb((92, 38, 36))
BLUSH = C.srgb((232, 136, 128))

BONES = ["B_Root", "B_Hips", "B_Spine", "B_Head",
         "B_ArmL", "B_ForeArmL", "B_ArmR", "B_ForeArmR",
         "B_LegL", "B_ShinL", "B_FootL", "B_LegR", "B_ShinR", "B_FootR"]


# ---------- 메시 도우미 ----------

def oct_ring(cx, cy, z, w, d, c):
    """모서리를 c만큼 깎은 직사각형 단면(8점, 위에서 보아 반시계)."""
    hw, hd = w / 2, d / 2
    c = min(c, hw * 0.45, hd * 0.45)
    pts = [(hw, -hd + c), (hw, hd - c), (hw - c, hd), (-hw + c, hd),
           (-hw, hd - c), (-hw, -hd + c), (-hw + c, -hd), (hw - c, -hd)]
    return [V((cx + x, cy + y, z)) for x, y in pts]


def limb(name, cx, cy, w, d, z_rings, c, material):
    """아래→위 z 목록으로 깎은 각기둥을 만든다. 맨 끝 고리는 모서리 깎기용으로 안쪽으로 줄인다."""
    rings = []
    last = len(z_rings) - 1
    for i, z in enumerate(z_rings):
        inset = c if i in (0, last) else 0.0
        rings.append(oct_ring(cx, cy, z, w - 2 * inset, d - 2 * inset, c))
    verts, faces = C.loft(rings)
    obj = C.mesh_object(name, verts, faces, material)
    C.fix_normals(obj)
    return obj


def attach(obj, arm, bone):
    """본의 자식으로 붙인다. 막 만든 오브젝트는 matrix_world가 아직 갱신 전이라 먼저 갱신한다."""
    bpy.context.view_layer.update()
    return C.attach_to_bone(obj, arm, bone)


def skin_by_height(obj, arm, upper, lower, joint_z, blend=0.03):
    """관절 높이 위는 upper, 아래는 lower 본, 관절 근처는 섞어 스킨으로 묶는다."""
    for v in obj.data.vertices:
        z = v.co.z
        if z >= joint_z + blend * 0.5:
            C.set_weights(obj, [v.index], {upper: 1.0})
        elif z <= joint_z - blend * 0.5:
            C.set_weights(obj, [v.index], {lower: 1.0})
        else:
            C.set_weights(obj, [v.index], {upper: 0.5, lower: 0.5})
    return C.bind(obj, arm)


def boxes(name, specs, material):
    """(size, location, bevel, taper) 블록들을 합쳐 한 파츠로."""
    parts = []
    for i, spec in enumerate(specs):
        size, loc = spec[0], spec[1]
        bevel = spec[2] if len(spec) > 2 else 0.0
        taper = spec[3] if len(spec) > 3 else 1.0
        parts.append(C.block(f"{name}_{i}", size, loc, bevel=bevel, taper=taper, material=material))
    obj = C.join(parts, name)
    return obj


def face_quads(name, rects, front_y, material):
    """얼굴 앞면(front_y) 바로 앞에 (x0, z0, x1, z1, 색, 깊이) 사각형을 붙인다."""
    verts, faces, colors = [], [], []
    for x0, z0, x1, z1, color, lift in rects:
        y = front_y - 0.002 - lift
        base = len(verts)
        verts += [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]
        faces.append((base, base + 1, base + 2, base + 3))
        colors.append(color)
    obj = C.mesh_object(name, verts, faces, material)
    C.paint_faces(obj, lambda poly: colors[poly.index])
    return obj


def empty_mark(name, location, normal, arm, bone):
    """데칼 위치용 빈 노드. glTF에서 +Z = 표면 법선, +Y = 위가 되도록 놓는다.

    블렌더 → glTF 변환에서 로컬 -Y 축이 glTF +Z, 로컬 +Z 축이 glTF +Y가 된다.
    """
    obj = C.link(bpy.data.objects.new(name, None))
    obj.empty_display_size = 0.04
    n = V(normal).normalized()
    y_axis = -n
    z_axis = V((0, 0, 1))
    x_axis = y_axis.cross(z_axis)
    rot = Matrix((x_axis, y_axis, z_axis)).transposed()
    obj.matrix_world = Matrix.Translation(V(location)) @ rot.to_4x4()
    return attach(obj, arm, bone)


# ---------- 모델 ----------

def make_materials():
    return {
        "Skin": C.make_material("Skin", C.srgb(SKIN), roughness=0.7),
        "Hair": C.make_material("Hair", C.srgb(HAIR), roughness=0.8),
        "Top": C.make_material("Top", TOP_BASE, roughness=0.85),
        "Bottom": C.make_material("Bottom", BOTTOM_BASE, roughness=0.88),
        "Hat": C.make_material("Hat", HAT_BASE, roughness=0.82),
        "Shoes": C.make_material("Shoes", C.srgb(SHOES), roughness=0.75),
        "Face": C.make_material("Face", (1.0, 1.0, 1.0), roughness=0.9, vertex_color="Color"),
    }


def make_bones(b):
    xa = b["torso_w"] * b["torso_taper"] / 2 + b["arm_w"] / 2 + 0.012
    xl = b["leg_x"]
    bones = [
        ("B_Root", None, (0, 0, 0), (0, 0, 0.2)),
        ("B_Hips", "B_Root", (0, 0, HIP), (0, 0, 0.9)),
        ("B_Spine", "B_Hips", (0, 0, 0.88), (0, 0, TORSO_TOP)),
        ("B_Head", "B_Spine", (0, 0, 1.36), (0, 0, 1.72)),
    ]
    for side, s in (("L", 1), ("R", -1)):
        bones += [
            (f"B_Arm{side}", "B_Spine", (s * xa, 0, SHOULDER), (s * xa, 0, ELBOW)),
            (f"B_ForeArm{side}", f"B_Arm{side}", (s * xa, 0, ELBOW), (s * xa, 0, 0.70)),
            (f"B_Leg{side}", "B_Hips", (s * xl, 0, HIP), (s * xl, 0, KNEE)),
            (f"B_Shin{side}", f"B_Leg{side}", (s * xl, 0, KNEE), (s * xl, 0, ANKLE)),
            (f"B_Foot{side}", f"B_Shin{side}", (s * xl, 0, ANKLE), (s * xl, -0.12, ANKLE)),
        ]
    return C.create_armature("Resident", bones), xa


def build_hair(gender, b, mat):
    hw, hd, hh = b["head"]
    top = HEAD_BOTTOM + hh
    if gender == "male":
        specs = [
            ((hw + 0.03, hd + 0.03, 0.09), (0, 0.0, top + 0.03), 0.02),            # 윗머리
            ((hw + 0.03, 0.06, 0.26), (0, hd / 2 + 0.012, top - 0.10), 0.015),     # 뒷머리
            ((0.03, hd * 0.62, 0.17), (hw / 2 + 0.01, 0.04, top - 0.07), 0.008),   # 옆머리 L
            ((0.03, hd * 0.62, 0.17), (-hw / 2 - 0.01, 0.04, top - 0.07), 0.008),  # 옆머리 R
            ((hw * 0.92, 0.05, 0.075), (0.0, -hd / 2 - 0.012, top - 0.03), 0.012), # 앞머리
            ((hw * 0.45, 0.06, 0.05), (0.06, -hd / 2 + 0.02, top + 0.055), 0.015),  # 올린 앞머리
        ]
    else:
        specs = [
            ((hw + 0.04, hd + 0.04, 0.09), (0, 0.0, top + 0.03), 0.02),            # 윗머리
            ((hw + 0.04, 0.07, 0.60), (0, hd / 2 + 0.02, top - 0.25), 0.02),       # 긴 뒷머리
            ((0.045, hd * 0.80, 0.46), (hw / 2 + 0.018, 0.03, top - 0.20), 0.012),  # 옆머리 L
            ((0.045, hd * 0.80, 0.46), (-hw / 2 - 0.018, 0.03, top - 0.20), 0.012), # 옆머리 R
            ((hw * 0.60, 0.05, 0.10), (0.07, -hd / 2 - 0.012, top - 0.04), 0.012),  # 옆으로 넘긴 앞머리
            ((hw * 0.42, 0.05, 0.07), (-0.10, -hd / 2 - 0.012, top - 0.025), 0.012),
            ((0.05, 0.12, 0.30), (hw / 2 + 0.01, -hd / 2 + 0.03, top - 0.30), 0.01),  # 앞으로 내린 머리 L
            ((0.05, 0.12, 0.30), (-hw / 2 - 0.01, -hd / 2 + 0.03, top - 0.30), 0.01), # 앞으로 내린 머리 R
        ]
    return boxes("Hair", specs, mat)


def build_face(gender, b, mat):
    hw, hd, hh = b["head"]
    fy = -hd / 2
    ez = HEAD_BOTTOM + hh * 0.50
    ex, ew, eh = 0.085, 0.05, 0.075
    rects = []
    for s in (1, -1):
        x = s * ex
        rects.append((x - ew / 2, ez - eh / 2, x + ew / 2, ez + eh / 2, EYE, 0.0))
        sx = x + s * 0.008
        rects.append((sx - 0.009, ez + 0.008, sx + 0.009, ez + 0.026, EYE_SHINE, 0.001))
        bz = ez + 0.075
        if gender == "male":
            rects.append((x - 0.04, bz, x + 0.04, bz + 0.02, BROW, 0.0))
        else:
            rects.append((x - 0.032, bz + 0.005, x + 0.032, bz + 0.017, BROW, 0.0))
            lx = x + s * (ew / 2)
            rects.append((min(lx, lx + s * 0.018), ez + eh / 2 - 0.014,
                          max(lx, lx + s * 0.018), ez + eh / 2 + 0.004, EYE, 0.0))
            rects.append((x + s * 0.02 - 0.03, ez - 0.085, x + s * 0.02 + 0.03, ez - 0.06, BLUSH, 0.0))
    mz = HEAD_BOTTOM + hh * 0.26
    mw = 0.10 if gender == "male" else 0.08
    rects.append((-mw / 2, mz, mw / 2, mz + 0.018, MOUTH, 0.0))
    for s in (1, -1):
        x = s * mw / 2
        rects.append((min(x, x + s * 0.018), mz, max(x, x + s * 0.018), mz + 0.04, MOUTH, 0.0))
    return face_quads("Face", rects, fy, mat)


def build_hats(b, mats, arm):
    hw, hd, hh = b["head"]
    top = HEAD_BOTTOM + hh
    w, d = hw + 0.10, hd + 0.13
    cap = boxes("Hat_cap", [
        ((w, d, 0.18), (0, 0.0, top + 0.03), 0.035, 0.96),                     # 정수리
        ((w * 0.86, 0.20, 0.025), (0, -d / 2 - 0.085, top - 0.045), 0.008),    # 챙
        ((0.05, 0.05, 0.03), (0, 0.0, top + 0.125), 0.008),                     # 꼭지
    ], mats["Hat"])
    beanie = boxes("Hat_beanie", [
        ((w + 0.01, d + 0.01, 0.22), (0, 0, top + 0.04), 0.045, 0.9),
        ((w + 0.03, d + 0.03, 0.065), (0, 0, top - 0.06), 0.015),               # 접은 단
        ((0.085, 0.085, 0.07), (0, 0, top + 0.175), 0.025),                     # 방울
    ], mats["Hat"])
    straw = boxes("Hat_straw", [
        ((w + 0.30, d + 0.30, 0.025), (0, 0, top - 0.04), 0.008),              # 넓은 챙
        ((w, d, 0.17), (0, 0, top + 0.045), 0.03, 0.95),                       # 정수리
        ((w + 0.015, d + 0.015, 0.04), (0, 0, top - 0.01), 0.006),             # 띠
    ], mats["Hat"])
    for hat in (cap, beanie, straw):
        attach(hat, arm, "B_Head")
    return {"cap": cap, "beanie": beanie, "straw": straw}


def build_model(gender):
    b = BODY[gender]
    mats = make_materials()
    arm, xa = make_bones(b)
    parts = {}

    hw, hd, hh = b["head"]
    nw, nd = b["neck"]
    head = C.block("HeadBox", (hw, hd, hh), (0, 0, HEAD_BOTTOM + hh / 2), bevel=0.035)
    neck = C.block("NeckBox", (nw, nd, HEAD_BOTTOM - NECK_BOTTOM + 0.02),
                   (0, 0, (NECK_BOTTOM + HEAD_BOTTOM + 0.02) / 2))
    parts["Head"] = C.join([head, neck], "Head")
    parts["Head"].data.materials.append(mats["Skin"])
    parts["Hair"] = build_hair(gender, b, mats["Hair"])
    parts["Face"] = build_face(gender, b, mats["Face"])
    for name in ("Head", "Hair", "Face"):
        attach(parts[name], arm, "B_Head")

    tw, td = b["torso_w"], b["torso_d"]
    parts["Torso"] = C.block("Torso", (tw, td, TORSO_TOP - TORSO_BOTTOM),
                             (0, 0, (TORSO_TOP + TORSO_BOTTOM) / 2), bevel=0.03,
                             taper=b["torso_taper"], material=mats["Top"])
    attach(parts["Torso"], arm, "B_Spine")
    parts["Hips"] = C.block("Hips", (b["hips_w"], td * 0.96, HIPS_TOP - HIPS_BOTTOM),
                            (0, 0, (HIPS_TOP + HIPS_BOTTOM) / 2), bevel=0.025, material=mats["Bottom"])
    attach(parts["Hips"], arm, "B_Hips")

    aw, ad = b["arm_w"], b["arm_d"]
    lw, ld, xl = b["leg_w"], b["leg_d"], b["leg_x"]
    arm_z = [HAND_END, HAND_END + 0.012, WRIST, ELBOW - 0.035, ELBOW, ELBOW + 0.035, TORSO_TOP - 0.012, TORSO_TOP]
    sleeve_z = [WRIST - 0.001, WRIST + 0.01, ELBOW - 0.035, ELBOW, ELBOW + 0.035, TORSO_TOP - 0.008, TORSO_TOP + 0.006]
    leg_z = [ANKLE - 0.02, ANKLE, KNEE - 0.035, KNEE, KNEE + 0.035, HIP + 0.02]
    pants_z = [ANKLE + 0.004, ANKLE + 0.014, KNEE - 0.035, KNEE, KNEE + 0.035, HIP + 0.02, HIP + 0.03]
    for side, s in (("L", 1), ("R", -1)):
        x = s * xa
        parts[f"Arm{side}"] = skin_by_height(
            limb(f"Arm{side}", x, 0, aw, ad, arm_z, 0.02, mats["Skin"]),
            arm, f"B_Arm{side}", f"B_ForeArm{side}", ELBOW)
        parts[f"Sleeve{side}"] = skin_by_height(
            limb(f"Sleeve{side}", x, 0, aw + 0.026, ad + 0.026, sleeve_z, 0.022, mats["Top"]),
            arm, f"B_Arm{side}", f"B_ForeArm{side}", ELBOW)
        short = limb(f"SleeveShort{side}", x, 0, aw + 0.034, ad + 0.034,
                     [SHORT_SLEEVE_END, SHORT_SLEEVE_END + 0.01, TORSO_TOP - 0.008, TORSO_TOP + 0.008],
                     0.022, mats["Top"])
        parts[f"SleeveShort{side}"] = attach(short, arm, f"B_Arm{side}")

        lx = s * xl
        parts[f"Leg{side}"] = skin_by_height(
            limb(f"Leg{side}", lx, 0, lw, ld, leg_z, 0.018, mats["Skin"]),
            arm, f"B_Leg{side}", f"B_Shin{side}", KNEE)
        parts[f"Pants{side}"] = skin_by_height(
            limb(f"Pants{side}", lx, 0, lw + 0.024, ld + 0.024, pants_z, 0.02, mats["Bottom"]),
            arm, f"B_Leg{side}", f"B_Shin{side}", KNEE)
        shorts = limb(f"PantsShort{side}", lx, 0, lw + 0.036, ld + 0.036,
                      [SHORT_PANTS_END, SHORT_PANTS_END + 0.01, HIP + 0.02, HIP + 0.03], 0.02, mats["Bottom"])
        parts[f"PantsShort{side}"] = attach(shorts, arm, f"B_Leg{side}")

        shoe = C.block(f"Shoe{side}", (lw + 0.03, ld + 0.10, 0.13), (lx, -0.045, 0.065),
                       bevel=0.02, material=mats["Shoes"])
        parts[f"Shoe{side}"] = attach(shoe, arm, f"B_Foot{side}")

    hats = build_hats(b, mats, arm)
    for shape, obj in hats.items():
        parts[f"Hat_{shape}"] = obj

    # 자국 데칼 자리: 반팔일 때 드러나는 아래팔 바깥, 반바지일 때 드러나는 종아리 바깥, 목 앞
    marks = {
        "Mark_leftArm": ((xa + aw / 2 + 0.002, 0, 0.90), (1, 0, 0), "B_ForeArmL"),
        "Mark_rightArm": ((-xa - aw / 2 - 0.002, 0, 0.90), (-1, 0, 0), "B_ForeArmR"),
        "Mark_leftLeg": ((xl + lw / 2 + 0.002, 0, 0.28), (1, 0, 0), "B_ShinL"),
        "Mark_rightLeg": ((-xl - lw / 2 - 0.002, 0, 0.28), (-1, 0, 0), "B_ShinR"),
        "Mark_neck": ((0, -nd / 2 - 0.002, (NECK_BOTTOM + HEAD_BOTTOM) / 2 + 0.008), (0, -1, 0), "B_Head"),
    }
    for name, (loc, normal, bone) in marks.items():
        parts[name] = empty_mark(name, loc, normal, arm, bone)
    return arm, parts, mats, b


# ---------- 자세 ----------

def base_pose():
    p = {bone: (0.0, 0.0, 0.0) for bone in BONES}
    p["hips_loc"] = (0.0, 0.0, 0.0)
    p["ik"] = None
    return p


def stand(breath=0.0, sway=0.0):
    p = base_pose()
    p["B_ArmL"] = (0.0, -4.0 - breath, 0.0)
    p["B_ArmR"] = (0.0, 4.0 + breath, 0.0)
    p["B_ForeArmL"] = (-6.0, 0.0, 0.0)
    p["B_ForeArmR"] = (-6.0, 0.0, 0.0)
    p["B_Spine"] = (breath * 0.6, 0.0, sway)
    p["hips_loc"] = (0.0, 0.0, 0.0015 * (breath + 1.5))
    return p


def lerp(a, b, t):
    if a is None and b is None:
        return None
    if a is None or b is None:
        a, b = a or (0.0, 0.0, 0.0), b or (0.0, 0.0, 0.0)
    if isinstance(a, tuple):
        return tuple(x + (y - x) * t for x, y in zip(a, b))
    return a + (b - a) * t


def blend(a, b, t):
    return {k: lerp(a[k], b[k], t) for k in a}


def ease(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def seq(t, keys):
    """[(시각, 자세), ...] 사이를 부드럽게 잇는다."""
    if t <= keys[0][0]:
        return dict(keys[0][1])
    for (t0, p0), (t1, p1) in zip(keys, keys[1:]):
        if t <= t1:
            return blend(p0, p1, ease((t - t0) / (t1 - t0)))
    return dict(keys[-1][1])


def add(p, bone, rot):
    p[bone] = tuple(a + b for a, b in zip(p[bone], rot))


THIGH = HIP - KNEE
SHIN = KNEE - ANKLE


def resolve(p):
    """"ik"(골반 내림, 뒤로 뺌, 다리 벌림)가 있으면 섞은 뒤에 다리 각도를 다시 푼다(발이 바닥을 뚫지 않게)."""
    out = dict(p)
    ik = out.pop("ik", None)
    if ik is not None:
        legs_ik(out, *ik)
    return out


def legs_ik(p, drop, back=0.0, spread=0.0):
    """발을 제자리에 둔 채 골반을 drop만큼 내리고 back만큼 뒤로 뺀다(무릎은 앞으로)."""
    h = (HIP - ANKLE) - drop
    dist = math.hypot(back, h)
    dist = min(dist, THIGH + SHIN)
    cos_a = (THIGH ** 2 + dist ** 2 - SHIN ** 2) / (2 * THIGH * dist)
    phi = math.atan2(back, h)
    alpha = phi + math.acos(max(-1.0, min(1.0, cos_a)))
    knee_y = back - THIGH * math.sin(alpha)
    knee_z = h - THIGH * math.cos(alpha)
    beta = math.atan2(0.0 - knee_y, knee_z)
    a, bt = math.degrees(alpha), math.degrees(beta)
    for side, s in (("L", 1), ("R", -1)):
        p[f"B_Leg{side}"] = (-a, 0.0, s * spread)
        p[f"B_Shin{side}"] = (a + bt, 0.0, 0.0)
        p[f"B_Foot{side}"] = (-bt, 0.0, 0.0)
    loc = p["hips_loc"]
    p["hips_loc"] = (loc[0], loc[1] + back, loc[2] - drop)
    return p


def gait(t, amp, knee, bob, arm_amp, fore, lean, twist):
    """걷기·달리기 한 주기. 왼다리가 t=0.25에 가장 앞."""
    p = stand()
    phi = 2 * math.pi * t
    for side, off in (("L", 0.0), ("R", math.pi)):
        s, c = math.sin(phi + off), math.cos(phi + off)
        theta = amp * s
        bend = knee * max(0.0, c) ** 1.3 + knee * 0.12
        p[f"B_Leg{side}"] = (-theta, 0.0, 0.0)
        p[f"B_Shin{side}"] = (bend, 0.0, 0.0)
        p[f"B_Foot{side}"] = ((theta - bend) * 0.55, 0.0, 0.0)
        out = -4.0 if side == "L" else 4.0
        p[f"B_Arm{side}"] = (arm_amp * s, out, 0.0)
        p[f"B_ForeArm{side}"] = (-fore - fore * 0.4 * max(0.0, -s), 0.0, 0.0)
    p["B_Spine"] = (lean, 0.0, twist * math.sin(phi))
    p["B_Head"] = (-lean * 0.6, 0.0, -twist * 0.7 * math.sin(phi))
    p["hips_loc"] = (0.0, 0.0, -bob * math.sin(phi) ** 2)
    return p


def gait_speed(amp, seconds):
    """제자리 걸음의 자연 속도: 반 주기마다 발이 2·L·sin(amp)만큼 뒤로 간다."""
    return 2 * (HIP - SOLE) * math.sin(math.radians(amp)) / (seconds / 2)


WALK = dict(amp=36, knee=42, bob=0.035, arm_amp=38, fore=14, lean=4, twist=6)
RUN = dict(amp=52, knee=88, bob=0.05, arm_amp=58, fore=70, lean=12, twist=8)
CAT_WALK = dict(amp=20, knee=26, bob=0.012, arm_amp=16, fore=10, lean=2, twist=3)


def clip_idle(t):
    w = 2 * math.pi * t
    p = stand(breath=1.5 * math.sin(w), sway=1.2 * math.sin(w))
    p["B_Head"] = (1.5 * math.sin(2 * w), 0.0, 6.0 * math.sin(w))
    return p


def clip_walk(t):
    return gait(t, **WALK)


def clip_run(t):
    return gait(t, **RUN)


def clip_walk_with_cat(t):
    p = gait(t, **CAT_WALK)
    # 옆에서 걷는 씅질이를 내려다본다
    add(p, "B_Head", (14.0, 0.0, 10.0))
    return p


def crouch(depth, lean, back):
    p = stand()
    p["ik"] = (depth, back, 4.0)
    p["B_Spine"] = (lean, 0.0, 0.0)
    p["B_Head"] = (-lean * 0.5 + 8.0, 0.0, 0.0)
    return p


def clip_give(t):
    start = clip_idle(0.0)
    reach = stand()
    reach["B_Spine"] = (14.0, 0.0, 4.0)
    reach["B_Head"] = (6.0, 0.0, 0.0)
    reach["B_ArmR"] = (-62.0, 0.0, -8.0)
    reach["B_ForeArmR"] = (-12.0, 0.0, 0.0)
    reach["B_ArmL"] = (6.0, -6.0, 0.0)
    reach["ik"] = (0.04, 0.02, 0.0)
    nudge = dict(reach)
    nudge["B_ArmR"] = (-70.0, 0.0, -8.0)
    nudge["B_ForeArmR"] = (-6.0, 0.0, 0.0)
    return seq(t, [(0.0, start), (0.28, reach), (0.48, nudge), (0.72, reach), (1.0, start)])


def pat_pose(hand_down):
    # 몸을 숙이면 늘어진 팔도 뒤로 돌아가므로 팔 각도에 숙인 만큼을 더한다
    p = crouch(0.24, 32.0, 0.05)
    p["B_ArmR"] = (-68.0 + hand_down * 8.0, 0.0, -4.0)
    p["B_ForeArmR"] = (-26.0 + hand_down * 20.0, 0.0, 0.0)
    p["B_ArmL"] = (-26.0, -10.0, 0.0)
    p["B_ForeArmL"] = (-34.0, 0.0, 0.0)
    return p


def clip_pat(t):
    start = clip_idle(0.0)
    up, down = pat_pose(-1.0), pat_pose(1.0)
    return seq(t, [(0.0, start), (0.22, up), (0.34, down), (0.46, up), (0.58, down), (0.70, up),
                   (1.0, start)])


def pet_pose(stroke):
    p = crouch(0.20, 26.0, 0.04)
    p["B_ArmR"] = (-70.0 - stroke * 10.0, 0.0, -6.0)
    p["B_ForeArmR"] = (-16.0 + stroke * 12.0, 0.0, 0.0)
    p["B_ArmL"] = (-22.0, -8.0, 0.0)
    p["B_ForeArmL"] = (-30.0, 0.0, 0.0)
    p["B_Head"] = (14.0, 0.0, 6.0)
    return p


def clip_pet(t):
    start = clip_idle(0.0)
    a, b = pet_pose(1.0), pet_pose(-1.0)
    return seq(t, [(0.0, start), (0.2, a), (0.36, b), (0.52, a), (0.68, b), (0.78, a), (1.0, start)])


def hold_pose(breath=0.0):
    p = stand()
    for side, s in (("L", 1), ("R", -1)):
        p[f"B_Arm{side}"] = (-34.0, 0.0, 0.0)
        p[f"B_ForeArm{side}"] = (-64.0, 0.0, -s * 34.0)
    p["B_Spine"] = (-3.0 + breath * 0.8, 0.0, 0.0)
    p["B_Head"] = (12.0, 0.0, 0.0)
    p["hips_loc"] = (0.0, 0.0, 0.003 * breath)
    return p


def clip_hold(t):
    w = 2 * math.pi * t
    p = hold_pose(math.sin(w))
    add(p, "B_Spine", (0.0, 0.0, 3.0 * math.sin(w)))
    add(p, "B_Head", (0.0, 0.0, -4.0 * math.sin(w)))
    return p


def sit_pose(breath=0.0):
    p = base_pose()
    p["hips_loc"] = (0.0, 0.0, -(HIP - 0.15))
    for side, s in (("L", 1), ("R", -1)):
        p[f"B_Leg{side}"] = (-96.0, 0.0, s * 6.0)
        p[f"B_Shin{side}"] = (18.0, 0.0, 0.0)
        p[f"B_Foot{side}"] = (6.0, 0.0, 0.0)
        p[f"B_Arm{side}"] = (-28.0, -s * 6.0, 0.0)
        p[f"B_ForeArm{side}"] = (-34.0, 0.0, 0.0)
    p["B_Spine"] = (-4.0 + breath, 0.0, 0.0)
    p["B_Head"] = (4.0, 0.0, 0.0)
    return p


def clip_sit(t):
    w = 2 * math.pi * t
    p = sit_pose(math.sin(w))
    p["B_Head"] = (4.0 + 1.5 * math.sin(2 * w), 0.0, 8.0 * math.sin(w))
    return p


def wave_pose(swing):
    p = stand()
    p["B_ArmR"] = (-10.0, 150.0, 0.0)
    p["B_ForeArmR"] = (0.0, 22.0 * swing, 0.0)
    p["B_Spine"] = (0.0, -4.0, 0.0)
    p["B_Head"] = (0.0, 6.0, 0.0)
    return p


def clip_wave(t):
    start = clip_idle(0.0)
    return seq(t, [(0.0, start), (0.2, wave_pose(0.0)), (0.32, wave_pose(1.0)), (0.46, wave_pose(-1.0)),
                   (0.6, wave_pose(1.0)), (0.74, wave_pose(-0.4)), (1.0, start)])


def clip_bitten(t):
    start = clip_idle(0.0)
    jolt = stand()
    jolt["hips_loc"] = (0.0, 0.07, 0.035)
    jolt["B_Spine"] = (-14.0, 0.0, 6.0)
    jolt["B_Head"] = (-12.0, 0.0, -8.0)
    for side, s in (("L", 1), ("R", -1)):
        jolt[f"B_Arm{side}"] = (-38.0, -s * 34.0, 0.0)
        jolt[f"B_ForeArm{side}"] = (-70.0, 0.0, 0.0)
    jolt["B_LegL"] = (-18.0, 0.0, 0.0)
    jolt["B_ShinL"] = (34.0, 0.0, 0.0)
    jolt["B_FootL"] = (-10.0, 0.0, 0.0)
    shake = dict(jolt)
    shake["B_Spine"] = (-10.0, 0.0, -6.0)
    shake["B_Head"] = (-8.0, 0.0, 10.0)
    shake["hips_loc"] = (0.0, 0.06, 0.02)
    return seq(t, [(0.0, start), (0.14, jolt), (0.32, shake), (0.5, jolt), (1.0, start)])


def clip_cheer(t):
    w = 2 * math.pi * t
    p = stand()
    jump = max(0.0, math.sin(w))
    land = max(0.0, -math.sin(w))
    if land > 1e-6:
        legs_ik(p, 0.10 * land)
    p["hips_loc"] = (0.0, p["hips_loc"][1], p["hips_loc"][2] + 0.10 * jump)
    pump = 12.0 * math.sin(w)
    p["B_ArmL"] = (0.0, -152.0 + pump, 0.0)
    p["B_ArmR"] = (0.0, 152.0 - pump, 0.0)
    p["B_ForeArmL"] = (0.0, -10.0, 0.0)
    p["B_ForeArmR"] = (0.0, 10.0, 0.0)
    p["B_Head"] = (-10.0, 0.0, 0.0)
    if jump > 0:
        for side in ("L", "R"):
            p[f"B_Shin{side}"] = (24.0 * jump, 0.0, 0.0)
            p[f"B_Foot{side}"] = (-10.0 * jump, 0.0, 0.0)
    return p


# 이름: (함수, 프레임 수(짝수), 반복 여부). 반복 클립은 처음과 끝이 같고, 한 번 재생 클립은 idle 첫 자세로 시작해 끝난다
CLIPS = {
    "idle": (clip_idle, 90, True),
    "walk": (clip_walk, 14, True),
    "run": (clip_run, 12, True),
    "give": (clip_give, 42, False),
    "pat": (clip_pat, 36, False),
    "pet": (clip_pet, 60, False),
    "hold": (clip_hold, 90, True),
    "walkWithCat": (clip_walk_with_cat, 28, True),
    "sit": (clip_sit, 90, True),
    "wave": (clip_wave, 48, False),
    "bitten": (clip_bitten, 24, False),
    "cheer": (clip_cheer, 30, True),
}
CLIP_STEP = 2


def pose_gap(a, b):
    a, b = resolve(a), resolve(b)
    worst = 0.0
    for k in a:
        worst = max(worst, max(abs(x - y) for x, y in zip(a[k], b[k])) * (100 if k == "hips_loc" else 1))
    return worst


def key_pose(clip, frame, p):
    p = resolve(p)
    for bone in BONES:
        if bone == "B_Hips":
            clip.key(frame, bone, rot=p[bone], loc=p["hips_loc"])
        else:
            clip.key(frame, bone, rot=p[bone])


def lowest_point(objs):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    low, who = 10.0, ""
    for obj in objs:
        if obj.type != "MESH":
            continue
        ev = obj.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        for v in mesh.vertices:
            z = (ev.matrix_world @ v.co).z
            if z < low:
                low, who = z, obj.name
        ev.to_mesh_clear()
    return low, who


def make_clips(arm, parts):
    idle_start = clip_idle(0.0)
    meshes = [o for o in parts.values() if o.type == "MESH" and not o.name.startswith(("Pants", "Sleeve"))]
    report = {}
    for name, (fn, frames, loop) in CLIPS.items():
        first, last = fn(0.0), fn(1.0)
        gap = pose_gap(first, last) if loop else max(pose_gap(first, idle_start), pose_gap(last, idle_start))
        if gap > 0.5:
            raise RuntimeError(f"{name}: 처음·끝 자세가 이어지지 않는다({gap:.2f})")
        clip = C.Clip(arm, name)
        for frame in range(0, frames + 1, CLIP_STEP):
            key_pose(clip, frame, fn(frame / frames))
        clip.finish()
        low = (10.0, "")
        for frame in range(0, frames + 1, CLIP_STEP * 2):
            C.show_clip(arm, name, frame)
            low = min(low, lowest_point(meshes))
        C.show_clip(arm, None, 0)
        report[name] = (frames / C.FPS, loop, low)
        print(f"CLIP {name:12s} {frames / C.FPS:4.2f}s {'loop' if loop else 'once'} low {low[0]:+.3f} {low[1]}")
    return report


def to_gltf(v):
    return (round(v.x, 3), round(v.z, 3), round(-v.y, 3))


def measure_hold(arm, b):
    """hold 자세에서 두 아래팔 윗면 가운데(받침 자리)를 glTF 좌표로."""
    C.show_clip(arm, "hold", 0)
    pts = []
    for side in ("L", "R"):
        pb = arm.pose.bones[f"B_ForeArm{side}"]
        mid = arm.matrix_world @ ((pb.head + pb.tail) / 2)
        pts.append(mid)
    center = (pts[0] + pts[1]) / 2
    center.z += b["arm_d"] / 2
    wrists = [arm.matrix_world @ arm.pose.bones[f"B_ForeArm{s}"].tail for s in ("L", "R")]
    C.show_clip(arm, None, 0)
    print("HOLD support", to_gltf(center), "wrists", [to_gltf(w) for w in wrists])
    return center


def measure_sit(arm, b):
    C.show_clip(arm, "sit", 0)
    pb = arm.pose.bones["B_LegL"]
    mid = arm.matrix_world @ ((pb.head + pb.tail) / 2)
    lap = V((0.0, mid.y, mid.z + b["leg_d"] / 2))
    C.show_clip(arm, None, 0)
    print("SIT lap", to_gltf(lap))
    return lap


# ---------- 렌더 ----------

OUTFITS = {
    # 이름: (상의 색, 상의 모양, 하의 색, 하의 모양, 모자 모양, 모자 색)
    "long": ("#e8e4da", "long", "#3b4a6b", "long", None, None),
    "short": ("#f2c94c", "short", "#8c8455", "short", None, None),
    "cap": ("#c8453b", "long", "#4f78a8", "long", "cap", "#d0453a"),
    "beanie": ("#6fb7a8", "short", "#2f5fbf", "short", "beanie", "#9fd8c8"),
    "straw": ("#f7f7f2", "short", "#e89ab0", "short", "straw", "#e0c27a"),
}


def set_color(mat, hex_color):
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*C.srgb(hex_color), 1.0)


def wear(parts, mats, outfit):
    top, top_shape, bottom, bottom_shape, hat, hat_color = outfit
    set_color(mats["Top"], top)
    set_color(mats["Bottom"], bottom)
    for side in ("L", "R"):
        parts[f"Sleeve{side}"].hide_render = top_shape != "long"
        parts[f"SleeveShort{side}"].hide_render = top_shape != "short"
        parts[f"Pants{side}"].hide_render = bottom_shape != "long"
        parts[f"PantsShort{side}"].hide_render = bottom_shape != "short"
    for shape in ("cap", "beanie", "straw"):
        parts[f"Hat_{shape}"].hide_render = hat != shape
    if hat_color:
        set_color(mats["Hat"], hat_color)


POSE_SHOTS = [
    # (클립, 시각 0~1, 바라볼 점 z, 담을 높이, 방위각, 고도, 옷)
    ("walk", 0.25, 0.92, 2.1, 70, 6, "long"),
    ("run", 0.25, 0.92, 2.1, 70, 6, "short"),
    ("hold", 0.0, 0.95, 2.1, 35, 8, "long"),
    ("sit", 0.0, 0.62, 1.9, 65, 10, "short"),
    ("pat", 0.34, 0.70, 1.9, 60, 8, "short"),
    ("pet", 0.36, 0.70, 1.9, 60, 8, "long"),
    ("give", 0.48, 0.92, 2.1, 50, 6, "long"),
    ("wave", 0.32, 1.00, 2.3, 25, 6, "short"),
    ("bitten", 0.14, 0.95, 2.1, 35, 6, "short"),
    ("cheer", 0.25, 1.05, 2.4, 25, 6, "long"),
]


def ffmpeg_stack(paths, out, rows=1):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("SKIP", out, "(ffmpeg 없음)")
        return
    inputs = []
    for p in paths:
        inputs += ["-i", p]
    per = math.ceil(len(paths) / rows)
    graph, row_labels = "", []
    for r in range(rows):
        idx = list(range(r * per, min((r + 1) * per, len(paths))))
        label = f"r{r}"
        graph += "".join(f"[{i}]" for i in idx) + f"hstack=inputs={len(idx)}[{label}];"
        row_labels.append(label)
    if rows > 1:
        graph += "".join(f"[{lbl}]" for lbl in row_labels) + f"vstack=inputs={rows},format=rgb24[o]"
    else:
        graph += f"[{row_labels[0]}]format=rgb24[o]"
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", *inputs, "-filter_complex", graph,
                    "-map", "[o]", "-frames:v", "1", out], check=True)


def render_all(gender, arm, parts, mats, out_dir, tmp_dir):
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(tmp_dir, exist_ok=True)
    prefix = f"resident-{gender}"
    C.setup_render()
    C.show_clip(arm, None, 0)
    wear(parts, mats, OUTFITS["long"])
    views = {"front": C.VIEWS["front"], "threeQuarter": C.VIEWS["threeQuarter"]}
    C.render_views(out_dir, prefix, (0, 0, 0.95), 2.15, views=views, resolution=(720, 820))
    C.render_view(os.path.join(out_dir, f"{prefix}-back.png"), (0, 0, 0.95), 2.15, 200, 10,
                  resolution=(720, 820))

    shots = []
    for name, outfit in OUTFITS.items():
        wear(parts, mats, outfit)
        path = os.path.join(tmp_dir, f"{prefix}-outfit-{name}.png")
        C.render_view(path, (0, 0, 1.0), 2.3, 30, 8, resolution=(420, 600))
        shots.append(path)
    ffmpeg_stack(shots, os.path.join(out_dir, f"{prefix}-outfits.png"))

    shots = []
    for clip, t, tz, size, az, el, outfit in POSE_SHOTS:
        wear(parts, mats, OUTFITS[outfit])
        frames = CLIPS[clip][1]
        C.show_clip(arm, clip, round(t * frames / CLIP_STEP) * CLIP_STEP)
        path = os.path.join(tmp_dir, f"{prefix}-pose-{clip}.png")
        C.render_view(path, (0, 0, tz), size, az, el, resolution=(380, 460))
        shots.append(path)
    ffmpeg_stack(shots, os.path.join(out_dir, f"{prefix}-poses.png"), rows=2)
    C.show_clip(arm, None, 0)


def main():
    args = C.parse_args({"--variant": {"default": "male", "choices": ["male", "female"]},
                         "--tmp": {"default": "/tmp/psv-resident/renders"}})
    C.reset_scene()
    arm, parts, mats, b = build_model(args.variant)
    meshes = [o for o in parts.values() if o.type == "MESH"]
    print("TRIS", C.tri_count(meshes), {o.name: C.tri_count([o]) for o in meshes})
    report = make_clips(arm, parts)
    measure_hold(arm, b)
    measure_sit(arm, b)
    for name, (amp_cfg, clip) in {"walk": (WALK, "walk"), "run": (RUN, "run"),
                                  "walkWithCat": (CAT_WALK, "walkWithCat")}.items():
        print(f"SPEED {name} {gait_speed(amp_cfg['amp'], report[clip][0]):.2f} m/s")
    C.export_glb(args.out, [arm], frame_step=CLIP_STEP)
    if args.renders:
        render_all(args.variant, arm, parts, mats, args.renders, args.tmp)


main()
