import type { MapId } from '@psv/shared';

export type MeowKind = 'welcome' | 'demand' | 'wail' | 'small';
export type AudioSettings = { muted: boolean; volume: number };
type Vec = { x: number; z: number };
export type MeowPlan = { rate: number; gain: number; delayMs: number };

const SETTINGS_KEY = 'psv.audio.v1';
const DEFAULTS: AudioSettings = { muted: false, volume: 0.7 };
const BGM_URLS = {
  village: '/audio/bgm-village.m4a',
  carol: '/audio/bgm-xmas.m4a',
};
export type BgmId = keyof typeof BGM_URLS;
/** 맵 전용 배경음악. 없는 맵과 맵 밖에서는 village */
export const MAP_BGM: Partial<Record<MapId, BgmId>> = { xmas: 'carol' };
const BGM_FADE_SEC = 1.2;
const MEOW_URL = '/audio/meow.mp3';
const FULL_GAIN_DIST = 4;
const SILENT_DIST = 30;
// 모닥불은 곁에 앉아야 들리는 작은 소리라 따로 짧게 줄인다
const FIRE_FULL_DIST = 3;
const FIRE_SILENT_DIST = 8;

/** 주소 ?mute=1, 자동화 브라우저, 빌드 변수 VITE_MUTE=1 중 하나면 소리를 아예 내지 않는다(저장된 설정과 별개). */
export function isForceMuted(
  search: string,
  webdriver: boolean,
  envFlag: string | undefined,
): boolean {
  return webdriver || envFlag === '1' || new URLSearchParams(search).get('mute') === '1';
}

function forceMuted(): boolean {
  if (typeof window === 'undefined') return false;
  return isForceMuted(
    window.location.search,
    navigator.webdriver === true,
    import.meta.env.VITE_MUTE,
  );
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** 가까우면 1, 30m에서 0으로 줄어드는 거리 감쇠. */
export function distanceGain(dist: number): number {
  if (Number.isNaN(dist)) return 0;
  if (dist <= FULL_GAIN_DIST) return 1;
  if (dist >= SILENT_DIST) return 0;
  const t = (dist - FULL_GAIN_DIST) / (SILENT_DIST - FULL_GAIN_DIST);
  return (1 - t) * (1 - t);
}

/** 모닥불 소리의 거리 감쇠: 3m까지 1, 8m부터 0, 그 사이는 부드럽게 */
export function fireGain(dist: number): number {
  const t = clamp01((FIRE_SILENT_DIST - dist) / (FIRE_SILENT_DIST - FIRE_FULL_DIST));
  return t * t * (3 - 2 * t);
}

/** 종류별 재생 계획. 속도는 항상 0.85~1.2 안이다. */
export function meowParams(kind: MeowKind, rand: () => number): MeowPlan[] {
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
  switch (kind) {
    case 'welcome':
      return [{ rate: between(0.95, 1.1), gain: 0.8, delayMs: 0 }];
    case 'demand':
      return [{ rate: between(0.85, 1.0), gain: 1, delayMs: 0 }];
    case 'small':
      return [{ rate: between(1.1, 1.2), gain: 0.35, delayMs: 0 }];
    case 'wail':
      // 웨엑(짧고 높게) - 애앵 - 애~~옹(낮고 길게)
      return [
        { rate: between(1.15, 1.2), gain: 0.9, delayMs: 0 },
        { rate: between(1.0, 1.1), gain: 1, delayMs: 520 },
        { rate: between(0.85, 0.9), gain: 1, delayMs: 1150 },
      ];
  }
}

export function getAudioSettings(): AudioSettings {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return { ...DEFAULTS };
    const r = raw as Record<string, unknown>;
    return {
      muted: typeof r.muted === 'boolean' ? r.muted : DEFAULTS.muted,
      volume:
        typeof r.volume === 'number' && Number.isFinite(r.volume)
          ? clamp01(r.volume)
          : DEFAULTS.volume,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setAudioSettings(patch: Partial<AudioSettings>): void {
  const next = getAudioSettings();
  if (patch.muted !== undefined) next.muted = patch.muted;
  if (patch.volume !== undefined && Number.isFinite(patch.volume))
    next.volume = clamp01(patch.volume);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // 저장이 막힌 환경(사생활 보호 모드)에서는 이번 접속에서만 적용한다
  }
  applyMaster();
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let meowBuffer: Promise<AudioBuffer | null> | null = null;
let noiseBuffer: AudioBuffer | null = null;
interface BgmTrack {
  el: HTMLAudioElement;
  gain: GainNode;
  /** 소리를 키워 둔 곡인지. 아직 한 번도 틀지 못했으면 null */
  on: boolean | null;
  stopTimer?: ReturnType<typeof setTimeout>;
}
const bgmTracks = new Map<BgmId, BgmTrack>();
let bgmWanted: BgmId | null = null;
let bgmLoad: AbortController | null = null;
/** 맵 전용 곡을 받지 못했다. 다시 고를 때까지 다시 받지 않는다 */
let bgmFailed = false;
let unlocked = false;
let listener: Vec = { x: 0, z: 0 };

function applyMaster(): void {
  if (!master) return;
  const s = getAudioSettings();
  master.gain.value = s.muted ? 0 : s.volume;
}

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === 'undefined' || forceMuted()) return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    master = ctx.createGain();
    master.connect(ctx.destination);
    applyMaster();
    return ctx;
  } catch {
    return null;
  }
}

/** 효과음을 낼 수 있는 상태일 때만 컨텍스트를 돌려준다(첫 입력 전에는 소리 내지 않음). */
function readyCtx(): AudioContext | null {
  if (!unlocked) return null;
  const c = getCtx();
  if (c && c.state !== 'running') void c.resume().catch(() => undefined);
  return c;
}

function loadMeow(c: AudioContext): Promise<AudioBuffer | null> {
  meowBuffer ??= fetch(MEOW_URL)
    .then((r) => r.arrayBuffer())
    .then((data) => c.decodeAudioData(data))
    .catch(() => null);
  return meowBuffer;
}

function addBgmTrack(c: AudioContext, out: GainNode, id: BgmId, src: string): void {
  const el = new Audio(src);
  el.loop = true;
  el.preload = 'auto';
  // iOS는 요소 음량을 무시하므로 게인으로 키우고 줄인다
  const gain = c.createGain();
  gain.gain.value = 0;
  c.createMediaElementSource(el).connect(gain).connect(out);
  if (id !== 'village') el.onerror = () => failBgm(id);
  bgmTracks.set(id, { el, gain, on: null });
}

/** village가 아닌 곡은 떠나면 통째로 버려 메모리를 돌려준다 */
function dropBgmTrack(id: BgmId): void {
  const track = bgmTracks.get(id);
  if (!track) return;
  bgmTracks.delete(id);
  clearTimeout(track.stopTimer);
  track.el.onerror = null;
  track.el.pause();
  track.gain.disconnect();
  URL.revokeObjectURL(track.el.src);
  track.el.removeAttribute('src');
  track.el.load();
}

function failBgm(id: BgmId): void {
  dropBgmTrack(id);
  if (bgmWanted !== id) return;
  bgmFailed = true;
  syncBgm();
}

/** 다 받은 뒤에 틀어야 느린 연결에서도 앞 곡이 끊기지 않으므로 스트리밍하지 않고 통째로 받는다 */
function loadBgm(c: AudioContext, out: GainNode, id: BgmId): void {
  if (bgmLoad) return;
  const load = new AbortController();
  bgmLoad = load;
  fetch(BGM_URLS[id], { signal: load.signal })
    .then((r) => {
      if (!r.ok) throw new Error(`배경음악 응답 ${r.status}`);
      return r.blob();
    })
    .then((blob) => {
      if (load.signal.aborted) return;
      bgmLoad = null;
      addBgmTrack(c, out, id, URL.createObjectURL(blob));
      syncBgm();
    })
    .catch(() => {
      if (load.signal.aborted) return;
      bgmLoad = null;
      failBgm(id);
    });
}

function rampBgm(c: AudioContext, track: BgmTrack, to: number): void {
  const level = track.gain.gain;
  const from = level.value;
  level.cancelScheduledValues(c.currentTime);
  level.setValueAtTime(from, c.currentTime);
  level.linearRampToValueAtTime(to, c.currentTime + BGM_FADE_SEC);
}

/** 곡 하나만 남기고 나머지는 줄인 뒤 멈춘다 */
function crossfadeTo(c: AudioContext, id: BgmId | null): void {
  for (const [trackId, track] of bgmTracks) {
    const on = trackId === id;
    if (track.on === on) continue;
    track.on = on;
    rampBgm(c, track, on ? 1 : 0);
    clearTimeout(track.stopTimer);
    if (on) continue;
    track.stopTimer = setTimeout(() => {
      if (trackId === 'village') track.el.pause();
      else dropBgmTrack(trackId);
    }, BGM_FADE_SEC * 1000);
  }
}

/** 지금 나와야 할 곡. 맵 전용 곡을 받는 중이거나 받지 못했으면 village로 버틴다 */
const bgmTarget = (): BgmId | null =>
  bgmWanted && !bgmTracks.has(bgmWanted) ? 'village' : bgmWanted;

/** 지금 나와야 할 곡을 튼다. 앞 곡은 새 곡이 실제로 나오기 시작해야 줄인다(iOS가 첫 재생을 막으면 다음 터치에 다시 온다) */
function syncBgm(): void {
  if (!bgmWanted || !unlocked || document.hidden) return;
  const c = getCtx();
  if (!c || !master) return;
  if (c.state !== 'running') void c.resume().catch(() => undefined);
  if (bgmWanted !== 'village' && !bgmTracks.has(bgmWanted) && !bgmFailed)
    loadBgm(c, master, bgmWanted);
  const id = bgmTarget();
  if (!id) return;
  if (!bgmTracks.has(id)) addBgmTrack(c, master, id, BGM_URLS[id]);
  const track = bgmTracks.get(id);
  if (!track) return;
  if (track.on && !track.el.paused) {
    crossfadeTo(c, id);
    return;
  }
  // 줄어들던 곡으로 돌아왔으면 play()의 답을 기다리는 사이에 멈추거나 버려지지 않게 한다
  clearTimeout(track.stopTimer);
  track.on = null;
  track.el.play().then(
    () => {
      if (bgmTarget() === id) crossfadeTo(c, id);
      // 답을 기다리는 사이 목표가 바뀌었어도 새 곡이 아직 못 나왔으면(iOS 재생 막힘) 이 곡으로 버틴다
      else if (track.on === null && ![...bgmTracks.values()].some((t) => t.on)) {
        track.on = true;
        rampBgm(c, track, 1);
      }
    },
    () => undefined,
  );
}

function onUserInput(): void {
  unlocked = true;
  const c = getCtx();
  if (c && c.state !== 'running') void c.resume().catch(() => undefined);
  syncBgm();
}

function onVisibility(): void {
  if (document.hidden) for (const { el } of bgmTracks.values()) el.pause();
  else syncBgm();
}

if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'touchend', 'keydown'] as const) {
    window.addEventListener(type, onUserInput, { passive: true });
  }
  document.addEventListener('visibilitychange', onVisibility);
}

export function playBgm(id: BgmId = 'village'): void {
  if (bgmWanted !== id) {
    bgmLoad?.abort();
    bgmLoad = null;
    bgmFailed = false;
  }
  bgmWanted = id;
  syncBgm();
}

export function stopBgm(): void {
  bgmLoad?.abort();
  bgmLoad = null;
  bgmFailed = false;
  bgmWanted = null;
  if (ctx) crossfadeTo(ctx, null);
}

export function setListener(pos: Vec): void {
  listener = pos;
}

const distanceTo = (at: Vec): number => Math.hypot(at.x - listener.x, at.z - listener.z);

function spatialGain(at?: Vec): number {
  return at ? distanceGain(distanceTo(at)) : 1;
}

export function meow(kind: MeowKind, at?: Vec): void {
  const c = readyCtx();
  if (!c || !master) return;
  const spatial = spatialGain(at);
  if (spatial <= 0) return;
  const out = master;
  const plans = meowParams(kind, Math.random);
  void loadMeow(c).then((buf) => {
    if (!buf) return;
    for (const p of plans) {
      const src = c.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = p.rate;
      const g = c.createGain();
      g.gain.value = p.gain * spatial;
      src.connect(g).connect(out);
      src.start(c.currentTime + p.delayMs / 1000);
    }
  });
}

/** 골골송: 낮은 소리를 약 25Hz로 떨어 울리게 한다. */
export function purr(durationMs = 2000): void {
  const c = readyCtx();
  if (!c || !master) return;
  const t0 = c.currentTime;
  const dur = durationMs / 1000;
  const osc = c.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 55;
  const lowpass = c.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 260;
  const am = c.createGain();
  am.gain.value = 0.5;
  const lfo = c.createOscillator();
  lfo.frequency.value = 25;
  const lfoDepth = c.createGain();
  lfoDepth.gain.value = 0.5;
  lfo.connect(lfoDepth).connect(am.gain);
  const env = c.createGain();
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(0.5, t0 + Math.min(0.3, dur / 2));
  env.gain.setValueAtTime(0.5, Math.max(t0, t0 + dur - 0.4));
  env.gain.linearRampToValueAtTime(0, t0 + dur);
  osc.connect(lowpass).connect(am).connect(env).connect(master);
  osc.start(t0);
  lfo.start(t0);
  osc.stop(t0 + dur);
  lfo.stop(t0 + dur);
}

/** 짤랑: 씅코인을 받을 때 높은 두 음을 살짝 어긋나게 울린다. */
export function coinChime(): void {
  const c = readyCtx();
  if (!c || !master) return;
  for (const [hz, delay] of [
    [1319, 0],
    [1760, 0.08],
  ] as const) {
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    const env = c.createGain();
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(0.3, t0 + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
    osc.connect(env).connect(master);
    osc.start(t0);
    osc.stop(t0 + 0.4);
  }
}

function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    noiseBuffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

/** 걸러 낸 잡음 한 번: 필터 주파수를 from에서 to로 옮기며 짧게 사그라든다 */
function noiseBurst(
  type: BiquadFilterType,
  from: number,
  to: number,
  gain: number,
  sec: number,
  at?: Vec,
): void {
  const c = readyCtx();
  const spatial = spatialGain(at);
  if (!c || !master || spatial <= 0) return;
  const t0 = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const filter = c.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(from, t0);
  filter.frequency.exponentialRampToValueAtTime(to, t0 + sec);
  const env = c.createGain();
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(gain * spatial, t0 + 0.012);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + sec);
  src.connect(filter).connect(env).connect(master);
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + sec);
}

/** 눈덩이 던지기: 휙 하고 올라가는 바람 소리 */
export const snowThrow = (at?: Vec): void => noiseBurst('bandpass', 700, 2200, 0.35, 0.18, at);

/** 눈덩이 터짐: 퍽 하고 가라앉는 낮은 소리 */
export const snowSplat = (at?: Vec): void => noiseBurst('lowpass', 2600, 260, 0.8, 0.22, at);

/** 뛰었다 닿는 소리: 톡 하고 가라앉는 발소리 */
export const landThud = (at?: Vec): void => noiseBurst('lowpass', 900, 150, 0.35, 0.13, at);

/** 하악질: 높은 대역만 거른 잡음을 짧게 터뜨린다. */
export function hiss(): void {
  const c = readyCtx();
  if (!c || !master) return;
  const t0 = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 5500;
  band.Q.value = 0.8;
  const env = c.createGain();
  env.gain.setValueAtTime(0, t0);
  env.gain.linearRampToValueAtTime(0.7, t0 + 0.05);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.7);
  src.connect(band).connect(env).connect(master);
  src.start(t0);
  src.stop(t0 + 0.75);
}

// ---- 모닥불과 간식 ----

/** 짧게 끊어지는 잡음 한 톨. 마시멜로 껍질과 장작 소리가 함께 쓴다. gain은 거리 감쇠까지 곱한 크기 */
function snap(hz: number, gain: number, sec: number, delaySec: number): void {
  if (gain <= 0) return;
  const c = readyCtx();
  if (!c || !master) return;
  const t0 = c.currentTime + delaySec;
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = hz;
  band.Q.value = 1.4;
  const env = c.createGain();
  env.gain.setValueAtTime(gain, t0);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + sec);
  src.connect(band).connect(env).connect(master);
  src.start(t0, Math.random() * 0.9);
  src.stop(t0 + sec);
}

/** 모닥불의 타닥 한 번. 부르는 쪽이 사이를 띄워 되풀이한다 */
export function fireCrackle(at: Vec): void {
  const near = fireGain(distanceTo(at));
  const loud = Math.random();
  snap(900 + Math.random() * 2600, near * (0.12 + 0.3 * loud * loud), 0.02 + 0.05 * loud, 0);
}

/** 마시멜로 한 입: 구워질수록 껍질이 바삭하다(level 0~100) */
export function crunch(level: number, at: Vec): void {
  const crisp = Math.min(1, level / 60);
  const spatial = spatialGain(at);
  snap(420, 0.5 * spatial, 0.12, 0);
  for (const delay of [0.02, 0.07, 0.13])
    snap(1800 + 1400 * crisp, 0.6 * crisp * spatial, 0.045, delay);
}

/** 핫초코 한 모금: 호로록 올라가다가 꿀꺽 */
export function sip(at: Vec): void {
  const spatial = spatialGain(at);
  for (let i = 0; i < 6; i++) snap(700 + i * 170, 0.22 * spatial, 0.07, 0.12 + i * 0.045);
  const c = readyCtx();
  if (!c || !master || spatial <= 0) return;
  const t0 = c.currentTime + 0.55;
  const osc = c.createOscillator();
  osc.frequency.setValueAtTime(260, t0);
  osc.frequency.exponentialRampToValueAtTime(110, t0 + 0.11);
  const env = c.createGain();
  env.gain.setValueAtTime(0.001, t0);
  env.gain.linearRampToValueAtTime(0.35 * spatial, t0 + 0.02);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.13);
  osc.connect(env).connect(master);
  osc.start(t0);
  osc.stop(t0 + 0.14);
}
