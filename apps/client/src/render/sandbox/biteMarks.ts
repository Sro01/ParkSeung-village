import { BODY_PARTS, exposedParts, type BodyPart, type Outfit } from '@psv/shared';
import {
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  type Object3D,
} from 'three';
import { markShared, unmarkShared } from '../dispose';

/** 보일 자국: 표시가 켜져 있고 옷이 덮지 않은 부위만 */
export function visibleBiteParts(
  marks: Iterable<BodyPart>,
  outfit: Outfit,
  show: boolean,
): Set<BodyPart> {
  const visible = new Set<BodyPart>();
  if (!show) return visible;
  const exposed = new Set(exposedParts(outfit));
  for (const part of marks) if (exposed.has(part)) visible.add(part);
  return visible;
}

/** 데칼을 붙일 주민(ResidentView의 markNode 통로) */
export interface MarkTarget {
  markNode(part: BodyPart): Object3D | undefined;
}

export interface BiteMarkLayer {
  /** 그 주민의 자국을 parts와 같게 맞춘다(같으면 아무것도 안 한다. 매 프레임 불러도 된다) */
  sync(view: MarkTarget, parts: ReadonlySet<BodyPart>): void;
  /** 공용 지오메트리·재질·텍스처를 해제한다(붙어 있던 데칼은 주민과 함께 사라진다) */
  dispose(): void;
}

// 자국 한 변(m). 팔뚝 옆면을 거의 채워 보통 카메라 거리(6.5m)에서도 땀이 보이게
const DECAL_SIZE = 0.15;
// 피부 바깥(+Z)으로 띄워 겹쳐 깜빡이지 않게
const DECAL_LIFT = 0.012;

/** 마르지엘라 네 땀: 네모 네 모서리에 짧은 흰 실 한 땀씩(어두운 테두리로 피부 위에서도 보이게) */
function drawStitches(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const s = canvas.width;
  const stitches: [number, number, number, number][] = [
    [0.12, 0.34, 0.34, 0.12],
    [0.66, 0.12, 0.88, 0.34],
    [0.12, 0.66, 0.34, 0.88],
    [0.66, 0.88, 0.88, 0.66],
  ];
  ctx.lineCap = 'round';
  for (const [width, color] of [
    [s * 0.2, 'rgba(70,25,25,0.7)'],
    [s * 0.12, '#ffffff'],
  ] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    for (const [x1, y1, x2, y2] of stitches) {
      ctx.beginPath();
      ctx.moveTo(x1 * s, y1 * s);
      ctx.lineTo(x2 * s, y2 * s);
      ctx.stroke();
    }
  }
}

export function createBiteMarkLayer(): BiteMarkLayer {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  drawStitches(canvas);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const geometry = new PlaneGeometry(DECAL_SIZE, DECAL_SIZE);
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  // 데칼은 주민 노드의 자식이라 주민을 해제할 때 disposeObject가 지나가도 공용 자원은 남긴다
  markShared(geometry, material, texture);

  const applied = new WeakMap<MarkTarget, Map<BodyPart, Mesh>>();
  const worldScale = new Vector3();

  return {
    sync(view, parts) {
      let have = applied.get(view);
      if (!have) {
        if (parts.size === 0) return;
        have = new Map();
        applied.set(view, have);
      }
      for (const part of BODY_PARTS) {
        const mesh = have.get(part);
        if (parts.has(part) === (mesh !== undefined)) continue;
        if (mesh) {
          mesh.removeFromParent();
          have.delete(part);
          continue;
        }
        const node = view.markNode(part);
        if (!node) continue;
        const decal = new Mesh(geometry, material);
        decal.name = `BiteMark_${part}`;
        // 뼈대 배율과 상관없이 같은 크기로 보이게
        node.getWorldScale(worldScale);
        decal.scale.set(1 / (worldScale.x || 1), 1 / (worldScale.y || 1), 1 / (worldScale.z || 1));
        decal.position.z = DECAL_LIFT * decal.scale.z;
        node.add(decal);
        have.set(part, decal);
      }
    },
    dispose() {
      unmarkShared(geometry, material, texture);
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
