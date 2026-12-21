import type { BodyPart } from '@psv/shared';
import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { disposeObject } from '../dispose';
import { createBiteMarkLayer, visibleBiteParts } from './biteMarks';

const shortSleeves = { top: 'top_short_white', bottom: 'bottom_basic', hat: null };
const longSleeves = { top: 'top_basic', bottom: 'bottom_basic', hat: null };

function fakeView() {
  const root = new Object3D();
  const nodes = new Map<BodyPart, Object3D>();
  for (const part of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg', 'neck'] as const) {
    const node = new Object3D();
    nodes.set(part, node);
    root.add(node);
  }
  return { root, nodes, markNode: (part: BodyPart) => nodes.get(part) };
}

describe('visibleBiteParts', () => {
  it('옷이 덮은 부위는 숨긴다(반팔이면 팔이 보인다)', () => {
    expect([...visibleBiteParts(['leftArm', 'leftLeg'], longSleeves, true)]).toEqual([]);
    expect([...visibleBiteParts(['leftArm', 'leftLeg'], shortSleeves, true)]).toEqual(['leftArm']);
  });

  it('자국 표시를 끄면 모두 숨긴다', () => {
    expect([...visibleBiteParts(['leftArm'], shortSleeves, false)]).toEqual([]);
  });
});

describe('createBiteMarkLayer', () => {
  it('원하는 부위에만 데칼을 붙이고 떼며, 같은 목록이면 그대로 둔다', () => {
    const layer = createBiteMarkLayer();
    const view = fakeView();
    layer.sync(view, new Set<BodyPart>(['leftArm', 'neck']));
    expect(view.nodes.get('leftArm')?.children).toHaveLength(1);
    expect(view.nodes.get('neck')?.children).toHaveLength(1);
    expect(view.nodes.get('rightArm')?.children).toHaveLength(0);
    const decal = view.nodes.get('leftArm')?.children[0];
    layer.sync(view, new Set<BodyPart>(['leftArm', 'neck']));
    expect(view.nodes.get('leftArm')?.children[0]).toBe(decal);
    layer.sync(view, new Set<BodyPart>(['neck']));
    expect(view.nodes.get('leftArm')?.children).toHaveLength(0);
    layer.dispose();
  });

  it('데칼은 지오메트리·재질·텍스처를 함께 쓰고, 주민을 해제해도 공용 자원은 남는다', () => {
    const layer = createBiteMarkLayer();
    const a = fakeView();
    const b = fakeView();
    layer.sync(a, new Set<BodyPart>(['leftArm']));
    layer.sync(b, new Set<BodyPart>(['leftArm']));
    const da = a.nodes.get('leftArm')?.children[0] as unknown as {
      geometry: { uuid: string };
      material: { uuid: string };
    };
    const db = b.nodes.get('leftArm')?.children[0] as unknown as {
      geometry: { uuid: string };
      material: { uuid: string };
    };
    expect(da.geometry).toBe(db.geometry);
    expect(da.material).toBe(db.material);
    let disposed = 0;
    (
      da.geometry as unknown as { addEventListener(t: string, f: () => void): void }
    ).addEventListener('dispose', () => disposed++);
    disposeObject(a.root);
    expect(disposed).toBe(0);
    layer.dispose();
    expect(disposed).toBe(1);
  });
});
