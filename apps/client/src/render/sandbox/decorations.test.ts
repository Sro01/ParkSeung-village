import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import {
  APPEAR_MS,
  appearScale,
  createDecorationTracker,
  createDecorationAppear,
} from './decorations';

describe('createDecorationTracker', () => {
  it('처음 받은 목록은 새 장식이 아니다(입장 때 이미 있던 것은 바로 보인다)', () => {
    const t = createDecorationTracker();
    expect(t.update(['deco_0', 'deco_1'])).toEqual([]);
    expect(t.update(['deco_0', 'deco_1', 'deco_2'])).toEqual(['deco_2']);
    expect(t.update(['deco_0', 'deco_1', 'deco_2'])).toEqual([]);
  });

  it('미니게임 중에 여러 판이 쌓여도 새로 생긴 것을 모두 돌려준다', () => {
    const t = createDecorationTracker();
    t.update([]);
    expect(t.update(['deco_0'])).toEqual(['deco_0']);
    expect(t.update(['deco_0', 'deco_1', 'deco_2'])).toEqual(['deco_1', 'deco_2']);
  });
});

describe('appearScale', () => {
  it('0에서 시작해 조금 넘쳤다가 1로 끝난다', () => {
    expect(appearScale(0)).toBe(0);
    expect(appearScale(APPEAR_MS)).toBe(1);
    expect(appearScale(APPEAR_MS * 2)).toBe(1);
    const peak = Math.max(
      ...Array.from({ length: 50 }, (_, i) => appearScale((APPEAR_MS * i) / 50)),
    );
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.4);
  });
});

describe('createDecorationAppear', () => {
  it('미뤄 둔 장식은 숨겨 두었다가 play 하면 1초 동안 커지며 나타난다', () => {
    const obj = new Object3D();
    obj.visible = true;
    const appear = createDecorationAppear();
    appear.hold(obj);
    expect(obj.scale.x).toBe(0);
    appear.play();
    appear.update(APPEAR_MS / 2);
    expect(obj.scale.x).toBeGreaterThan(0);
    appear.update(APPEAR_MS);
    expect(obj.scale.x).toBe(1);
    expect(appear.busy).toBe(false);
  });
});
