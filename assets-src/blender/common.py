"""헤드리스 Blender(5.2) 에셋 스크립트 공용 헬퍼.

좌표 약속: Blender 안에서 위 +Z, 앞 -Y, 왼쪽 +X. glb로 나가면 위 +Y, 앞 +Z가 된다.
"""

import argparse
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Quaternion, Vector

FPS = 30


# ---------- 인자·씬 ----------

def parse_args(extra=None):
    """`blender -b -P script.py -- --out x.glb --renders dir` 의 `--` 뒤 인자를 읽는다."""
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--renders", default=None)
    for flag, kwargs in (extra or {}).items():
        parser.add_argument(flag, **kwargs)
    return parser.parse_args(argv)


def reset_scene(fps=FPS):
    """빈 씬으로 초기화하고 fps를 맞춘다."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = fps
    scene.unit_settings.system = "METRIC"
    return scene


def srgb(hex_or_rgb):
    """'#rrggbb' 또는 0~255 튜플(sRGB)을 선형 RGB 튜플로 바꾼다."""
    if isinstance(hex_or_rgb, str):
        h = hex_or_rgb.lstrip("#")
        rgb = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    else:
        rgb = hex_or_rgb

    def to_linear(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(to_linear(c) for c in rgb)


# ---------- 재질 ----------

def make_material(name, color=(0.8, 0.8, 0.8), roughness=0.6, metallic=0.0,
                  emissive=None, emissive_strength=1.0, vertex_color=None, double_sided=False):
    """glTF로 그대로 나가는 단색 PBR 재질. color·emissive는 선형 RGB.

    vertex_color에 컬러 속성 이름을 주면 baseColor에 버텍스 컬러를 연결한다
    (glb에서는 COLOR_0, three.js에서는 baseColorFactor와 곱해진다).
    기본은 한 면만 그린다(뒷면 제거). 얇은 판처럼 양쪽에서 보여야 하면 double_sided=True.
    """
    mat = bpy.data.materials.new(name)
    mat.use_backface_culling = not double_sided
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emissive is not None:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if vertex_color:
        node = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        node.layer_name = vertex_color
        mat.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


# ---------- 메시 ----------

def link(obj, parent=None):
    """오브젝트를 씬에 올리고 필요하면 부모를 정한다."""
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def mesh_object(name, verts, faces, material=None, parent=None):
    """꼭짓점·면 목록으로 각진(flat) 메시 오브젝트를 만든다."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    if material is not None:
        mesh.materials.append(material)
    return link(obj, parent)


def block(name, size, location=(0, 0, 0), bevel=0.0, material=None, parent=None,
          rotation=(0, 0, 0), taper=1.0):
    """블록형 기본 도형. size=(x,y,z) 전체 치수, location=중심.

    bevel>0 이면 모서리를 한 단 깎고, taper<1 이면 윗면을 그 비율로 좁힌다.
    rotation은 도(deg) XYZ.
    """
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
        if v.co.z > 0 and taper != 1.0:
            v.co.x *= taper
            v.co.y *= taper
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1,
                        affect="EDGES", profile=0.5)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = tuple(math.radians(a) for a in rotation)
    if material is not None:
        mesh.materials.append(material)
    return link(obj, parent)


def loft(rings, cap_start=True, cap_end=True):
    """같은 점 수의 단면 고리들을 이어 (verts, faces)를 만든다. 고리는 Vector 목록."""
    n = len(rings[0])
    verts = [Vector(p) for ring in rings for p in ring]
    faces = []
    for r in range(len(rings) - 1):
        a, b = r * n, (r + 1) * n
        for i in range(n):
            j = (i + 1) % n
            faces.append((a + i, a + j, b + j, b + i))
    if cap_start:
        faces.append(tuple(reversed(range(n))))
    if cap_end:
        last = (len(rings) - 1) * n
        faces.append(tuple(range(last, last + n)))
    return verts, faces


def join(objects, name):
    """여러 메시 오브젝트를 하나로 합친다(재질 슬롯·버텍스 그룹·컬러 속성 유지)."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.name = name
    merged.data.name = name
    return merged


def apply_transform(obj):
    """오브젝트의 위치·회전·크기를 메시에 굽는다."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def fix_normals(obj):
    """면 방향을 바깥으로 통일한다(닫힌 덩어리 기준)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def paint_faces(obj, color_fn, attr="Color"):
    """면마다 color_fn(polygon) → 선형 RGB 를 칠한다(면 모서리 단위 컬러 속성)."""
    mesh = obj.data
    layer = mesh.color_attributes.get(attr) or mesh.color_attributes.new(attr, "FLOAT_COLOR", "CORNER")
    for poly in mesh.polygons:
        rgb = color_fn(poly)
        for li in poly.loop_indices:
            layer.data[li].color = (rgb[0], rgb[1], rgb[2], 1.0)
    mesh.color_attributes.active_color = layer
    mesh.color_attributes.render_color_index = list(mesh.color_attributes).index(layer)


def tri_count(objects):
    """오브젝트 목록의 삼각형 수 합."""
    total = 0
    for obj in objects:
        if obj.type == "MESH":
            total += sum(len(p.vertices) - 2 for p in obj.data.polygons)
    return total


# ---------- 본·스킨 ----------

def create_armature(name, bones):
    """bones = [(이름, 부모 이름 또는 None, head, tail), ...] 로 아마추어 오브젝트를 만든다.

    오브젝트 이름이 glb의 루트 노드 이름이 된다.
    """
    data = bpy.data.armatures.new(name + "Rig")
    arm = link(bpy.data.objects.new(name, data))
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for bone_name, parent, head, tail in bones:
        eb = data.edit_bones.new(bone_name)
        eb.head = head
        eb.tail = tail
        eb.roll = 0.0
        if parent:
            eb.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return arm


def set_weights(obj, vertex_indices, weights):
    """꼭짓점들에 {본 이름: 가중치}를 준다(합이 1이 되게 정규화)."""
    total = sum(weights.values())
    for bone_name, w in weights.items():
        group = obj.vertex_groups.get(bone_name) or obj.vertex_groups.new(name=bone_name)
        group.add(list(vertex_indices), w / total, "REPLACE")


def bind(obj, arm):
    """버텍스 그룹이 준비된 메시를 아마추어에 스킨으로 묶는다."""
    obj.parent = arm
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return obj


def rigid_part(obj, arm, bone_name):
    """메시 전체를 본 하나에 단단히 붙인다(블록형 파츠용)."""
    set_weights(obj, range(len(obj.data.vertices)), {bone_name: 1.0})
    return bind(obj, arm)


def attach_to_bone(obj, arm, bone_name):
    """오브젝트를 스킨 없이 본의 자식으로 붙인다(지금 놓인 자리를 유지).

    glb에서는 그 본 노드의 자식 노드가 된다. 변형이 없는 블록 파츠·빈 표식 노드에 쓴다.
    """
    world = obj.matrix_world.copy()
    obj.parent = arm
    obj.parent_type = "BONE"
    obj.parent_bone = bone_name
    bpy.context.view_layer.update()
    obj.matrix_world = world
    return obj


# ---------- 애니메이션 ----------

def euler_quat(deg_xyz):
    """도(deg) XYZ 오일러 → 쿼터니언."""
    return Euler([math.radians(a) for a in deg_xyz], "XYZ").to_quaternion()


class Clip:
    """아마추어 본 TRS 키만 쓰는 glTF 애니메이션 클립(= Blender 액션 하나).

    회전·이동은 모두 **아마추어 휴지 자세의 축**(X 왼쪽, -Y 앞, Z 위)으로 적는다.
    본의 roll이나 방향을 몰라도 "X축으로 30도"처럼 쓸 수 있고, 부모가 돌면 같이 따라 돈다.
    """

    def __init__(self, arm, name, fps=FPS):
        self.arm = arm
        self.name = name
        self.fps = fps
        self.action = bpy.data.actions.new(name)
        self.action.use_fake_user = True
        self._rest = {b.name: b.matrix_local.to_quaternion() for b in arm.data.bones}
        self._last = {}
        self.last_frame = 0
        if arm.animation_data is None:
            arm.animation_data_create()

    def _activate(self):
        ad = self.arm.animation_data
        if ad.action != self.action:
            ad.action = self.action
            if self.action.slots:
                ad.action_slot = self.action.slots[0]

    def key(self, frame, bone, rot=None, loc=None, scale=None):
        """frame에 본 키를 넣는다.

        rot=도 XYZ 튜플 또는 Quaternion, loc=미터 오프셋(둘 다 아마추어 휴지 축).
        scale=(x,y,z)는 예외로 본 자체 축 기준이다(y가 본 길이 방향).
        """
        self._activate()
        pb = self.arm.pose.bones[bone]
        rest = self._rest[bone]
        if rot is not None:
            q = rot if isinstance(rot, Quaternion) else euler_quat(rot)
            basis = rest.inverted() @ q @ rest
            prev = self._last.get(bone)
            if prev is not None and prev.dot(basis) < 0:
                basis.negate()
            self._last[bone] = basis.copy()
            pb.rotation_quaternion = basis
            pb.keyframe_insert("rotation_quaternion", frame=frame)
        if loc is not None:
            pb.location = rest.inverted() @ Vector(loc)
            pb.keyframe_insert("location", frame=frame)
        if scale is not None:
            pb.scale = scale
            pb.keyframe_insert("scale", frame=frame)
        self.last_frame = max(self.last_frame, frame)

    def key_pose(self, frame, pose):
        """pose = {본: 회전} 또는 {본: {"rot":…, "loc":…, "scale":…}} 을 한 프레임에 넣는다."""
        for bone, value in pose.items():
            if isinstance(value, dict):
                self.key(frame, bone, **value)
            else:
                self.key(frame, bone, rot=value)

    def finish(self):
        """키를 선형 보간으로 맞추고 NLA 트랙에 올려 익스포터가 클립으로 집게 한다."""
        self._activate()
        ad = self.arm.animation_data
        for fc in _action_fcurves(self.action):
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
        self.action.frame_range  # 범위 계산을 강제한다
        ad.action = None
        track = ad.nla_tracks.new()
        track.name = self.name
        strip = track.strips.new(self.name, 0, self.action)
        strip.name = self.name
        track.mute = True
        reset_pose(self.arm)
        return self.action

    @property
    def seconds(self):
        return self.last_frame / self.fps


def _action_fcurves(action):
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                yield from bag.fcurves


def reset_pose(arm):
    """모든 본을 휴지 자세로 되돌린다."""
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.scale = (1, 1, 1)


def show_clip(arm, clip_name, frame):
    """렌더 점검용: 클립의 한 프레임 자세를 화면에 적용한다. clip_name=None 이면 휴지 자세."""
    ad = arm.animation_data
    if clip_name is None:
        if ad:
            ad.action = None
        reset_pose(arm)
    else:
        action = bpy.data.actions[clip_name]
        ad.action = action
        ad.action_slot = action.slots[0]
        bpy.context.scene.frame_set(frame)
    bpy.context.view_layer.update()


# ---------- 렌더 ----------

VIEWS = {
    # 이름: (방위각 도, 고도 도). 방위각 0 = 정면(-Y 쪽에서 봄), 90 = 캐릭터의 왼쪽(+X)에서 봄
    "front": (0, 4),
    "side": (90, 4),
    "threeQuarter": (35, 14),
}


def setup_render(resolution=(900, 900), sun_strength=3.0, ambient=0.75, rim_strength=1.6,
                 background=(0.86, 0.88, 0.9), env_reflection=0.12):
    """게임 조명에 가까운 단순 조명(해 + 뒤쪽 림 + 균일 환경광)과 밝은 중립 배경.

    three.js 대응(물리 조명 기준): DirectionalLight 세기 ≈ sun_strength·rim_strength,
    AmbientLight 세기 ≈ ambient × π. 게임에는 환경맵이 없다고 보고 환경 반사는
    env_reflection 배율로 거의 끈다(끄지 않으면 어두운 재질이 실제보다 밝게 찍힌다).
    """
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"

    world = bpy.data.worlds.new("RenderWorld")
    scene.world = world
    nodes, links = world.node_tree.nodes, world.node_tree.links
    bg = next(n for n in nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (*background, 1.0)
    path = nodes.new("ShaderNodeLightPath")
    dim = nodes.new("ShaderNodeMath")
    dim.operation = "MULTIPLY_ADD"
    dim.inputs[1].default_value = -(1.0 - env_reflection) * ambient
    dim.inputs[2].default_value = ambient
    links.new(path.outputs["Is Glossy Ray"], dim.inputs[0])
    links.new(dim.outputs[0], bg.inputs["Strength"])

    def sun(name, strength, azimuth, elevation, color=(1, 1, 1)):
        data = bpy.data.lights.new(name, "SUN")
        data.energy = strength
        data.color = color
        data.angle = math.radians(8)
        obj = link(bpy.data.objects.new(name, data))
        direction = _orbit(azimuth, elevation)
        obj.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        return obj

    sun("KeySun", sun_strength, -35, 50, (1.0, 0.97, 0.92))
    sun("RimSun", rim_strength, 150, 35, (0.75, 0.85, 1.0))

    # 바닥은 빛을 받지 않고 배경과 같은 밝기로만 보여 지평선이 생기지 않게 한다
    mat = make_material("RenderFloor", (0, 0, 0), roughness=1.0, emissive=background,
                        emissive_strength=ambient)
    plane = mesh_object("RenderFloor", [(-40, -40, 0), (40, -40, 0), (40, 40, 0), (-40, 40, 0)],
                        [(0, 1, 2, 3)], mat)
    plane.visible_shadow = False
    floor_bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    floor_bsdf.inputs["Specular IOR Level"].default_value = 0.0

    cam_data = bpy.data.cameras.new("RenderCam")
    cam_data.lens = 85
    cam = link(bpy.data.objects.new("RenderCam", cam_data))
    scene.camera = cam
    return cam


def _orbit(azimuth, elevation):
    az, el = math.radians(azimuth), math.radians(elevation)
    return Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))


def render_view(path, target, size, azimuth=0, elevation=4, resolution=None, lens=85):
    """target(바라볼 점)을 중심으로 size(미터, 화면 세로에 담길 높이)만큼 담아 한 장 찍는다."""
    scene = bpy.context.scene
    cam = scene.camera
    cam.data.lens = lens
    if resolution:
        scene.render.resolution_x, scene.render.resolution_y = resolution
    aspect = scene.render.resolution_x / scene.render.resolution_y
    sensor_h = cam.data.sensor_width / max(aspect, 1.0) if aspect >= 1 else cam.data.sensor_width
    distance = size * lens / sensor_h
    target = Vector(target)
    cam.location = target + _orbit(azimuth, elevation) * distance
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.clip_start = 0.01
    cam.data.clip_end = distance * 4 + 100
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def render_views(out_dir, prefix, target, size, views=VIEWS, resolution=(900, 900)):
    """정면·측면·3/4 세 장을 `<prefix>-<view>.png` 로 찍는다."""
    os.makedirs(out_dir, exist_ok=True)
    paths = {}
    for view, (az, el) in views.items():
        paths[view] = render_view(os.path.join(out_dir, f"{prefix}-{view}.png"), target, size,
                                  az, el, resolution)
    return paths


# ---------- 내보내기 ----------

def export_glb(path, objects, frame_step=1):
    """objects(와 그 자식)만 glb로 내보낸다. 클립 이름 = 액션 이름, 위 +Y·앞 +Z.

    frame_step: 애니메이션 표본 간격(프레임). 키를 2프레임마다 찍었으면 2로 줄여 용량을 아낀다.
    """
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
        for child in obj.children_recursive:
            child.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    for obj in objects:
        if obj.type == "ARMATURE":
            if obj.animation_data:
                obj.animation_data.action = None
            reset_pose(obj)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_nla_strips=True,
        export_force_sampling=True,
        export_frame_step=frame_step,
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_anim_slide_to_zero=True,
        export_reset_pose_bones=True,
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_vertex_color="MATERIAL",
        export_all_vertex_colors=False,
        export_morph=False,
        export_extras=False,
        export_cameras=False,
        export_lights=False,
    )
    return path
