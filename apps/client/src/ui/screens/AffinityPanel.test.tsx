import { dayKey } from '@psv/game-core';
import { INTERACTIONS, createProgress, type PlayerProgress } from '@psv/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { useProgressStore } from '@/store/progress';
import { AffinityPanel } from './AffinityPanel';

function seed(patch: Partial<PlayerProgress> = {}) {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '집사', 'female', 1), ...patch },
  });
}

const noop = () => undefined;
// 단계 행만(행 안의 상호작용 목록 항목은 제외)
const stepRows = () => Array.from(screen.getByRole('list', { name: '친밀도 단계' }).children);

describe('AffinityPanel', () => {
  beforeEach(() => seed());
  afterEach(cleanup);

  test('닫혀 있으면 그리지 않는다', () => {
    render(<AffinityPanel open={false} onOpenChange={noop} />);
    expect(screen.queryByText(/오늘/)).toBeNull();
  });

  test('오늘 얻은 양 N/60과 단계 7개, 단계별로 열리는 상호작용을 보인다', () => {
    seed({
      affinityPoints: 130,
      affinityDay: { dayKey: dayKey(Date.now()), gained: 25, perInteraction: {} },
    });
    render(<AffinityPanel open onOpenChange={noop} />);
    expect(screen.getByText('오늘 25/60')).toBeTruthy();
    const steps = stepRows();
    expect(steps).toHaveLength(7);
    expect(steps[0]?.textContent).toContain('북어 드리기');
    expect(steps[0]?.textContent).toContain('궁디팡팡');
    expect(steps[1]?.textContent).toContain('츄르 주기');
    expect(steps[1]?.textContent).toContain('머리 쓰다듬기');
    expect(steps[6]?.textContent).toContain('새로 열리는 것 없음');
  });

  test('저장된 날이 오늘이 아니면 0, 잠긴 단계만 "N단계에서 열림"', () => {
    seed({
      affinityPoints: 130,
      affinityDay: { dayKey: '2020-01-01', gained: 40, perInteraction: {} },
    });
    render(<AffinityPanel open onOpenChange={noop} />);
    expect(screen.getByText('오늘 0/60')).toBeTruthy();
    const steps = stepRows();
    expect(steps[2]?.textContent).not.toContain('에서 열림');
    expect(steps[2]?.getAttribute('aria-current')).toBe('step');
    expect(steps[3]?.textContent).toContain('4단계에서 열림');
    expect(steps[6]?.textContent).toContain('7단계에서 열림');
    // 이름은 한 번만, "N단계에서 열림"도 한 번만(머리에 "4단계 · 캔따개 4단계에서 열림"이 이어 붙지 않는다)
    expect(steps[3]?.textContent?.match(/캔따개/g)).toHaveLength(1);
    expect(steps[3]?.textContent?.match(/에서 열림/g)).toHaveLength(1);
    expect(steps[3]?.textContent).not.toContain('캔따개 4단계에서');
  });

  test('상호작용마다 "+N · 하루 M번"을 정의에서 읽어 보이고, 안내 한 줄이 있다', () => {
    render(<AffinityPanel open onOpenChange={noop} />);
    const first = stepRows()[0];
    const { giveBugeo, pat } = INTERACTIONS;
    expect(first?.textContent).toContain(
      `북어 드리기 +${giveBugeo.affinity} · 하루 ${giveBugeo.dailyLimit}번`,
    );
    expect(first?.textContent).toContain(`궁디팡팡 +${pat.affinity} · 하루 ${pat.dailyLimit}번`);
    expect(screen.getByText(/씅질이와 놀아 주면 친밀도가 쌓여요 \(하루 최대 60\)/)).toBeTruthy();
  });

  test('저장된 날이 미래(시계 되돌림)면 메뉴와 같은 기준으로 그 날의 양을 보인다', () => {
    seed({ affinityDay: { dayKey: '2999-01-01', gained: 60, perInteraction: {} } });
    render(<AffinityPanel open onOpenChange={noop} />);
    expect(screen.getByText('오늘 60/60')).toBeTruthy();
  });
});
