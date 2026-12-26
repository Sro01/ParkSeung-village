import { MAPS } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AudioModule from './audio';

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
});
const made = vi.fn();
class FakeContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 8;
  destination = {};
  createBuffer = () => ({ getChannelData: () => new Float32Array(8) });
  private node(kind: string) {
    const node = {
      gain: param(),
      frequency: param(),
      Q: param(),
      connect: (to: unknown) => to,
      start: vi.fn(),
      stop: vi.fn(),
    };
    made(kind, node);
    return node;
  }
  createGain = () => this.node('gain');
  createBiquadFilter = () => this.node('filter');
  createBufferSource = () => this.node('source');
}

const FIRE = { x: 100, z: 50 };
let audio: typeof AudioModule;

/** 불에서 이만큼 떨어져 들은 타닥 한 번의 크기. 노드를 만들지 않았으면 null */
const heard = (dist: number): number | null => {
  made.mockClear();
  audio.setListener({ x: FIRE.x + dist, z: FIRE.z });
  audio.fireCrackle(FIRE);
  if (made.mock.calls.length === 0) return null;
  const env = made.mock.calls.find(([kind]) => kind === 'gain')?.[1] as {
    gain: ReturnType<typeof param>;
  };
  return env.gain.setValueAtTime.mock.calls[0]?.[0] as number;
};

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('AudioContext', FakeContext);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  audio = await import('./audio');
  window.dispatchEvent(new Event('pointerdown'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('모닥불 소리', () => {
  it('3m까지 가장 크고, 멀어질수록 줄어 8m부터 0이다', () => {
    expect([0, 3].map(audio.fireGain)).toEqual([1, 1]);
    expect([8, 9, 30].map(audio.fireGain)).toEqual([0, 0, 0]);
    expect(audio.fireGain(5.5)).toBeCloseTo(0.5);
    for (let d = 3; d < 8; d += 0.25)
      expect(audio.fireGain(d + 0.25)).toBeLessThan(audio.fireGain(d));
  });

  it('들리지 않는 거리에서는 소리 노드를 만들지 않는다', () => {
    const loudest = heard(2) ?? 0;
    expect(loudest).toBeGreaterThan(0);
    expect(heard(5.5)).toBeCloseTo(loudest / 2);
    expect(heard(8)).toBeNull();
    expect(heard(15)).toBeNull();
  });

  it('크리스마스 마을의 입장 자리와 트리 둘레에서는 들리지 않는다', () => {
    const { treats, spawn, props } = MAPS.xmas;
    const tree = props.find((p) => p.kind === 'xmas_tree')?.at;
    if (!treats || !tree) throw new Error('모닥불이나 트리가 없다');
    for (const at of [spawn, tree])
      expect(audio.fireGain(Math.hypot(at.x - treats.fire.x, at.z - treats.fire.z))).toBe(0);
  });

  it('다른 소리의 거리 감쇠는 그대로다', () => {
    made.mockClear();
    audio.setListener({ x: FIRE.x + 15, z: FIRE.z });
    audio.crunch(0, FIRE);
    const env = made.mock.calls.find(([kind]) => kind === 'gain')?.[1] as {
      gain: ReturnType<typeof param>;
    };
    expect(env.gain.setValueAtTime).toHaveBeenCalledWith(0.5 * audio.distanceGain(15), 0);
  });
});
