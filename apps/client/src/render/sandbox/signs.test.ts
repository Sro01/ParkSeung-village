import { describe, expect, it } from 'vitest';
import { MINIGAMES } from '@psv/shared';
import { SIGN_FACE_NODES, canvasSizeFor, planSign, signSpec, type SignPlan } from './signs';

// 한글 한 글자 폭 = 글자 크기로 보는 가짜 측정
const measure = (text: string, size: number) => Array.from(text).length * size;

function within(plan: SignPlan, area: { x0: number; x1: number; y0: number; y1: number }) {
  for (const t of plan.texts) {
    const w = measure(t.text, t.size);
    expect(t.x - w / 2).toBeGreaterThanOrEqual(area.x0 - 0.5);
    expect(t.x + w / 2).toBeLessThanOrEqual(area.x1 + 0.5);
    expect(t.y - t.size / 2).toBeGreaterThanOrEqual(area.y0 - 0.5);
    expect(t.y + t.size / 2).toBeLessThanOrEqual(area.y1 + 0.5);
  }
}

describe('canvasSizeFor', () => {
  it('면 비율대로, 긴 변 512', () => {
    expect(canvasSizeFor(2.18)).toEqual({ width: 512, height: 235 });
    expect(canvasSizeFor(0.36)).toEqual({ width: 184, height: 512 });
    expect(canvasSizeFor(1)).toEqual({ width: 512, height: 512 });
  });
});

describe('planSign', () => {
  it('모든 글자 면의 글자가 캔버스·글자 영역 안에 들어간다', () => {
    for (const node of SIGN_FACE_NODES) {
      const spec = signSpec(
        node,
        node === 'minigame_gate_sign' ? MINIGAMES.flee366.name : undefined,
      );
      const plan = planSign(spec, measure);
      expect(plan.width).toBeLessThanOrEqual(512);
      expect(plan.height).toBeLessThanOrEqual(512);
      expect(plan.texts.length).toBeGreaterThan(0);
      const a = spec.area ?? { u0: 0, u1: 1, v0: 0, v1: 1 };
      within(plan, {
        x0: a.u0 * plan.width,
        x1: a.u1 * plan.width,
        y0: (1 - a.v1) * plan.height,
        y1: (1 - a.v0) * plan.height,
      });
    }
  });

  it('전광판 문구는 사진을 피해 u 0.36~0.97 안에 두 줄', () => {
    const plan = planSign(signSpec('billboard_caption'), measure);
    expect(plan.texts.map((t) => t.text)).toEqual(['이장님', '박씅질']);
    for (const t of plan.texts) {
      const w = measure(t.text, t.size);
      expect(t.x - w / 2).toBeGreaterThanOrEqual(0.36 * plan.width - 0.5);
      expect(t.x + w / 2).toBeLessThanOrEqual(0.97 * plan.width + 0.5);
    }
    expect(plan.background.kind).toBe('gradient');
  });

  it('간판 글자는 면 높이를 넉넉히 쓴다(선명하게)', () => {
    const plan = planSign(signSpec('gate_arch_sign'), measure);
    expect(plan.texts).toHaveLength(1);
    expect(plan.texts[0]?.size).toBeGreaterThan(plan.height * 0.5);
  });

  it('세로 글자 면은 한 글자씩 위에서 아래로', () => {
    const plan = planSign(signSpec('monument_face'), measure);
    expect(plan.texts.length).toBeGreaterThan(1);
    const ys = plan.texts.map((t) => t.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(new Set(plan.texts.map((t) => t.x)).size).toBe(1);
  });

  it('미니게임 이름이 길어도 줄여서 넣는다', () => {
    const plan = planSign(signSpec('minigame_gate_sign', '아주아주아주 긴 미니게임 이름'), measure);
    within(plan, { x0: 0, x1: plan.width, y0: 0, y1: plan.height });
  });

  it('방향 표지판 화살표가 맞는 쪽에 있다', () => {
    expect(signSpec('sign_dong101_face').lines[0]?.endsWith('→')).toBe(true);
    expect(signSpec('sign_parkseung_face').lines[0]?.startsWith('←')).toBe(true);
  });
});
