import type { CloneMapDef, Vec2 } from '@psv/shared';
import {
  CanvasTexture,
  Group,
  MathUtils,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import { disposeObject } from '../dispose';

const PIN = { width: 96, height: 120, radius: 42, screen: 0.105 } as const;
/**
 * 핀 끝의 높이(m). 가까이서는 그릇 위에 뜬 북어를 덮고 먹는 씅질이의 머리 위에 선다. 내려다보는 카메라에서
 * 먼 그릇은 화면 맨 위에 걸리므로 near부터 멀수록 내려 far에서 바닥에 닿는다. 그래야 핀이 잘리지 않는다
 */
const HEIGHT = { top: 1.7, near: 14, far: 36 } as const;
const BOUNCE = { height: 0.35, ms: 700 } as const;

/** 북어 그림이 든 핀. 가구에 가려도 비치고 멀어도 같은 크기라 어디인지 바로 보인다 */
function pinMaterial(): SpriteMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = PIN.width;
  canvas.height = PIN.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const x = PIN.width / 2;
    const y = PIN.radius + 5;
    // 동그라미 아래쪽의 접점에서 뾰족한 끝으로 잇는다
    const open = 0.6;
    ctx.beginPath();
    ctx.arc(x, y, PIN.radius, Math.PI / 2 + open, Math.PI / 2 - open);
    ctx.lineTo(x, PIN.height - 5);
    ctx.closePath();
    ctx.fillStyle = '#ff5a3c';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.font = '50px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🐟', x, y + 3);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return new SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, fog: false });
}

/** 알림이 뜬 그릇 위의 표시 */
export interface BowlMarks {
  readonly root: Object3D;
  /** 매 프레임: noticed에 있는 그릇 번호에만 표시를 띄운다. eye = 카메라 자리 */
  update(noticed: readonly number[], nowMs: number, eye: Vec2): void;
  dispose(): void;
}

export function createBowlMarks({ bowls }: Pick<CloneMapDef, 'bowls'>): BowlMarks {
  const root = new Group();
  root.name = 'BowlMarks';
  const material = pinMaterial();
  const pins = bowls.map(({ x, z }) => {
    const pin = new Sprite(material);
    pin.center.set(0.5, 0);
    pin.scale.set((PIN.screen * PIN.width) / PIN.height, PIN.screen, 1);
    pin.position.set(x, 0, z);
    pin.renderOrder = 9;
    pin.visible = false;
    root.add(pin);
    return pin;
  });
  return {
    root,
    update(noticed, nowMs, eye) {
      const bounce = Math.abs(Math.sin((nowMs / BOUNCE.ms) * Math.PI)) * BOUNCE.height;
      pins.forEach((pin, bowl) => {
        pin.visible = noticed.includes(bowl);
        const away = Math.hypot(pin.position.x - eye.x, pin.position.z - eye.z);
        const low = MathUtils.clamp((away - HEIGHT.near) / (HEIGHT.far - HEIGHT.near), 0, 1);
        pin.position.y = HEIGHT.top * (1 - low) + bounce;
      });
    },
    dispose: () => disposeObject(root),
  };
}
