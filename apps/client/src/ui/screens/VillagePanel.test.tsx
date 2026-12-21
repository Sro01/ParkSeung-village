import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as roomStore from '@/store/room';
import { useRoomStore } from '@/store/room';
import { VillageChip } from './VillagePanel';

const leave = vi.hoisted(() => vi.fn());
vi.mock('@/store/room', async (importOriginal) => ({
  ...(await importOriginal<typeof roomStore>()),
  leaveRoom: leave,
}));

function setRoom(patch: Partial<roomStore.RoomSummary>) {
  useRoomStore.setState({
    status: 'connected',
    kind: 'friend',
    mapId: 'parkseung',
    decorationCount: 4,
    revealed: false,
    ...patch,
  });
}

describe('마을 발전도 칩과 패널', () => {
  beforeEach(() => {
    leave.mockClear();
    setRoom({});
  });
  afterEach(cleanup);

  test('친구 마을 칩: 칸 표시와 4/10', () => {
    render(<VillageChip />);
    const chip = screen.getByRole('button', { name: '우리 마을 발전도 4/10' });
    expect(chip.textContent).toBe('🏘 우리 마을 ■■■■□□□□□□ 4/10');
  });

  test('반전 뒤에는 완성만 보인다', () => {
    setRoom({ decorationCount: 10, revealed: true });
    render(<VillageChip />);
    expect(screen.getByRole('button', { name: '우리 마을 완성' }).textContent).toBe(
      '🏘 우리 마을 완성',
    );
  });

  test('누르면 패널: 생긴 장식 이름 4개, ? 6개, 안내와 "10판이 되면…?", 101은 어디에도 없다', async () => {
    const user = userEvent.setup();
    render(<VillageChip />);
    await user.click(screen.getByRole('button', { name: '우리 마을 발전도 4/10' }));
    const panel = screen.getByRole('dialog', { name: '우리 마을' });
    const items = Array.from(screen.getByRole('list', { name: '마을 장식' }).children).map(
      (li) => li.textContent,
    );
    expect(items).toEqual(['화단', '가로등 점등', '현수막', '깃발', ...Array(6).fill('?')]);
    expect(panel.textContent).toContain('미니게임 한 판마다 마을에 장식이 하나씩 생겨요');
    expect(panel.textContent).toContain('10판이 되면…?');
    expect(panel.textContent).not.toContain('101');
    expect(document.body.textContent).not.toContain('101');
  });

  test('반전 뒤 패널은 장식이 모두 보이고 다음 일을 말하지 않는다', async () => {
    setRoom({ decorationCount: 10, revealed: true });
    const user = userEvent.setup();
    render(<VillageChip />);
    await user.click(screen.getByRole('button', { name: '우리 마을 완성' }));
    const panel = screen.getByRole('dialog', { name: '우리 마을' });
    expect(panel.textContent).not.toContain('?');
    expect(panel.textContent).toContain('씅질이 동상');
    expect(panel.textContent).not.toContain('101');
  });

  test('공개 채널은 칩 대신 안내, 누르면 로비로 나간다', async () => {
    setRoom({ kind: 'public', decorationCount: 10 });
    const user = userEvent.setup();
    render(<VillageChip />);
    expect(screen.queryByText(/우리 마을/)).toBeNull();
    await user.click(
      screen.getByRole('button', { name: '친구 마을을 만들면 처음부터 직접 꾸밀 수 있어요' }),
    );
    expect(leave).toHaveBeenCalledTimes(1);
  });

  test('방에 들어가기 전에는 아무것도 그리지 않는다', () => {
    setRoom({ kind: null });
    const { container } = render(<VillageChip />);
    expect(container.textContent).toBe('');
  });
});
