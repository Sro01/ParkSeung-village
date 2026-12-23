import { Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import { createSignTexture } from '../sandbox/signs';
import { furnitureMaterial, LIT_GAIN } from './furnitureModels';
import { ShapeKit } from './shapeKit';

const SIGN = { w: 1.1, h: 0.3 };

/** 101동 앞마당의 마이룸 현관. 원점 바닥 가운데, 앞 +z, 높이 약 2.6m. 해제는 disposeObject */
export function createRoomDoor(): Group {
  const k = new ShapeKit();
  const frame = '#fff0d8';
  const leaf = '#ee8a54';
  const trim = '#d06f3d';

  k.box('#b9b2a8', [1.8, 0.08, 0.58], [0, 0, 0], { r: 0.03 });
  for (const s of [-1, 1]) {
    k.box(frame, [0.2, 2.3, 0.32], [s * 0.66, 0.06, -0.1], { r: 0.04 });
    k.cyl('#c96f48', 0.1, 0.075, 0.17, [s * 0.76, 0.08, 0.17], { seg: 14 });
    k.ball('#5fae5c', 0.12, [s * 0.76, 0.33, 0.17], { seg: 12 });
    k.ball('#ffd46b', 0.035, [s * 0.76 + 0.05, 0.38, 0.26], { seg: 8 });
    k.ball('#f7a9b8', 0.035, [s * 0.76 - 0.05, 0.31, 0.27], { seg: 8 });
  }
  k.box(frame, [1.52, 0.42, 0.32], [0, 1.95, -0.1], { r: 0.04 });
  k.box(leaf, [1.14, 1.9, 0.14], [0, 0.07, -0.1], { r: 0.03 });
  k.box(trim, [0.84, 0.62, 0.04], [0, 0.24, -0.025]);
  k.box('#f7a573', [0.72, 0.5, 0.04], [0, 0.3, -0.015]);
  k.cyl(frame, 0.29, 0.29, 0.06, [0, 1.37, -0.03], { rot: [1.57, 0, 0], seg: 28 });
  k.cyl('#a9ddf5', 0.23, 0.23, 0.07, [0, 1.365, -0.025], { rot: [1.57, 0, 0], seg: 28 });
  k.box(frame, [0.46, 0.035, 0.03], [0, 1.383, 0.005], { r: 0.01 });
  k.box(frame, [0.035, 0.46, 0.03], [0, 1.17, 0.005], { r: 0.01 });
  k.ball('#ffd46b', 0.055, [0.43, 1.02, 0.03], { seg: 12 });
  k.box('#7a5a3c', [0.9, 0.025, 0.28], [0, 0.075, 0.14], { r: 0.01 });
  k.box('#c79a5c', [0.8, 0.025, 0.2], [0, 0.081, 0.14], { r: 0.01 });

  // 앞으로 기운 줄무늬 차양
  k.within([0, 2.43, -0.045], [0.32, 0, 0], [1, 1, 1], () => {
    for (let i = 0; i < 8; i++)
      k.box(i % 2 ? '#fff6e6' : '#e4685f', [0.23, 0.07, 0.52], [-0.805 + i * 0.23, 0, 0], {
        r: 0.025,
      });
  });

  // 글자판은 위에서 내려다봐도 가리지 않게 차양 앞에 건다
  k.box('#5c3620', [SIGN.w + 0.08, SIGN.h + 0.08, 0.05], [0, 2.16, 0.235]);

  const group = new Group();
  group.name = 'RoomDoor';
  group.add(new Mesh(k.build({ gain: LIT_GAIN }), furnitureMaterial()));

  const face = new PlaneGeometry(SIGN.w, SIGN.h);
  // 글자판 텍스처는 flipY=false라 면의 v를 뒤집어 맞춘다
  const uv = face.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const texture = createSignTexture(
    {
      aspect: SIGN.w / SIGN.h,
      lines: ['마이룸'],
      background: { kind: 'solid', color: '#7a4a2a' },
      color: '#fff3cf',
      border: '#ffd46b',
      // 한글 글꼴은 middle 기준선에서 위로 치우쳐 보인다
      area: { u0: 0, u1: 1, v0: 0, v1: 0.86 },
    },
    4,
  );
  const sign = new Mesh(face, new MeshBasicMaterial({ map: texture }));
  sign.position.set(0, 2.35, 0.262);
  group.add(sign);
  return group;
}
