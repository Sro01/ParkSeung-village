import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AudioModule from './audio';

const VILLAGE = '/audio/bgm-village.m4a';
const CAROL = 'blob:carol';

class FakeAudio {
  static all: FakeAudio[] = [];
  static blocked = false;
  /** play()의 답이 오기까지 걸리는 시간 */
  static delayMs = 0;
  level: { value: number } | null = null;
  paused = true;
  loop = false;
  preload = '';
  onerror: (() => void) | null = null;
  constructor(public src: string) {
    FakeAudio.all.push(this);
  }
  play() {
    if (FakeAudio.blocked && this.src !== VILLAGE)
      return Promise.reject(new DOMException('막힘', 'NotAllowedError'));
    this.paused = false;
    const { delayMs } = FakeAudio;
    return delayMs ? new Promise<void>((done) => setTimeout(done, delayMs)) : Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute() {
    this.src = '';
  }
  load() {}
}

class FakeContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  createGain() {
    const gain = {
      value: 1,
      cancelScheduledValues: () => undefined,
      setValueAtTime: () => undefined,
      linearRampToValueAtTime: (v: number) => (gain.value = v),
    };
    return { gain, connect: (to: unknown) => to, disconnect: () => undefined };
  }
  createMediaElementSource(el: FakeAudio) {
    return {
      connect: (to: { gain: { value: number } }) => {
        el.level = to.gain;
        return to;
      },
    };
  }
}

const fetchMock = vi.fn<(url: string, init: { signal: AbortSignal }) => Promise<Response>>();
let hidden = false;
let audio: typeof AudioModule;

const settle = () => vi.advanceTimersByTimeAsync(0);
const fadeOut = () => vi.advanceTimersByTimeAsync(1300);
const tap = () => window.dispatchEvent(new Event('pointerdown'));
const playing = () => FakeAudio.all.filter((a) => !a.paused).map((a) => a.src);
const audible = () => FakeAudio.all.filter((a) => !a.paused && a.level?.value).map((a) => a.src);
/** 새로고침 자동 복귀: 첫 터치 전에 이미 크리스마스 맵이다 */
const reloadInXmas = async () => {
  audio.stopBgm();
  await fadeOut();
  vi.resetModules();
  FakeAudio.all = [];
  audio = await import('./audio');
  audio.playBgm('carol');
};
const setHidden = (value: boolean) => {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeAudio.all = [];
  FakeAudio.blocked = false;
  FakeAudio.delayMs = 0;
  hidden = false;
  fetchMock.mockReset().mockImplementation(() => Promise.resolve(new Response('carol')));
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  URL.createObjectURL = vi.fn(() => CAROL);
  URL.revokeObjectURL = vi.fn();
  audio = await import('./audio');
  audio.playBgm();
  tap();
  await settle();
});

afterEach(() => {
  // 앞 시험의 모듈이 달아 둔 입력 리스너가 다음 시험에서 곡을 틀지 않게 한다
  audio.stopBgm();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('맵 전용 배경음악', () => {
  it('크리스마스 맵만 캐럴이고, 가기 전에는 받지 않는다', () => {
    expect(audio.MAP_BGM).toEqual({ xmas: 'carol' });
    expect(playing()).toEqual([VILLAGE]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('들어가면 겹쳐 넘어간 뒤 캐럴만, 나오면 원래 곡만 남고 캐럴은 버린다', async () => {
    audio.playBgm('carol');
    expect(playing()).toEqual([VILLAGE]);
    await settle();
    expect(playing()).toEqual([VILLAGE, CAROL]);
    await fadeOut();
    expect(playing()).toEqual([CAROL]);

    audio.playBgm('village');
    await fadeOut();
    expect(playing()).toEqual([VILLAGE]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(CAROL);
    expect(FakeAudio.all[1]?.src).toBe('');
  });

  it('빠르게 오가도 마지막에 고른 곡 하나만 나온다', async () => {
    for (const id of ['carol', 'village', 'carol', 'village', 'carol'] as const) {
      audio.playBgm(id);
      await vi.advanceTimersByTimeAsync(200);
    }
    await fadeOut();
    expect(playing()).toEqual([CAROL]);
    expect(FakeAudio.all).toHaveLength(2);
  });

  it('받는 도중 떠나면 받기를 멈추고 원래 곡이 이어진다', async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    audio.playBgm('carol');
    audio.playBgm('village');
    await fadeOut();
    expect(fetchMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(playing()).toEqual([VILLAGE]);
  });

  it('받지 못하면 원래 곡이 이어지고, 터치마다 다시 받지 않고, 다음에 들어갈 때 다시 받는다', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    audio.playBgm('carol');
    await settle();
    tap();
    await fadeOut();
    expect(playing()).toEqual([VILLAGE]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    audio.playBgm('village');
    audio.playBgm('carol');
    await fadeOut();
    expect(playing()).toEqual([CAROL]);
  });

  it('재생할 수 없는 파일이면 원래 곡으로 돌아온다', async () => {
    audio.playBgm('carol');
    await fadeOut();
    FakeAudio.all[1]?.onerror?.();
    await settle();
    expect(playing()).toEqual([VILLAGE]);
  });

  it('첫 재생이 막히면 원래 곡이 이어지다가 다음 터치에 넘어간다', async () => {
    FakeAudio.blocked = true;
    audio.playBgm('carol');
    await fadeOut();
    expect(playing()).toEqual([VILLAGE]);
    FakeAudio.blocked = false;
    tap();
    await fadeOut();
    expect(playing()).toEqual([CAROL]);
  });

  it('막힌 채로 떠나도 받아 둔 캐럴을 버린다', async () => {
    FakeAudio.blocked = true;
    audio.playBgm('carol');
    await settle();
    audio.playBgm('village');
    await fadeOut();
    expect(playing()).toEqual([VILLAGE]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(CAROL);
  });

  it('탭을 숨기면 멈추고, 돌아오면 지금 맵의 곡만 나온다', async () => {
    audio.playBgm('carol');
    await settle();
    setHidden(true);
    expect(playing()).toEqual([]);
    await fadeOut();
    setHidden(false);
    await settle();
    expect(playing()).toEqual([CAROL]);
  });

  it.each([
    ['carol', 'village', CAROL],
    ['village', 'carol', VILLAGE],
  ] as const)('%s이 멈추기 직전에 돌아와도 그 곡만 이어진다', async (back, away, src) => {
    audio.playBgm(back);
    await fadeOut();
    audio.playBgm(away);
    await vi.advanceTimersByTimeAsync(1195);
    FakeAudio.delayMs = 20;
    audio.playBgm(back);
    await fadeOut();
    expect(audible()).toEqual([src]);
    expect(playing()).toEqual([src]);
  });

  it('크리스마스 맵에서 첫 터치를 하면 받는 동안 원래 곡이 나오다가 캐럴로 넘어간다', async () => {
    let arrive = (_: Response) => {};
    fetchMock.mockImplementation(() => new Promise((done) => (arrive = done)));
    await reloadInXmas();
    tap();
    await settle();
    expect(audible()).toEqual([VILLAGE]);
    arrive(new Response('carol'));
    await fadeOut();
    expect(playing()).toEqual([CAROL]);
    expect(audible()).toEqual([CAROL]);
  });

  it('첫 터치 뒤 캐럴이 먼저 도착해 막혀도 원래 곡이 나오고 다음 터치에 넘어간다', async () => {
    await reloadInXmas();
    FakeAudio.blocked = true;
    FakeAudio.delayMs = 500;
    tap();
    await fadeOut();
    expect(audible()).toEqual([VILLAGE]);
    FakeAudio.blocked = false;
    tap();
    await vi.advanceTimersByTimeAsync(2000);
    expect(playing()).toEqual([CAROL]);
    expect(audible()).toEqual([CAROL]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
