import {
  CanvasTexture,
  Group,
  SkinnedMesh,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import { CLONE_TUNING, type CloneServerMessages } from '@psv/shared';
import { disposeObject } from '../dispose';
import { createResidentView, RESIDENT_LABEL_HEIGHT } from '../sandbox/avatars';
import { SIGN_FONT } from '../sandbox/signs';
import { createDissolve } from './dissolve';

const { cloneMs, residentMs } = CLONE_TUNING.vanish;

// 씅질이의 홀로그램이 옅어지는 사이에 나타나 손을 흔들고, 상태에서 빠지기 조금 전에 다 사라진다
const APPEAR = { from: cloneMs * 0.3, to: cloneMs * 0.9 };
const LEAVE = { from: residentMs * 0.76, to: residentMs - CLONE_TUNING.tickMs };
const RENDER_ORDER = 1;

/** 탈락한 지 ms가 지났을 때 주민이 안 보이는 정도(1 = 안 보임, 0 = 다 보임) */
export function residentGone(ms: number): number {
  const at = (s: { from: number; to: number }) =>
    Math.min(1, Math.max(0, (ms - s.from) / (s.to - s.from)));
  return Math.max(1 - at(APPEAR), at(LEAVE));
}

const LABEL = { height: 44, font: 26, pad: 18, screen: 0.056 } as const;

/** 닉네임. 화면에서 늘 같은 크기라 멀리서 들켜도 누구인지 읽힌다 */
function nameTag(nickname: string): Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = `700 ${LABEL.font}px ${SIGN_FONT}`;
  if (ctx) ctx.font = font;
  canvas.width = Math.ceil((ctx?.measureText(nickname).width ?? 0) + LABEL.pad * 2);
  canvas.height = LABEL.height;
  if (ctx) {
    ctx.fillStyle = 'rgb(20 24 34 / 0.72)';
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 14);
    ctx.fill();
    // 크기를 바꾸면 글꼴 설정이 지워진다
    ctx.font = font;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(nickname, canvas.width / 2, canvas.height / 2 + 1);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const tag = new Sprite(
    new SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, fog: false }),
  );
  tag.name = 'RevealName';
  tag.scale.set((LABEL.screen * canvas.width) / canvas.height, LABEL.screen, 1);
  tag.position.y = RESIDENT_LABEL_HEIGHT;
  tag.renderOrder = 10;
  return tag;
}

/** 홀로그램 안에서 드러난 주민 */
export interface Reveal {
  readonly root: Object3D;
  /** ms = 홀로그램이 꺼지기 시작한 뒤 지난 시간 */
  update(ms: number, dtMs: number): void;
  dispose(): void;
}

export async function createReveal(who: CloneServerMessages['reveal']): Promise<Reveal> {
  const view = await createResidentView(who.gender, who.outfit);
  const root = new Group();
  root.name = 'Reveal';
  const tag = nameTag(who.nickname);
  root.add(view.root, tag);
  const body = view.root.getObjectByName('ResidentMesh');
  if (!(body instanceof SkinnedMesh)) throw new Error('주민 모델에 몸이 없다');
  // 몸은 나타나고 사라질 때까지 홀로그램 재질로만 그린다
  body.visible = false;
  const ghost = createDissolve([body], body.skeleton, RENDER_ORDER);
  root.add(ghost.root);
  let waved = false;

  return {
    root,
    update(ms, dtMs) {
      const gone = residentGone(ms);
      root.visible = gone < 1;
      if (gone === 0 && !waved) {
        waved = true;
        view.play('wave', { timeScale: 1.4 });
      }
      tag.material.opacity = 1 - gone;
      ghost.update(gone, dtMs);
      view.update(dtMs);
    },
    dispose() {
      ghost.dispose();
      view.dispose();
      disposeObject(root);
    },
  };
}
