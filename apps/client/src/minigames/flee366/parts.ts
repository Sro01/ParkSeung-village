import type { BufferGeometry } from 'three';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const tmpColor = new Color();
const tmpMatrix = new Matrix4();

/**
 * 박스·원기둥·뿔·구슬을 버텍스 컬러가 든 지오메트리 하나로 합친다(재질 하나로 한 번에 그린다).
 * 플랫 셰이딩 느낌을 위해 모두 인덱스 없이 만든다.
 */
export function createParts() {
  const list: BufferGeometry[] = [];

  const add = (
    source: BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    rotZ = 0,
  ) => {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute('uv');
    tmpMatrix.makeRotationY(rotY);
    if (rotZ !== 0) geometry.applyMatrix4(new Matrix4().makeRotationZ(rotZ));
    geometry.applyMatrix4(tmpMatrix);
    geometry.translate(x, y, z);
    tmpColor.set(color);
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    list.push(geometry);
  };

  return {
    /** 가운데 (x,y,z)에 놓인 w×h×d 상자 */
    box(
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      color: string,
      rotY = 0,
      rotZ = 0,
    ) {
      add(new BoxGeometry(w, h, d), color, x, y, z, rotY, rotZ);
    },
    /** 바닥 중심 (x,y,z)에서 위로 h인 원기둥(위·아래 반지름이 다르면 화분 모양) */
    cylinder(
      x: number,
      y: number,
      z: number,
      rTop: number,
      rBottom: number,
      h: number,
      color: string,
      segments = 8,
    ) {
      add(new CylinderGeometry(rTop, rBottom, h, segments).translate(0, h / 2, 0), color, x, y, z);
    },
    /** 바닥 중심 (x,y,z)에서 위로 h인 뿔. 네 면이면 사각뿔(지붕) */
    cone(x: number, y: number, z: number, r: number, h: number, color: string, segments = 4) {
      add(
        new CylinderGeometry(0, r, h, segments).translate(0, h / 2, 0),
        color,
        x,
        y,
        z,
        Math.PI / 4,
      );
    },
    /** 각진 구슬(나뭇잎·화분 속 풀) */
    blob(x: number, y: number, z: number, r: number, color: string) {
      add(new IcosahedronGeometry(r, 0), color, x, y, z);
    },
    build(): BufferGeometry {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      list.length = 0;
      if (!merged) throw new Error('지오메트리를 합치지 못했습니다');
      return merged;
    },
  };
}
