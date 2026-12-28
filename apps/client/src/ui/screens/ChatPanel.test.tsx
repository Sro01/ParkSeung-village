import { CHAT_MAX_LENGTH, EMOTES, PRESET_PHRASES } from '@psv/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EMPTY_STATUS } from '@/render/sandbox/sandboxRules';
import type * as CatStore from '@/store/cat';
import { useCatStore } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import type * as RoomStore from '@/store/room';
import { useRoomStore, type ChatEntry } from '@/store/room';
import { ChatPanel } from './ChatPanel';

const sends = vi.hoisted(() => ({
  sendPhrase: vi.fn(),
  sendEmote: vi.fn(),
  sendChat: vi.fn(() => true),
}));

const sitOnGround = vi.hoisted(() => vi.fn());
vi.mock('@/store/cat', async (importOriginal) => ({
  ...(await importOriginal<typeof CatStore>()),
  sitOnGround,
}));

vi.mock('@/store/room', async (importOriginal) => ({
  ...(await importOriginal<typeof RoomStore>()),
  ...sends,
}));

const log: ChatEntry[] = [
  { key: 1, from: 's-a', name: '츄르셔틀', text: '안녕!', kind: 'phrase' },
  { key: 2, from: 's-b', name: '나쁜주민', text: '도배도배', kind: 'chat' },
  { key: 3, from: 's-a', name: '츄르셔틀', text: '고마워', kind: 'phrase' },
];

function room(kind: 'public' | 'friend') {
  useRoomStore.setState({
    status: 'connected',
    kind,
    selfId: 's-me',
    residents: { 's-me': '나', 's-a': '츄르셔틀', 's-b': '나쁜주민' },
    chatLog: log,
  });
}

describe('채팅 패널', () => {
  beforeEach(() => {
    useSandboxHud.setState({ chatOpen: true });
    for (const fn of Object.values(sends)) fn.mockClear();
  });
  afterEach(cleanup);

  test('공개 채널: 정해진 문구·이모티콘 버튼만 있고 입력창이 없다', async () => {
    room('public');
    const user = userEvent.setup();
    render(<ChatPanel />);
    expect(screen.queryByRole('textbox')).toBe(null);
    const first = PRESET_PHRASES[0];
    if (!first) throw new Error('문구 없음');
    await user.click(screen.getByRole('button', { name: first.text }));
    expect(sends.sendPhrase).toHaveBeenCalledWith(first.id);

    await user.click(screen.getByRole('button', { name: '이모티콘' }));
    const heart = EMOTES.find((e) => e.id === 'heart');
    if (!heart) throw new Error('이모티콘 없음');
    await user.click(screen.getByRole('button', { name: `이모티콘 ${heart.glyph}` }));
    expect(sends.sendEmote).toHaveBeenCalledWith('heart');
  });

  test('이모티콘 줄의 🪑는 이모티콘이 아니라 앉기다. 못 앉는 때는 흐리다', async () => {
    room('public');
    useCatStore.setState({ status: { ...EMPTY_STATUS } });
    const user = userEvent.setup();
    render(<ChatPanel />);
    await user.click(screen.getByRole('button', { name: '이모티콘' }));
    const chair = screen.getByRole<HTMLButtonElement>('button', { name: '바닥에 앉기' });
    expect(chair.disabled).toBe(true);
    act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, canSit: true } }));
    await user.click(chair);
    expect(sitOnGround).toHaveBeenCalledTimes(1);
    expect(sends.sendEmote).not.toHaveBeenCalled();
  });

  test('친구 마을: 입력창이 있고 보내면 잠깐 막힌다', async () => {
    room('friend');
    const user = userEvent.setup();
    render(<ChatPanel />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '채팅 입력' });
    const send = screen.getByRole<HTMLButtonElement>('button', { name: '보내기' });
    expect(send.disabled).toBe(true);
    await user.type(input, '같이 놀자');
    await user.click(send);
    expect(sends.sendChat).toHaveBeenCalledWith('같이 놀자');
    expect(input.value).toBe('');
    expect(send.disabled).toBe(true);
  });

  test('입력창은 서버와 같은 기준(글자 묶음)으로 60자에서 자르고 이모지를 반쪽으로 남기지 않는다', async () => {
    room('friend');
    render(<ChatPanel />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '채팅 입력' });
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    const typed = `${'가'.repeat(CHAT_MAX_LENGTH - 1)}${family}${family}`;
    // 붙여넣기처럼 한 번에 들어온 값(UTF-16 maxLength였다면 가족 이모지 중간에서 잘렸다)
    fireEvent.change(input, { target: { value: typed } });
    expect(input.value).toBe(`${'가'.repeat(CHAT_MAX_LENGTH - 1)}${family}`);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(sends.sendChat).toHaveBeenCalledWith(`${'가'.repeat(CHAT_MAX_LENGTH - 1)}${family}`);
  });

  test('밖을 누르면 입력창에서 포커스가 빠지고, 누른 문구 버튼에도 포커스가 남지 않는다', async () => {
    room('friend');
    const user = userEvent.setup();
    render(<ChatPanel />);
    const input = screen.getByRole('textbox', { name: '채팅 입력' });
    await user.click(input);
    expect(document.activeElement).toBe(input);
    fireEvent.pointerDown(document.body);
    expect(document.activeElement).toBe(document.body);
    await user.click(screen.getByRole('button', { name: PRESET_PHRASES[0]?.text }));
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByRole('log')).toBeTruthy();
  });

  test('접으면 여는 버튼만 남는다', async () => {
    room('friend');
    const user = userEvent.setup();
    render(<ChatPanel />);
    await user.click(screen.getByRole('button', { name: '채팅 접기' }));
    expect(screen.queryByRole('log')).toBe(null);
    expect(screen.queryByRole('textbox')).toBe(null);
    expect(screen.getByRole('button', { name: '이모티콘·채팅' })).toBeTruthy();
    expect(useSandboxHud.getState().chatOpen).toBe(false);
  });
});
