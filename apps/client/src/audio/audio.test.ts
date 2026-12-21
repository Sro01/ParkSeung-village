import { beforeEach, describe, expect, it } from 'vitest';
import {
  distanceGain,
  getAudioSettings,
  meow,
  meowParams,
  playBgm,
  purr,
  hiss,
  isForceMuted,
  setAudioSettings,
  setListener,
  stopBgm,
  type MeowKind,
} from './audio';

const KINDS: MeowKind[] = ['welcome', 'demand', 'wail', 'small'];

describe('meowParams', () => {
  it.each(KINDS)('%s: 재생 속도가 0.85~1.2 안이다 (난수 양끝 포함)', (kind) => {
    for (const r of [0, 0.5, 0.999999]) {
      for (const plan of meowParams(kind, () => r)) {
        expect(plan.rate).toBeGreaterThanOrEqual(0.85);
        expect(plan.rate).toBeLessThanOrEqual(1.2);
        expect(plan.gain).toBeGreaterThan(0);
        expect(plan.gain).toBeLessThanOrEqual(1);
        expect(plan.delayMs).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('wail은 시작 지연이 늘어나는 3연속이다', () => {
    const plans = meowParams('wail', Math.random);
    expect(plans).toHaveLength(3);
    expect(plans[0]?.delayMs).toBe(0);
    expect(plans[1]?.delayMs).toBeGreaterThan(plans[0]?.delayMs ?? 0);
    expect(plans[2]?.delayMs).toBeGreaterThan(plans[1]?.delayMs ?? 0);
  });

  it('나머지는 1개이고, small이 가장 작고 높다', () => {
    const [w, d, s] = (['welcome', 'demand', 'small'] as const).map((k) =>
      meowParams(k, () => 0.5),
    );
    expect(w).toHaveLength(1);
    expect(d).toHaveLength(1);
    expect(s?.[0]?.gain).toBeLessThan(w?.[0]?.gain ?? 0);
    expect(s?.[0]?.rate).toBeGreaterThan(w?.[0]?.rate ?? 0);
  });
});

describe('distanceGain', () => {
  it('가까우면 1, 약 30m에서 0, 그 너머도 0', () => {
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(30)).toBe(0);
    expect(distanceGain(100)).toBe(0);
  });
  it('단조 감소한다', () => {
    let prev = distanceGain(0);
    for (let d = 1; d <= 35; d++) {
      const g = distanceGain(d);
      expect(g).toBeLessThanOrEqual(prev);
      prev = g;
    }
    expect(distanceGain(15)).toBeGreaterThan(0);
    expect(distanceGain(15)).toBeLessThan(1);
  });
  it('이상한 값은 0 이하로 떨어지지 않는다', () => {
    expect(distanceGain(-5)).toBe(1);
    expect(distanceGain(Number.NaN)).toBe(0);
  });
});

describe('오디오 설정', () => {
  beforeEach(() => localStorage.clear());

  it('기본값', () => {
    expect(getAudioSettings()).toEqual({ muted: false, volume: 0.7 });
  });
  it('저장하고 다시 불러온다', () => {
    setAudioSettings({ muted: true });
    setAudioSettings({ volume: 0.3 });
    expect(getAudioSettings()).toEqual({ muted: true, volume: 0.3 });
    expect(JSON.parse(localStorage.getItem('psv.audio.v1') ?? '{}')).toEqual({
      muted: true,
      volume: 0.3,
    });
  });
  it.each(['not json', '[]', '{"muted":"yes","volume":"loud"}', 'null'])(
    '손상값 %s는 기본값',
    (raw) => {
      localStorage.setItem('psv.audio.v1', raw);
      expect(getAudioSettings()).toEqual({ muted: false, volume: 0.7 });
    },
  );
  it('범위 밖 음량은 0..1로 자른다', () => {
    setAudioSettings({ volume: 5 });
    expect(getAudioSettings().volume).toBe(1);
    setAudioSettings({ volume: -2 });
    expect(getAudioSettings().volume).toBe(0);
    localStorage.setItem('psv.audio.v1', '{"muted":false,"volume":9}');
    expect(getAudioSettings().volume).toBe(1);
  });
});

describe('AudioContext가 없는 환경', () => {
  it('어떤 호출도 예외를 던지지 않는다', () => {
    expect(() => {
      playBgm();
      setListener({ x: 1, z: 2 });
      for (const k of KINDS) meow(k, { x: 3, z: 4 });
      purr(500);
      hiss();
      stopBgm();
    }).not.toThrow();
  });
});

describe('isForceMuted', () => {
  it('?mute=1 이면 true', () => {
    expect(isForceMuted('?mute=1', false, undefined)).toBe(true);
    expect(isForceMuted('?debug&mute=1', false, undefined)).toBe(true);
  });
  it('webdriver 이면 true', () => {
    expect(isForceMuted('', true, undefined)).toBe(true);
  });
  it('VITE_MUTE=1 이면 true', () => {
    expect(isForceMuted('', false, '1')).toBe(true);
  });
  it('아무것도 없거나 mute=0 이면 false', () => {
    expect(isForceMuted('', false, undefined)).toBe(false);
    expect(isForceMuted('?mute=0', false, '0')).toBe(false);
  });
});
