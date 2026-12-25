import { describe, expect, it } from 'vitest';
import { createFpsCounter } from './fpsMeter';

/** step(ms) 간격으로 total(ms) 동안 넣고 나온 값들을 모은다 */
function run(
  count: ReturnType<typeof createFpsCounter>,
  from: number,
  step: number,
  total: number,
) {
  const out: number[] = [];
  for (let t = from; t <= from + total; t += step) {
    const fps = count(t, t === from);
    if (fps !== null) out.push(fps);
  }
  return out;
}

describe('fps 세기', () => {
  it('실제 간격 그대로 0.5초쯤마다 알린다', () => {
    expect(run(createFpsCounter(), 5000, 1000 / 60, 2100)).toEqual([60, 60, 60, 60]);
    expect(run(createFpsCounter(), 5000, 1000 / 30, 1100)).toEqual([30, 30]);
    // 엔진이 100ms에서 자르는 아주 느린 화면도 그대로 잰다
    expect(run(createFpsCounter(), 5000, 250, 1000)).toEqual([4, 4]);
  });

  it('탭을 숨겼다 돌아오거나 오래 멈춘 시간은 섞지 않는다', () => {
    const count = createFpsCounter();
    run(count, 0, 1000 / 60, 300);
    expect(run(count, 60_000, 1000 / 60, 600)).toEqual([60]);
    expect(count(65_000, false)).toBeNull();
    for (let i = 1; i < 25; i++) expect(count(65_000 + i * 20, false)).toBeNull();
    expect(count(65_500, false)).toBe(50);
  });
});
