import { createProgress } from '@psv/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { useSandboxHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import type * as roomStore from '@/store/room';
import { useRoomStore } from '@/store/room';
import { SandboxHud } from './SandboxHud';

const press = vi.hoisted(() => vi.fn());
vi.mock('@/store/room', async (importOriginal) => ({
  ...(await importOriginal<typeof roomStore>()),
  pressSandboxAction: press,
}));

describe('SandboxHud', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  beforeEach(() => {
    press.mockClear();
    useProgressStore.setState({
      progress: { ...createProgress('p1', '고양이집사', 'female', 1), bugeo: 7, affinityPoints: 130 },
    });
    useRoomStore.setState({
      status: 'connected',
      kind: 'public',
      mapId: 'parkseung',
      channelLabel: '박승마을 1채널',
      playerCount: 3,
      selfId: 'me',
      residents: { me: '고양이집사' },
    });
    useSandboxHud.setState({ scene: 'ready', action: null, playerMenu: null, chatOpen: false });
  });
  afterEach(cleanup);

  test('채널 이름·인원·북어·친밀도 단계를 보인다', () => {
    render(<SandboxHud />);
    expect(screen.getByTestId('channel-label').textContent).toBe('박승마을 1채널');
    expect(screen.getByTestId('player-count').textContent).toBe('3명');
    expect(screen.getByLabelText('북어 7개')).toBeTruthy();
    expect(screen.getByText('북어 셔틀')).toBeTruthy();
    expect(document.querySelector('[data-session-id="me"]')).toBeTruthy();
  });

  test('행동 버튼: 없으면 숨기고, 입구 근처면 게임 이름으로, 누르면 행동을 낸다', async () => {
    const user = userEvent.setup();
    render(<SandboxHud />);
    expect(screen.queryByRole('button', { name: /시작$/ })).toBeNull();
    act(() =>
      useSandboxHud.setState({
        action: { kind: 'minigame', minigame: 'patChallenge', label: '궁디팡팡 챌린지 시작', disabled: false, hint: null },
      }),
    );
    await user.click(screen.getByRole('button', { name: '궁디팡팡 챌린지 시작' }));
    expect(press).toHaveBeenCalledTimes(1);
  });

  test('쫓기는 중이면 버튼을 막고 이유를 보인다', () => {
    useSandboxHud.setState({
      action: {
        kind: 'minigame',
        minigame: 'flee366',
        label: '366일 도망 시작',
        disabled: true,
        hint: '이장님이 따라와서 못 들어가요',
      },
    });
    render(<SandboxHud />);
    expect((screen.getByRole('button', { name: '366일 도망 시작' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('이장님이 따라와서 못 들어가요')).toBeTruthy();
  });

  test('불러오는 중·다시 연결 중을 알린다', () => {
    useSandboxHud.setState({ scene: 'loading' });
    useRoomStore.setState({ status: 'reconnecting' });
    render(<SandboxHud />);
    expect(screen.getByText('마을을 불러오는 중…')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('다시 연결하는 중');
  });

  test('이름표를 탭한 주민 메뉴를 띄운다', () => {
    useSandboxHud.setState({ playerMenu: { id: 'b', nickname: '츄르셔틀' } });
    render(<SandboxHud />);
    expect(screen.getByRole('group', { name: '츄르셔틀 메뉴' })).toBeTruthy();
  });
});
