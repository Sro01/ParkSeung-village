import { groundHeight, type HouseDef, type HouseResident, type MapDef } from '@psv/shared';
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import { shortName } from '@/text/shortName';
import { instancePart, type FadePart } from './propFader';
import { createSignTexture, redrawSign, type SignSpec } from './signs';

// 문 위 차양과 처마 사이(0.7m)의 벽에 붙인다
const FACE = { w: 2.6, h: 0.5 };
const FRAME = 0.05;
const BOARD_DEPTH = 0.1;
// 문 앞 표시가 집 계단과 화단 사이 두 칸에 들어가게 줄인다
const MARKER_SCALE = 0.75;
const SOLO_NAME_MAX = 6;
const SHARED_NAME_MAX = 4;
const NOWHERE = new Matrix4().makeScale(0, 0, 0);

/** 문패에 쓰는 글. names는 그 집에 사는 사람(자리를 잡은 차례, 한 명 이상) */
export function plateText(names: readonly string[]): string {
  const [first = '', second] = names;
  if (second === undefined) return `${shortName(first, SOLO_NAME_MAX)}네 집`;
  const lead = `${shortName(first, SHARED_NAME_MAX)}네`;
  return names.length === 2
    ? `${lead} · ${shortName(second, SHARED_NAME_MAX)}네`
    : `${lead} 외 ${names.length - 1}명`;
}

/** 마을 입구 아치 간판과 같은 색 */
const signOf = (text: string): SignSpec => ({
  aspect: FACE.w / FACE.h,
  lines: [text],
  background: { kind: 'solid', color: '#fff0c9' },
  color: '#6e3510',
  area: { u0: 0.04, u1: 0.96, v0: 0.12, v1: 0.88 },
  fill: 0.86,
});

function faceGeometry() {
  const face = new PlaneGeometry(FACE.w, FACE.h);
  // 글자 텍스처는 flipY=false라 면의 v를 뒤집어 맞춘다
  const uv = face.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return face;
}

export interface HousePlates {
  readonly root: Group;
  /** 집마다 문패를 이루는 메시. 집이 반투명해질 때 함께 옅어지게 한다 */
  readonly parts: readonly (readonly FadePart[])[];
  /** 주인이 있는 집에만 문패와 문 앞 표시를 보이고, 바뀐 집의 글자만 다시 그린다 */
  setResidents(residents: readonly HouseResident[]): void;
  dispose(): void;
}

interface Plate {
  matrix: Matrix4;
  doorMatrix: Matrix4;
  /** 걸려 있는 글. 주인이 없으면 null */
  text: string | null;
  /** 집이 반투명해져 원본을 감췄다 */
  hidden: boolean;
  /** 처음 주인이 생길 때 만든다 */
  face: Mesh<BufferGeometry, MeshBasicMaterial> | null;
}

/** 주인이 있는 집의 표시: 문 위 "○○네 집" 문패와 문 앞 바닥 표시. marker(포털과 같은 것)는 부른 쪽이 해제한다 */
export function createHousePlates(
  map: MapDef,
  marker: { geometry: BufferGeometry; material: Material },
  anisotropy: number,
): HousePlates {
  const root = new Group();
  root.name = 'HousePlates';
  const boardGeo = new BoxGeometry(FACE.w + FRAME * 2, FACE.h + FRAME * 2, BOARD_DEPTH);
  boardGeo.translate(0, 0, -BOARD_DEPTH / 2 - 0.005);
  const faceGeo = faceGeometry();
  const wood = new MeshLambertMaterial({ color: '#8a4a1c' });

  const plates = map.houses.map(({ door, sign, rotY }: HouseDef): Plate => ({
    matrix: new Matrix4().makeRotationY(rotY).setPosition(sign.x, sign.y, sign.z),
    doorMatrix: new Matrix4()
      .makeScale(MARKER_SCALE, MARKER_SCALE, MARKER_SCALE)
      .setPosition(door.x, groundHeight(map, door), door.z),
    text: null,
    hidden: false,
    face: null,
  }));
  const instances = (
    name: string,
    geometry: BufferGeometry,
    material: Material,
    at: (p: Plate) => Matrix4,
  ) => {
    const mesh = new InstancedMesh(geometry, material, plates.length);
    mesh.name = name;
    // 화면 밖 판정은 모든 집에 다 있을 때의 크기로 한다
    plates.forEach((p, i) => mesh.setMatrixAt(i, at(p)));
    mesh.computeBoundingSphere();
    mesh.visible = false;
    root.add(mesh);
    return mesh;
  };
  const boards = instances('HouseBoards', boardGeo, wood, (p) => p.matrix);
  const marks = instances('HouseMarkers', marker.geometry, marker.material, (p) => p.doorMatrix);
  marks.renderOrder = 2;

  const show = (plate: Plate, i: number) => {
    const owned = plate.text !== null;
    boards.setMatrixAt(i, owned && !plate.hidden ? plate.matrix : NOWHERE);
    boards.instanceMatrix.needsUpdate = true;
    marks.setMatrixAt(i, owned ? plate.doorMatrix : NOWHERE);
    marks.instanceMatrix.needsUpdate = true;
    if (plate.face) plate.face.visible = owned && !plate.hidden;
  };
  plates.forEach(show);

  const write = (plate: Plate, text: string) => {
    if (plate.face) {
      // 반투명해진 동안에도 같은 텍스처를 쓰는 재질이 있으므로 새로 만들지 않고 그 자리에 다시 그린다
      redrawSign(plate.face.material.map as CanvasTexture, signOf(text));
      return;
    }
    const map = createSignTexture(signOf(text), anisotropy);
    plate.face = new Mesh(faceGeo, new MeshBasicMaterial({ map }));
    plate.face.name = 'HousePlate';
    plate.face.matrixAutoUpdate = false;
    plate.face.matrix.copy(plate.matrix);
    root.add(plate.face);
  };

  return {
    root,
    parts: plates.map((plate, i) => {
      const present = () => plate.text !== null;
      return [
        {
          ...instancePart(boards, i, plate.matrix),
          present,
          setHidden(hidden) {
            plate.hidden = hidden;
            show(plate, i);
          },
        },
        {
          geometry: faceGeo,
          get material() {
            return plate.face?.material ?? wood;
          },
          matrix: plate.matrix,
          flat: true,
          present,
          // 판과 함께 감춘다
          setHidden: () => undefined,
        },
      ];
    }),
    setResidents(residents) {
      const names = plates.map((): string[] => []);
      for (const r of residents) names[r.house]?.push(r.nickname);
      plates.forEach((plate, i) => {
        const living = names[i] ?? [];
        const text = living.length > 0 ? plateText(living) : null;
        if (text === plate.text) return;
        plate.text = text;
        if (text !== null) write(plate, text);
        show(plate, i);
      });
      boards.visible = marks.visible = residents.length > 0;
    },
    dispose() {
      root.removeFromParent();
      boards.dispose();
      marks.dispose();
      boardGeo.dispose();
      faceGeo.dispose();
      wood.dispose();
      for (const { face } of plates) {
        face?.material.map?.dispose();
        face?.material.dispose();
      }
    },
  };
}
