import { MAPS } from '@psv/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { useSandboxHud } from '@/store/hud';
import {
  CAT_MINIMAP_RADIUS,
  fitMinimap,
  isCatOnMinimap,
  Minimap,
  minimapMarkers,
  toMinimap,
  type MinimapHandle,
} from './Minimap';

describe('미니맵 계산', () => {
  test('맵 비율을 지켜 상자 안에 맞추고 좌표를 옮긴다(x → 오른쪽, z → 아래)', () => {
    const park = MAPS.parkseung; // 100 × 40m
    const t = fitMinimap(park, 200, 200);
    expect(t.scale).toBe(2);
    expect(t.width).toBe(200);
    expect(t.height).toBe(80);
    expect(toMinimap(t, { x: 0, z: 0 })).toEqual({ x: 0, y: 0 });
    expect(toMinimap(t, { x: 50, z: 20 })).toEqual({ x: 100, y: 40 });

    const dong = MAPS.dong101; // 48 × 64m — 세로가 긴 맵은 높이에 맞춘다
    const d = fitMinimap(dong, 200, 128);
    expect(d.scale).toBe(2);
    expect(d.width).toBe(96);
    expect(d.height).toBe(128);
  });

  test('씅질이는 내 15m 안일 때만 보인다', () => {
    expect(CAT_MINIMAP_RADIUS).toBe(15);
    const me = { x: 10, z: 10 };
    expect(isCatOnMinimap(me, { x: 10, z: 25 })).toBe(true);
    expect(isCatOnMinimap(me, { x: 10, z: 25.01 })).toBe(false);
    expect(isCatOnMinimap(me, { x: 20, z: 20 })).toBe(true);
    expect(isCatOnMinimap(null, { x: 10, z: 10 })).toBe(false);
    expect(isCatOnMinimap(me, null)).toBe(false);
  });

  test('석상이 있는 맵만 석상 표시', () => {
    const park = MAPS.parkseung;
    expect(minimapMarkers(park, [], null).filter((m) => m.kind === 'statue')).toEqual([
      { kind: 'statue', at: park.statue },
    ]);
    expect(minimapMarkers(MAPS.dong101, ['parkseung'], null).some((m) => m.kind === 'statue')).toBe(
      false,
    );
  });

  test('출입구(포털)는 열렸을 때만, 미니게임 입구는 늘 표시한다', () => {
    const park = MAPS.parkseung;
    const closed = minimapMarkers(park, [], null);
    expect(closed.filter((m) => m.kind === 'portal')).toEqual([]);
    expect(closed.filter((m) => m.kind === 'entrance')).toHaveLength(park.minigameEntrances.length);
    expect(closed.some((m) => m.kind === 'clone')).toBe(false);
    const gate = { x: 80, z: 33.5 };
    expect(minimapMarkers(park, [], gate)).toContainEqual({ kind: 'clone', at: gate });
    const open = minimapMarkers(park, ['xmas'], null);
    expect(open.filter((m) => m.kind === 'portal')).toEqual([
      { kind: 'portal', at: park.portals.find((p) => p.event)?.at, to: 'xmas', event: true },
    ]);
  });
});

describe('미니맵 부품', () => {
  beforeAll(() => {
    // jsdom에는 캔버스 그리기가 없다(부품은 컨텍스트가 없으면 그리지 않는다)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  beforeEach(() => useSandboxHud.setState({ minimapExpanded: false }));
  afterEach(cleanup);

  test('탭하면 커졌다 작아지고, draw는 언제 불러도 안전하다', async () => {
    const ref = createRef<MinimapHandle>();
    const user = userEvent.setup();
    render(<Minimap ref={ref} map={MAPS.parkseung} portals={[]} cloneGate={null} />);
    const button = screen.getByRole('button', { name: '미니맵 크게 보기' });
    const small = button.getBoundingClientRect();
    act(() => ref.current?.draw({ me: { x: 9, z: 21, ry: 0 }, others: [], cat: null }));
    await user.click(button);
    expect(useSandboxHud.getState().minimapExpanded).toBe(true);
    expect(screen.getByRole('button', { name: '미니맵 작게 보기' })).toBeTruthy();
    expect(small).toBeTruthy();
    const canvas = document.querySelector('canvas');
    expect(Number(canvas?.style.width.replace('px', ''))).toBeGreaterThan(200);
  });
});
