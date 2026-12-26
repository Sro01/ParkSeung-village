import { createProgress, XMAS_ENDS_AT, type JoinOptions } from '@psv/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { useProgressStore } from '@/store/progress';
import { useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { Lobby } from './Lobby';

const net = vi.hoisted(() => ({ joinVillage: vi.fn() }));

vi.mock('@/net/room', () => ({
  joinVillage: net.joinVillage,
  joinFailureOf: (e: unknown) => (e instanceof Error ? e.message : 'NETWORK'),
}));

vi.mock('@/net/api', () => ({
  api: {
    backupProgress: vi.fn(() => Promise.resolve({ ok: true, data: { ok: true } })),
    createVillage: vi.fn(() => Promise.resolve({ ok: true, data: { code: 'NEW234' } })),
  },
}));

function fakeHandle(opts: JoinOptions): RoomHandle {
  const off = () => undefined;
  return {
    kind: opts.kind,
    map: opts.map,
    code: opts.kind === 'friend' ? (opts.code ?? '').toUpperCase().replace(/[\s-]/g, '') : null,
    home: opts.home ?? null,
    sessionId: 's-me',
    mySeat: '',
    sittingDown: false,
    state: {
      players: new Map(),
      cat: undefined,
      decorations: [],
      revealed: false,
      channelLabel: '',
    },
    status: 'connected',
    send: vi.fn(),
    onEvent: () => off,
    on: () => off,
    onStatus: () => off,
    setLocalPose: vi.fn(),
    sample: () => null,
    sampleCat: () => null,
    leave: vi.fn(() => Promise.resolve()),
  };
}

function seedProgress(patch: { villageCodes?: string[] } = {}) {
  useProgressStore.setState({
    progress: { ...createProgress('p-1', '고양이집사', 'female', 1), ...patch },
  });
}

describe('로비', () => {
  beforeEach(() => {
    localStorage.clear();
    net.joinVillage.mockReset();
    seedProgress();
    useSessionStore.setState({ screen: 'lobby', room: null });
    useRoomStore.setState({ status: 'idle', closeReason: null });
  });
  afterEach(cleanup);

  test('혼동 문자가 든 코드는 안내하고 입장 버튼을 막는다', async () => {
    const user = userEvent.setup();
    render(<Lobby />);
    await user.type(screen.getByLabelText('마을 코드'), 'abc0de');
    expect(screen.getByRole('alert').textContent).toContain('0, 1, O, I, L');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '코드로 입장' }).disabled).toBe(
      true,
    );
    expect(net.joinVillage).not.toHaveBeenCalled();
  });

  test('없는 마을 코드면 "없는 마을이에요"를 보여 주고 로비에 남는다', async () => {
    net.joinVillage.mockRejectedValueOnce(new Error('NO_VILLAGE'));
    const user = userEvent.setup();
    render(<Lobby />);
    await user.type(screen.getByLabelText('마을 코드'), 'abc-234');
    await user.click(screen.getByRole('button', { name: '코드로 입장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('없는 마을이에요');
    const sent = net.joinVillage.mock.calls[0]?.[0] as JoinOptions;
    expect(sent).toMatchObject({ kind: 'friend', map: 'parkseung', code: 'ABC234' });
    expect(useSessionStore.getState().screen).toBe('lobby');
  });

  test('친구 마을에 들어가면 그 코드를 villageCodes 맨 뒤로 옮기고 샌드박스로 간다', async () => {
    seedProgress({ villageCodes: ['ABC234', 'XYZ789'] });
    net.joinVillage.mockImplementationOnce((opts: JoinOptions) =>
      Promise.resolve(fakeHandle(opts)),
    );
    const user = userEvent.setup();
    render(<Lobby />);
    // 최근 순: 마지막에 들어간 XYZ789가 먼저
    const recent = screen.getAllByRole('button', { name: /^마을 [A-Z0-9]{6}/ });
    expect(recent.map((b) => b.getAttribute('aria-label'))).toEqual([
      '마을 XYZ789로 입장',
      '마을 ABC234로 입장',
    ]);
    await user.click(screen.getByRole('button', { name: '마을 ABC234로 입장' }));
    await vi.waitFor(() => expect(useSessionStore.getState().screen).toBe('sandbox'));
    expect(useProgressStore.getState().progress?.villageCodes).toEqual(['XYZ789', 'ABC234']);
    expect(useSessionStore.getState().room).toEqual({
      kind: 'friend',
      mapId: 'parkseung',
      villageCode: 'ABC234',
    });
  });

  test('공개 채널 입장은 친구 마을 목록을 바꾸지 않는다', async () => {
    seedProgress({ villageCodes: ['ABC234'] });
    net.joinVillage.mockImplementationOnce((opts: JoinOptions) =>
      Promise.resolve(fakeHandle(opts)),
    );
    const user = userEvent.setup();
    render(<Lobby />);
    await user.click(screen.getByRole('button', { name: '공개 채널 입장' }));
    await vi.waitFor(() => expect(useSessionStore.getState().screen).toBe('sandbox'));
    expect(net.joinVillage.mock.calls[0]?.[0]).toMatchObject({ kind: 'public', map: 'parkseung' });
    expect(useProgressStore.getState().progress?.villageCodes).toEqual(['ABC234']);
  });

  test('반전을 본 적이 없어도 "101동 앞마당"으로 들어갈 수 있다', async () => {
    net.joinVillage.mockImplementationOnce((opts: JoinOptions) =>
      Promise.resolve(fakeHandle(opts)),
    );
    const user = userEvent.setup();
    render(<Lobby />);
    await user.click(screen.getByRole('button', { name: /101동 앞마당/ }));
    await vi.waitFor(() => expect(useSessionStore.getState().screen).toBe('sandbox'));
    expect(net.joinVillage.mock.calls[0]?.[0]).toMatchObject({ kind: 'public', map: 'dong101' });
  });

  test('크리스마스 마을 버튼은 이벤트 동안에만 보이고, 켜 둔 채 끝나는 시각을 넘기면 사라진다', () => {
    vi.useFakeTimers({ now: XMAS_ENDS_AT - 90_000 });
    render(<Lobby />);
    expect(screen.getByRole('button', { name: /크리스마스 마을/ }).textContent).toContain(
      '12월 31일까지',
    );
    act(() => vi.advanceTimersByTime(90_000));
    expect(screen.queryByRole('button', { name: /크리스마스 마을/ })).toBeNull();
    vi.useRealTimers();
  });

  test('서버 버전이 다르면 새로고침 안내', async () => {
    net.joinVillage.mockRejectedValueOnce(new Error('OUTDATED'));
    const user = userEvent.setup();
    render(<Lobby />);
    await user.click(screen.getByRole('button', { name: '공개 채널 입장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('새로고침');
  });

  test('101동이 안 열렸거나 마을이 꽉 찼으면 그 이유를 알린다', async () => {
    net.joinVillage.mockRejectedValueOnce(new Error('NOT_REVEALED'));
    const user = userEvent.setup();
    render(<Lobby />);
    await user.type(screen.getByLabelText('마을 코드'), 'abc-234');
    await user.click(screen.getByRole('button', { name: '코드로 입장' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '아직 101동이 열리지 않은 마을이에요',
    );
    net.joinVillage.mockRejectedValueOnce(new Error('VILLAGE_FULL'));
    await user.clear(screen.getByLabelText('마을 코드'));
    await user.type(screen.getByLabelText('마을 코드'), 'abc-234');
    await user.click(screen.getByRole('button', { name: '코드로 입장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('마을이 꽉 찼어요');
  });

  test('다른 곳에서 접속해 밀려났으면 안내한다', () => {
    useRoomStore.setState({ closeReason: 'replaced' });
    render(<Lobby />);
    expect(screen.getByRole('status').textContent).toContain('다른 곳에서');
  });
});
