/* global console, process */
// 크리스마스 맵 배경음악 "은방울 썰매길"을 악보 데이터에서 합성한다. 이 게임을 위해 새로 쓴 곡이고
// 남의 녹음·MIDI·샘플은 쓰지 않는다. macOS의 ffmpeg(aac_at)가 필요하다.
//
//   node assets/bgm/carol.mjs          만들고 검사한다 → apps/client/public/audio/bgm-xmas.m4a
//   node assets/bgm/carol.mjs --check  지금 있는 파일만 검사한다
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../apps/client/public/audio/bgm-xmas.m4a',
);
const SR = 44100;
/** bgm-village.m4a의 통합 음량(LUFS). 맵을 오가도 크기가 튀지 않게 맞춘다 */
const TARGET_LUFS = -16.6;
const MAX_TRUE_PEAK = -1;
const MAX_BYTES = 1.2 * 1000 * 1000;
const BITRATE = '80k';
/** 되풀이 이음매가 첫 방울과 겹치지 않게 두는 앞 여백(초). 끝 마디는 첫 박만 치고 비워 이음매가 조용하다 */
const LEAD_IN = 0.16;
/** aac_at가 앞에 붙이는 표본과 한 묶음의 표본 수 */
const AAC_PRIMING = 2112;
const AAC_FRAME = 1024;

// ---- 악보: 음이름은 모두 다장조로 적고 KEY(반음)만큼 옮긴다. "음:박", 박이 없으면 1박, "-"는 쉼표 ----

const KEY = 0; // 다장조
const BEATS = 4;
const BPM = 144;
/** 한 박에서 뒤 8분음표가 오는 자리. 0.5면 곧고 0.67이면 셋잇단 셔플 */
const SWING = 0.63;

// 훅: 첫 마디(미-솔미-레-도, 7도를 훌쩍 뛴다)를 한 음 위에서 되받고, 도-미까지 뛰어오른 뒤 이차 딸림화음으로 돌아 내려온다
const HOOK = `E5 G5:.5 E5:.5 D6:1.5 C6:.5 | A5 G5:.5 E5:.5 D5:2 |
  F5 A5:.5 F5:.5 E6:1.5 D6:.5 | B5 A5:.5 F5:.5 E5:2 |
  E5:.5 G5:.5 C6 E6 D6:.5 C6:.5 | C#6:1.5 B5:.5 A5:2`;
const HOOK_CHORDS = `C6:4 | Am7:4 | Dm7:4 | G7:4 | C6:4 | A7:4`;
const OPEN = {
  melody: `${HOOK} | F5 A5 B5:.5 A5:.5 G5 | E5:2 D5:2`,
  chords: `${HOOK_CHORDS} | Dm7:2 G7:2 | C6:2 G7:2`,
};
const CLOSED = {
  melody: `${HOOK} | F5 A5 B5 D6 | C6:3 -`,
  chords: `${HOOK_CHORDS} | Dm7:2 G7:2 | C6:4`,
};
const GUIDE = `G4:4 | A4:4 | A4:4 | B4:4 | C5:4 | C#5:4 | C5:2 B4:2 | G4:4`;

/** shift = 올린 반음, drive = 0(방울만)~3(가장 신나게) */
const SECTIONS = [
  {
    name: '전주',
    drive: 0,
    melody: `-:4 | -:4 | E5 G5:.5 E5:.5 D6:1.5 C6:.5 | -:4`,
    chords: `C6:4 | C6:4 | C6:4 | G7:4`,
  },
  { name: 'A', drive: 1, ...OPEN },
  { name: "A'", drive: 2, ...CLOSED },
  {
    name: 'B',
    drive: 2,
    walking: true,
    melody: `A5:1.5 F5:.5 C6 A5 | G5:1.5 E5:.5 C5:2 | A5:1.5 C6:.5 D6 C6 | B5:2 C#6:2 |
      D6 A5:.5 D6:.5 C6 A5 | F#5 A5:.5 F#5:.5 D6:2 | B5 B5:.5 D6:.5 B5 G5 | A5 B5 D6 -`,
    chords: `F6:4 | C6:4 | Dm7:4 | Em7:2 A7:2 | Dm7:4 | D7:4 | G7:4 | G7:4`,
    strings: `C5:4 | E5:4 | F5:4 | D5:2 E5:2 | F5:4 | F#5:4 | F5:4 | D5:4`,
  },
  { name: "A'", drive: 2, strings: GUIDE, ...CLOSED },
  {
    name: '브레이크',
    drive: 0,
    claps: true,
    melody: `E5 G5:.5 E5:.5 D6:1.5 C6:.5 | -:4 | E5 A5:.5 E5:.5 B5:1.5 C#6:.5 | -:4`,
    chords: `C6:4 | C6:4 | A7:4 | A7:4`,
  },
  { name: "A''", shift: 2, drive: 3, ...OPEN },
  { name: "A''", shift: 2, drive: 3, strings: GUIDE, ...CLOSED },
  { name: "A''", shift: 2, drive: 3, melody: `F5 A5 B5 D6 | C6:3 -`, chords: `Dm7:2 G7:2 | C6:4` },
  // 온음 위 으뜸화음(라장조)에서 다장조의 ii-V로 미끄러져 처음의 조로 돌아온다
  { name: '되돌이', drive: 2, melody: `F5 A5:.5 F5:.5 E6 D6 | B5 -:3`, chords: `Dm7:4 | G7:4` },
];

const PITCH = { C: 0, 'C#': 1, D: 2, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
/** 화음 모양과, 센박에 와도 부딪히지 않는 긴장음 */
const QUALITY = {
  maj7: { shape: [0, 4, 7, 11], tension: [2, 9] },
  6: { shape: [0, 4, 7, 9], tension: [2] },
  m7: { shape: [0, 3, 7, 10], tension: [2, 5] },
  m6: { shape: [0, 3, 7, 9], tension: [2] },
  7: { shape: [0, 4, 7, 10], tension: [2, 9] },
};

const midi = (name) => PITCH[name.slice(0, -1)] + 12 * (Number(name.slice(-1)) + 1) + KEY;
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

let seed = 1225;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
/** 사람 손의 흔들림: -1~1, 가운데가 잦다 */
const wobble = () => random() + random() - 1;

/** 마디마다 박 수를 확인하며 { name, beat, len }으로 푼다 */
function parse(text, label) {
  const events = [];
  let at = 0;
  text.split('|').forEach((bar, i) => {
    const start = at;
    for (const token of bar.trim().split(/\s+/)) {
      const [name, len = '1'] = token.split(':');
      if (!name.startsWith('-')) events.push({ name, beat: at, len: Number(len) });
      at += Number(len);
    }
    if (at - start !== BEATS) throw new Error(`${label} ${i + 1}마디: ${at - start}박`);
  });
  return { events, total: at };
}

/** 앞 화음에서 가장 적게 움직이는 자리바꿈을 고른다. 멜로디(가장 낮은 음 72)보다 아래에 둔다 */
function voicings(chords) {
  const LOW = 53;
  const HIGH = 68;
  let prev = [55, 58, 62, 65];
  for (const c of chords) {
    let best = null;
    const pick = (notes, rest) => {
      if (rest.length) {
        for (let n = LOW; n <= HIGH; n++)
          if (n % 12 === rest[0] && !notes.includes(n)) pick([...notes, n], rest.slice(1));
        return;
      }
      const sorted = notes.sort((a, b) => a - b);
      const moves = sorted.map((n, i) => Math.abs(n - prev[i]));
      // 낮은 자리의 반음 겹침은 탁하게 들린다
      const muddy = sorted.filter((n, i) => i && n - sorted[i - 1] === 1).length;
      const cost = moves.reduce((s, m) => s + m * m, 0) + muddy * 20;
      if (!best || cost < best.cost) best = { cost, sorted, move: Math.max(...moves) };
    };
    pick([], c.pcs);
    c.tones = best.sorted;
    c.move = best.move;
    prev = best.sorted;
  }
}

/** 구간들을 이어 초 단위 음표로 펼친다 */
function arrange() {
  const melody = [];
  const strings = [];
  const chords = [];
  let base = 0;
  for (const section of SECTIONS) {
    const lines = ['melody', 'chords', 'strings'].map((part) =>
      section[part] ? parse(section[part], `${section.name} ${part}`) : null,
    );
    const total = lines[0].total;
    if (lines.some((l) => l && l.total !== total))
      throw new Error(`${section.name}: 성부 길이가 다르다`);
    const { shift = 0 } = section;
    const place = (e) => ({ ...e, beat: base + e.beat, section });
    for (const e of lines[0].events) melody.push({ ...place(e), note: midi(e.name) + shift });
    for (const e of lines[2]?.events ?? [])
      strings.push({ ...place(e), note: midi(e.name) + shift });
    for (const e of lines[1].events) {
      const root = e.name[0];
      const { shape, tension } = QUALITY[e.name.slice(1)];
      const pc = (s) => (PITCH[root] + KEY + shift + s) % 12;
      chords.push({ ...place(e), root: pc(0), pcs: shape.map(pc), tension: tension.map(pc) });
    }
    base += total;
  }
  voicings(chords);

  const time = (beat) => {
    const whole = Math.floor(beat);
    const part = beat - whole;
    const swung = whole + (part <= 0.5 ? part * 2 * SWING : SWING + (part - 0.5) * 2 * (1 - SWING));
    return LEAD_IN + (swung * 60) / BPM;
  };
  for (const n of [...melody, ...strings, ...chords]) {
    n.at = time(n.beat);
    n.end = time(n.beat + n.len);
  }
  // 같은 빗살을 다시 튕기면 앞 울림은 멎고, 지나간 음은 다음 음을 흐리지 않게 곧 잦아든다
  melody.forEach((n, i) => {
    const again = melody.slice(i + 1).find((m) => m.note === n.note);
    n.stop = Math.min(n.end + (n.len >= 2 ? 0.4 : 0.04), (again?.at ?? Infinity) - 0.06);
  });
  // 마지막 AAC 묶음이 꽉 차게 늘린다: 뒤에 붙는 무음이 2ms 아래로 준다
  const frames = Math.ceil(((time(base) - LEAD_IN) * SR + AAC_PRIMING) / AAC_FRAME);
  return { melody, strings, chords, time, length: (frames * AAC_FRAME - AAC_PRIMING) / SR };
}

// ---- 화성 검사 ----

/** 센박·긴 음의 비화성음, 함께 울리는 성부의 단9도, 반주의 큰 도약을 찾는다 */
function checkHarmony({ melody, strings, chords }) {
  const problems = [];
  const under = (n) => chords.filter((c) => c.beat < n.beat + n.len && c.beat + c.len > n.beat);
  for (const [part, line] of [
    ['멜로디', melody],
    ['현', strings],
  ])
    for (const n of line)
      for (const c of under(n)) {
        const where = `${part} ${n.section.name} ${n.beat + 1}박 ${n.name}/${c.name}`;
        const strong = n.beat % 2 === 0 || n.len > 1 || c.beat > n.beat;
        if (strong && ![...c.pcs, ...c.tension].includes(n.note % 12))
          problems.push(`${where}: 센박의 비화성음`);
        if (n.len >= 1 && c.tones.some((t) => t < n.note && (n.note - t) % 12 === 1))
          problems.push(`${where}: 화음과 단9도`);
      }
  for (const n of melody)
    for (const s of strings)
      if (s.beat < n.beat + n.len && s.beat + s.len > n.beat && n.len >= 1)
        if (Math.abs(n.note - s.note) % 12 === 1 || Math.abs(n.note - s.note) === 11)
          problems.push(`${n.section.name} ${n.beat + 1}박: 멜로디 ${n.name}와 현 ${s.name}`);
  const move = Math.max(...chords.map((c) => c.move));
  if (move > 5) problems.push(`반주 성부가 ${move}반음 뛴다`);
  console.log(`화성: 문제 ${problems.length}곳, 반주 성부의 가장 큰 움직임 ${move}반음`);
  return problems;
}

// ---- 악기 ----

/** 되풀이되는 버퍼: 끝을 넘긴 울림은 처음으로 이어진다. send만큼은 울림으로도 보낸다 */
class Mix {
  constructor(length) {
    this.size = Math.round(length * SR);
    this.dry = [new Float64Array(this.size), new Float64Array(this.size)];
    this.wet = [new Float64Array(this.size), new Float64Array(this.size)];
  }
  /** 한 음을 pan(-1~1) 자리에 쓴다. sample(i, t)가 표본 하나를 준다 */
  voice(at, seconds, pan, send, sample) {
    const start = Math.round(at * SR);
    const n = Math.round(seconds * SR);
    const l = Math.cos(((pan + 1) * Math.PI) / 4);
    const r = Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = 0; i < n; i++) {
      const v = sample(i, i / SR);
      const k = (start + i) % this.size;
      this.dry[0][k] += v * l;
      this.dry[1][k] += v * r;
      this.wet[0][k] += v * l * send;
      this.wet[1][k] += v * r * send;
    }
  }
}

const TAU = 2 * Math.PI;
const damp = (t, stop, tau) => (t > stop ? Math.exp((stop - t) / tau) : 1);
/** 60dB 줄어드는 데 걸리는 초를 지수로 */
const fall = (seconds) => 6.9 / seconds;

/**
 * 채로 때려 울리는 소리. partials = [배음비, 크기, 60dB 줄어드는 초]. 세게 칠수록 높은 배음이 산다.
 * 줄 두 개를 살짝 어긋나게 좌우로 벌려 두어 맥놀이가 생긴다
 */
function strike(
  mix,
  { note, at, stop = at + 9, vel, pan = 0, send, cents = 2.5, partials, tick = 0 },
) {
  const f = hz(note);
  // 두 줄의 세기를 달리해 맥놀이가 음을 지우지 않게 한다
  const ring = Math.min(partials[0][2], stop - at + 0.15);
  for (const side of [-1, 1]) {
    const detune = 2 ** ((side * cents) / 1200);
    const set = partials.map(([ratio, level, seconds]) => ({
      w: TAU * f * ratio * detune,
      level: level * vel * (ratio > 1.5 ? 0.55 + 0.6 * vel : 1) * (side < 0 ? 0.76 : 0.24),
      k: fall(seconds),
      phase: ratio === 1 ? 0 : random() * TAU,
    }));
    mix.voice(at, ring, pan + side * 0.22, send, (_, t) => {
      let v = 0;
      for (const p of set) v += p.level * Math.exp(-p.k * t) * Math.sin(p.w * t + p.phase);
      return v * Math.min(1, t / 0.002) * damp(t, stop - at, 0.02);
    });
  }
  if (tick) noise(mix, { at, seconds: 0.018, gain: tick * vel, pan, send, low: 1800, high: 5200 });
}

// 배음이 정수배에서 벗어날수록 쇳소리가 난다. 2.5~5kHz에 몰리는 배음은 작고 짧게 둬서 귀를 찌르지 않게 한다
const MUSIC_BOX = [
  [1, 1, 1.8],
  [2.003, 0.3, 1],
  [3.01, 0.14, 0.5],
  [5.4, 0.04, 0.15],
];
const GLOCKENSPIEL = [
  [1, 1, 1.6],
  [2.756, 0.13, 0.5],
  [5.404, 0.09, 0.18],
];
const HANDBELL = [
  [1, 1, 2.2],
  [2, 0.45, 1.6],
  [2.42, 0.12, 0.9],
  [3.01, 0.16, 0.8],
  [4.1, 0.06, 0.4],
];
const PIANO = [
  [1, 1, 1.6],
  [2.001, 0.6, 1.2],
  [3.004, 0.32, 0.9],
  [4.01, 0.2, 0.6],
  [5.02, 0.11, 0.4],
  [6.03, 0.07, 0.3],
  [7.05, 0.04, 0.2],
];

/** 뜯는 베이스. 폰 스피커에서는 기음이 안 들리므로 300Hz를 넘는 배음으로 흐름을 들리게 한다 */
function bass(mix, { note, at, end, vel }) {
  const w = TAU * hz(note);
  const hold = end - at;
  mix.voice(at, hold + 0.15, 0, 0.05, (_, t) => {
    const bright = 0.35 + 0.65 * Math.exp(-6 * t);
    let v = Math.sin(w * t);
    for (const [k, level] of [
      [2, 0.6],
      [3, 0.5],
      [4, 0.32],
      [5, 0.2],
      [6, 0.1],
    ])
      v += level * bright * Math.sin(k * w * t + k);
    return vel * v * Math.min(1, t / 0.006) * Math.exp(-2 * t) * damp(t, hold, 0.04);
  });
}

// 활로 켜는 소리 한 주기. 높은 배음을 톱니파보다 빨리 줄여 부드럽게 한다
const BOW = Float64Array.from({ length: 2049 }, (_, i) => {
  let v = 0;
  for (let k = 1; k <= 10; k++) v += Math.sin((TAU * k * i) / 2048 + k * k) / k ** 1.7;
  return v;
});
// 금관은 가운데 배음이 두툼하다
const BRASS = Float64Array.from({ length: 2049 }, (_, i) => {
  let v = 0;
  for (let k = 1; k <= 12; k++)
    v += (Math.sin((TAU * k * i) / 2048 + k * k) * Math.min(1, 0.5 + k / 6)) / k ** 1.35;
  return v;
});

/** 현이나 금관 여럿: 저마다 음정과 비브라토가 조금씩 다르다 */
function ensemble(mix, { wave = BOW, note, at, end, vel, attack, players, release = 0.3 }) {
  const hold = end - at;
  for (let p = 0; p < players; p++) {
    const spot = players === 1 ? 0 : (2 * p) / (players - 1) - 1;
    const step = (hz(note) * 2 ** ((spot * 7 + wobble() * 2) / 1200) * 2048) / SR;
    const rate = TAU * (4.7 + random() * 0.9);
    let phase = random() * 2048;
    mix.voice(at, hold + release, spot * 0.75, 0.55, (_, t) => {
      phase += step * (1 + 0.0022 * Math.min(1, t / 0.8) * Math.sin(rate * t));
      while (phase >= 2048) phase -= 2048;
      const i = Math.floor(phase);
      const v = wave[i] + (wave[i + 1] - wave[i]) * (phase - i);
      const inn = Math.min(1, t / attack);
      const out = Math.min(1, Math.max(0, (hold + release - t) / release));
      return (vel / players) * v * inn * inn * (3 - 2 * inn) * out * out;
    });
  }
}

/** low~high만 남긴 짧은 잡음 */
function noise(mix, { at, seconds, gain, pan, send, low, high }) {
  const a = 1 - Math.exp((-TAU * high) / SR);
  const b = 1 - Math.exp((-TAU * low) / SR);
  let one = 0;
  let two = 0;
  let floor = 0;
  mix.voice(at, seconds, pan, send, (_, t) => {
    one += a * (random() * 2 - 1 - one);
    two += a * (one - two);
    floor += b * (two - floor);
    return gain * Math.min(1, t / 0.001) * Math.exp((-6.9 * t) / seconds) * (two - floor);
  });
}

/** 손뼉: 여러 손이 조금씩 어긋난다 */
function clap(mix, at, gain) {
  for (const [late, level] of [
    [0, 0.5],
    [0.011, 0.6],
    [0.021, 1],
  ])
    noise(mix, {
      at: at + late + 0.002 * random(),
      seconds: late === 0.021 ? 0.13 : 0.03,
      gain: gain * level,
      pan: 0.3 * wobble(),
      send: 0.35,
      low: 800,
      high: 2600,
    });
}

// 가죽끈에 달린 은방울 스물여덟 개: 저마다 크기와 자리가 다르다
const SLEIGH = Array.from({ length: 28 }, (_, i) => ({
  f: 4300 * 2 ** ((i / 27) * 1.05 + 0.03 * wobble()),
  pan: 1.4 * random() - 0.7,
}));

/** 썰매방울을 한 번 흔든다. 흔들 때마다 울리는 방울과 때가 다르다 */
function shake(mix, at, gain) {
  for (const { f, pan } of SLEIGH) {
    if (random() < 0.4) continue;
    const w = TAU * f * (1 + 0.004 * wobble());
    const k60 = fall(0.13 + 0.16 * random());
    // 낮은 방울은 귀를 찌르는 대역에 걸리므로 더 작게 둔다
    const level = (gain / 9) * (0.5 + random()) * (f < 5200 ? 0.6 : 1);
    const phase = random() * TAU;
    mix.voice(at + 0.022 * random() ** 1.5, 0.24, pan, 0.22, (_, t) => {
      const body = Math.sin(w * t + phase) + 0.4 * Math.sin(w * 1.483 * t);
      return level * Math.min(1, t / 0.0015) * Math.exp(-k60 * t) * body;
    });
  }
  noise(mix, { at, seconds: 0.07, gain: gain * 0.5, pan: 0.1, send: 0.2, low: 5200, high: 9500 });
}

// ---- 편곡 ----

/** 믹스에서 방울이 나오는 크기 */
const SHAKE = 0.34;
const SILVER = 0.14;

function playMelody(mix, score) {
  for (const n of score.melody) {
    const { drive } = n.section;
    const at = n.at + 0.003 * (wobble() + 1);
    const vel = (n.beat % 2 === 0 ? 1 : n.beat % 1 ? 0.82 : 0.92) * (1 + 0.05 * wobble());
    const hit = { note: n.note, at, stop: n.stop, send: 0.22, pan: 0.04 };
    strike(mix, { ...hit, vel: 0.27 * vel, partials: MUSIC_BOX, tick: 0.1 });
    if (drive > 1) strike(mix, { ...hit, vel: 0.1 * vel, partials: PIANO, pan: -0.1 });
    // 은방울이 훅을 한 옥타브 위에서 겹친다
    const silver = { ...hit, note: n.note + 12, stop: n.stop + 0.25, send: 0.45 };
    strike(mix, { ...silver, vel: SILVER * vel, pan: 0.3, partials: GLOCKENSPIEL });
    if (drive !== 1)
      strike(mix, { ...silver, vel: SILVER * 0.6 * vel, pan: -0.35, cents: 4, partials: HANDBELL });
  }
}

/** 마디 끝에서 은방울이 화음을 타고 반짝이며 오른다 */
function glitter(mix, score, c) {
  const held = score.melody.findLast((n) => n.beat < c.beat + c.len).note;
  const steps = [];
  // 끄는 멜로디의 반음 위 음은 부딪히므로 건너뛴다
  for (let n = 79; steps.length < 7; n++)
    if (c.pcs.includes(n % 12) && (n - held) % 12 !== 1) steps.push(n);
  steps.forEach((note, i) =>
    strike(mix, {
      note,
      at: score.time(c.beat + c.len - 1.5) + (i * 1.5 * 60) / BPM / 7 + 0.004 * random(),
      vel: SILVER * (0.32 + 0.05 * i),
      pan: -0.6 + i * 0.2,
      send: 0.6,
      partials: GLOCKENSPIEL,
    }),
  );
}

function playChord(mix, score, c, next) {
  const { drive, walking, claps } = c.section;
  const { time } = score;
  const last = c === score.chords.at(-1);
  const sway = () => 0.004 * (wobble() + 1);
  const press = (beat, len, vel) =>
    c.tones.forEach((note, i) => {
      const at = time(c.beat + beat) + i * 0.004 + sway();
      strike(mix, {
        note,
        at,
        stop: at + (len * 60) / BPM,
        vel: vel * (1 + 0.12 * wobble()),
        pan: -0.35 + i * 0.1,
        send: 0.15,
        partials: PIANO,
      });
    });
  const root = 36 + (c.root % 12);
  const low = (beat, len, note, vel) =>
    bass(mix, {
      note,
      at: time(c.beat + beat) + sway(),
      end: time(c.beat + beat + len) - 0.03,
      vel: vel * (1 + 0.08 * wobble()),
    });
  const brass = (beat, len, vel) =>
    c.tones.forEach((note, i) =>
      ensemble(mix, {
        wave: BRASS,
        note,
        at: time(c.beat + beat) + sway(),
        end: time(c.beat + beat) + (len * 60) / BPM,
        vel: vel * (i === 3 ? 1.2 : 1),
        attack: 0.03,
        release: 0.09,
        players: 2,
      }),
    );

  if (last) {
    // 끝 마디: 다 함께 첫 박만 치고 멈춘 뒤 방울만 남아 처음으로 이끈다
    press(0, 0.5, 0.12);
    brass(0, 0.4, 0.05);
    low(0, 0.6, root, 0.15);
    clap(mix, time(c.beat), 0.2);
    for (const b of [0, 1, 2, 3]) shake(mix, time(c.beat + b), SHAKE * (b ? 0.7 : 1.2));
    return;
  }

  for (let b = 0; b < c.len; b++) {
    const back = b % 2 === 1;
    // 썰매방울은 8분음표로 쉬지 않고 흔든다
    shake(mix, time(c.beat + b) + sway(), SHAKE * (back ? 1.1 : 0.85) * (1 + 0.15 * wobble()));
    shake(mix, time(c.beat + b + 0.5) + sway(), SHAKE * 0.5 * (1 + 0.2 * wobble()));
    if (back && (drive > 1 || claps)) clap(mix, time(c.beat + b), drive > 2 || claps ? 0.26 : 0.18);
    if (!drive) continue;
    // 뒷박 피아노, 앞박 베이스. B에서는 베이스가 다음 화음으로 걸어간다
    if (back) press(b, 0.45, 0.062);
    if (walking) {
      const to = 36 + (next.root % 12);
      const step = [0, c.tones.some((t) => (t - c.root + 120) % 12 === 4) ? 4 : 3, 7][b];
      low(b, 1, b === c.len - 1 ? to + (to > root ? -1 : 1) : root + step, 0.115);
    } else if (!back) low(b, 1, b ? root + 7 - (root > 40 ? 12 : 0) : root, b ? 0.12 : 0.14);
  }
  if (claps && (c.beat / 4) % 2 === 1)
    for (const b of [0, 0.5, 2, 2.5]) clap(mix, time(c.beat + b), 0.17);

  if (drive > 1 && c.len === 4) {
    press(3.5, 0.4, 0.05);
    // 멜로디가 끄는 마디 끝에서 금관이 받아친다
    if (!walking && (c.beat / 4) % 2 === 1) {
      brass(2.5, 0.35, 0.036);
      brass(3, 0.6, 0.042);
    }
  }
  if ((c.beat + c.len) % 16 === 0) glitter(mix, score, c);
}

function play(score) {
  const mix = new Mix(score.length);
  playMelody(mix, score);
  score.chords.forEach((c, i) => playChord(mix, score, c, score.chords[i + 1]));
  for (const s of score.strings)
    ensemble(mix, { note: s.note, at: s.at, end: s.end, vel: 0.022, attack: 0.12, players: 4 });
  const room = reverb(mix.wet);
  return mix.dry.map((side, k) => side.map((v, i) => v + room[k][i]));
}

/** 빗·전역통과 필터 울림. 두 바퀴 돌려 둘째 바퀴만 써서 끝의 울림이 처음으로 이어진다 */
function reverb(input) {
  return input.map((side, k) => {
    const out = new Float64Array(side.length);
    const spread = k * 23;
    const combs = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((d) => ({
      buf: new Float64Array(d + spread),
      i: 0,
      low: 0,
    }));
    const passes = [556, 441, 341, 225].map((d) => ({ buf: new Float64Array(d + spread), i: 0 }));
    const before = Math.round(0.018 * SR);
    for (let n = 0; n < side.length * 2; n++) {
      const x = side[(n - before + side.length) % side.length];
      let y = 0;
      for (const c of combs) {
        const v = c.buf[c.i];
        c.low = v * 0.6 + c.low * 0.4;
        c.buf[c.i] = x + c.low * 0.84;
        c.i = (c.i + 1) % c.buf.length;
        y += v;
      }
      y /= combs.length;
      for (const p of passes) {
        const v = p.buf[p.i];
        p.buf[p.i] = y + v * 0.5;
        p.i = (p.i + 1) % p.buf.length;
        y = v - y * 0.5;
      }
      if (n >= side.length) out[n - side.length] = y;
    }
    return out;
  });
}

// ---- 파일 ----

function ffmpeg(args, input) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], {
    input,
    maxBuffer: 2 ** 30,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return r;
}

function loudness(file) {
  const log = ffmpeg(['-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-']).stderr;
  const json = JSON.parse(/\{[^{}]*\}/.exec(log.toString())[0]);
  return { lufs: Number(json.input_i), truePeak: Number(json.input_tp) };
}

function write([left, right]) {
  const dir = mkdtempSync(join(tmpdir(), 'psv-bgm-'));
  try {
    const raw = new Float32Array(left.length * 2);
    left.forEach((v, i) => {
      raw[i * 2] = v;
      raw[i * 2 + 1] = right[i];
    });
    const pcm = join(dir, 'mix.f32');
    const wav = join(dir, 'mix.wav');
    writeFileSync(pcm, raw);
    ffmpeg(['-f', 'f32le', '-ar', `${SR}`, '-ac', '2', '-i', pcm, '-c:a', 'pcm_f32le', wav]);
    const gain = TARGET_LUFS - loudness(wav).lufs;
    ffmpeg([
      ...['-y', '-i', wav, '-af', `volume=${gain}dB`, '-c:a', 'aac_at', '-b:a', BITRATE],
      ...['-map_metadata', '-1', '-movflags', '+faststart', OUT],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 검사 ----

/** 한 음높이의 세기. 창 함수로 이웃 음이 새는 것을 막는다 */
function strength(x, from, n, freq) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    const p = (2 * Math.PI * freq * i) / SR;
    re += w * x[from + i] * Math.cos(p);
    im += w * x[from + i] * Math.sin(p);
  }
  return Math.hypot(re, im) / n;
}

const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const rms = (x, from, n) => {
  let sum = 0;
  for (let i = from; i < from + n; i++) sum += x[(i + x.length) % x.length] ** 2;
  return Math.sqrt(sum / n);
};

function check(score, problems) {
  const { stdout } = ffmpeg(['-i', OUT, '-f', 'f32le', '-ac', '2', '-ar', `${SR}`, 'pipe:1']);
  const pcm = new Float32Array(
    stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length),
  );
  const mono = new Float64Array(pcm.length / 2);
  let peak = 0;
  for (let i = 0; i < mono.length; i++) {
    mono[i] = (pcm[i * 2] + pcm[i * 2 + 1]) / 2;
    peak = Math.max(peak, Math.abs(pcm[i * 2]), Math.abs(pcm[i * 2 + 1]));
  }

  // 음마다: 위아래 7반음 안에서 악보의 음이 가장 크고, 악보의 시각에 새로 울리는지
  let wrong = 0;
  let closest = Infinity;
  let faintest = Infinity;
  const short = Math.round(0.05 * SR);
  for (const n of score.melody) {
    const from = Math.round((n.at + 0.01) * SR);
    const size = Math.round((Math.min(n.end - n.at, 0.4) - 0.01) * SR);
    const own = strength(mono, from, size, hz(n.note));
    let rival = 0;
    let who = 0;
    for (let d = -7; d <= 7; d++) {
      const v = d ? strength(mono, from, size, hz(n.note + d)) : 0;
      if (v > rival) [rival, who] = [v, d];
    }
    const margin = db(own / rival);
    const onset = db(
      strength(mono, from, short, hz(n.note)) /
        strength(mono, Math.round(n.at * SR) - short, short, hz(n.note)),
    );
    closest = Math.min(closest, margin);
    faintest = Math.min(faintest, onset);
    if (margin > 0 && onset > 2) continue;
    wrong++;
    problems.push(
      `${n.section.name} ${n.at.toFixed(2)}초 ${n.name}: ${who}반음 떨어진 음보다 ${margin.toFixed(1)}dB, 직전보다 ${onset.toFixed(1)}dB`,
    );
  }
  console.log(
    `멜로디 ${score.melody.length}음 중 ${wrong}음 다름. 다른 음과의 차이 최소 ${closest.toFixed(1)}dB, 울리는 순간 커짐 최소 ${faintest.toFixed(1)}dB`,
  );

  const { lufs, truePeak } = loudness(OUT);
  const bytes = statSync(OUT).size;
  const seconds = mono.length / SR;
  console.log(`길이 ${seconds.toFixed(3)}초(악보 ${score.length.toFixed(3)}초), ${bytes}바이트`);
  console.log(
    `음량 ${lufs} LUFS, 트루피크 ${truePeak} dBTP, 표본 최대 ${db(peak).toFixed(2)} dBFS`,
  );
  if (Math.abs(lufs - TARGET_LUFS) > 0.5) problems.push('음량이 목표와 다르다');
  if (truePeak > MAX_TRUE_PEAK) problems.push('트루피크가 너무 높다');
  if (bytes > MAX_BYTES) problems.push('파일이 너무 크다');
  if (Math.abs(seconds - score.length) > 0.005) problems.push('AAC 앞뒤 무음이 잘리지 않았다');

  // 이음매는 첫 박만 치고 비운 끝 마디에 있다: 표본이 튀지 않고, 재생기가 잠깐 비워도 티 나지 않을 만큼 조용해야 한다
  const near = Math.round(0.05 * SR);
  const jump = db(Math.abs(mono[0] - mono.at(-1)));
  const levels = [-3, -2, -1, 0, 1, 2].map((k) => db(rms(mono, k * near, near)));
  console.log(
    `이음매 표본 차이 ${jump.toFixed(1)}dB, 앞뒤 50ms씩 크기 ${levels.map((v) => v.toFixed(1)).join(' ')}dB`,
  );
  if (jump > -60) problems.push('이음매에 틱이 있다');
  if (Math.max(...levels) > -45) problems.push('이음매가 너무 커서 빈틈이 들릴 수 있다');

  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}

const score = arrange();
const problems = checkHarmony(score);
if (!process.argv.includes('--check')) write(play(score));
check(score, problems);
