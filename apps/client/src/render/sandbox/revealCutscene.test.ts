import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  REVEAL_DURATION_MS,
  REVEAL_SKIP_AFTER_MS,
  aptRise,
  revealCameraPose,
  revealFov,
  revealPhase,
  REVEAL_STAGE,
} from './revealCutscene';

describe('revealPhase', () => {
  it('뜸("사실…") → 제목("사실 마을도 아님.") → 작은 글씨 → 끝', () => {
    const order = [0, 1000, 2500, 5000, 6500, 9500, REVEAL_DURATION_MS + 1].map(revealPhase);
    expect(order).toEqual(['intro', 'intro', 'hint', 'title', 'subtitle', 'outro', 'done']);
  });

  it('전체 8~12초, 건너뛰기는 3초 뒤부터', () => {
    expect(REVEAL_DURATION_MS).toBeGreaterThanOrEqual(8000);
    expect(REVEAL_DURATION_MS).toBeLessThanOrEqual(12000);
    expect(REVEAL_SKIP_AFTER_MS).toBe(3000);
  });
});

describe('revealCameraPose', () => {
  const from = { pos: new Vector3(10, 4, 25), look: new Vector3(14, 1.5, 21) };
  const pos = new Vector3();
  const look = new Vector3();

  it('처음엔 내 카메라 그대로, 가운데는 마을을 내려다보는 넓은 자리, 끝엔 다시 내 카메라', () => {
    revealCameraPose(0, from, pos, look);
    expect(pos.distanceTo(from.pos)).toBeLessThan(1e-6);
    revealCameraPose(6500, from, pos, look);
    expect(pos.distanceTo(REVEAL_STAGE.camera)).toBeLessThan(3);
    revealCameraPose(REVEAL_DURATION_MS, from, pos, look);
    expect(pos.distanceTo(from.pos)).toBeLessThan(1e-6);
    expect(look.distanceTo(from.look)).toBeLessThan(1e-6);
  });

  it('빠지는 동안 위·뒤로 움직인다(높이가 줄곧 올라간다)', () => {
    let lastY = -Infinity;
    for (let t = 600; t <= 4800; t += 200) {
      revealCameraPose(t, from, pos, look);
      expect(pos.y).toBeGreaterThanOrEqual(lastY - 1e-6);
      lastY = pos.y;
    }
  });
});

describe('aptRise', () => {
  it('아파트는 카메라가 빠지는 동안 땅에서 솟아 제목 전에 다 선다', () => {
    expect(aptRise(0)).toBe(0);
    expect(aptRise(4500)).toBe(1);
    expect(aptRise(2500)).toBeGreaterThan(0);
    expect(aptRise(2500)).toBeLessThan(1);
  });
});

describe('revealFov', () => {
  it('넓은 자리에서 화각을 넓혔다가 끝나면 원래대로', () => {
    expect(revealFov(0, 50)).toBe(50);
    expect(revealFov(6500, 50)).toBe(REVEAL_STAGE.fov);
    expect(revealFov(REVEAL_DURATION_MS, 50)).toBe(50);
  });
});
