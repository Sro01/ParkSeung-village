import type { ServerMessages, SnowDropRejectReason } from '@psv/shared';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { EMPTY_SNOW } from '@/render/sandbox/snow/snowPlay';
import { bindSnow, pressRollSnow, setSnow } from './snow';

const notify = vi.fn();
const send = vi.fn();
const scene = {
  throwSnow: vi.fn(),
  aimSnow: vi.fn(),
  endAim: vi.fn(),
  turnAim: vi.fn(),
  previewSnowman: vi.fn(),
};
let reject: ((m: ServerMessages['dropRejected']) => void) | null;
let unbind: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  const handle = {
    sessionId: 'me',
    send,
    on: () => () => undefined,
    onEvent: (_: string, cb: typeof reject) => {
      reject = cb;
      return () => (reject = null);
    },
  } as unknown as RoomHandle;
  unbind = bindSnow(handle, scene, notify);
});
afterEach(() => unbind());

test('굴리기 버튼은 굴리는 중이면 놓고, 아니면 굴리기 시작한다', () => {
  setSnow({ ...EMPTY_SNOW, canRoll: true });
  pressRollSnow();
  setSnow({ ...EMPTY_SNOW, canRoll: true, rolling: true });
  pressRollSnow();
  setSnow({ ...EMPTY_SNOW, rolling: true });
  pressRollSnow();
  expect(send.mock.calls).toEqual([
    ['rollSnow', {}],
    ['dropSnow', {}],
  ]);
});

test('놓지 못하면 서버가 알린 까닭을 안내하고, 방을 떠나면 듣지 않는다', () => {
  const said = (reason: SnowDropRejectReason) => {
    reject?.({ reason });
    return notify.mock.lastCall?.[0] as string;
  };
  expect(said('TOO_SMALL')).toBe('조금 더 굴려야 세울 수 있어요');
  expect(said('FULL')).toBe('눈사람이 가득 찼어요. 곁의 눈사람에 쌓아 보세요');
  expect(said('MINE_FULL')).toBe('내 눈사람은 4개까지예요. 하나를 치워 보세요');
  expect(said('NO_SPOT')).toBe('여기에는 놓을 수 없어요. 조금 옮겨 보세요');
  unbind();
  expect(reject).toBeNull();
});
