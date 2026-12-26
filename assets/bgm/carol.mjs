/* global console, process */
// 크리스마스 맵 배경음악 "눈 오는 밤, 불 켜진 마을"을 악보 데이터에서 합성한다. 이 게임을 위해 새로 쓴 곡이고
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
/** 되풀이 이음매가 첫 음의 타격과 겹치지 않게 두는 앞 여백(초) */
const LEAD_IN = 0.2;
/** 끝 화음이 잦아드는 숨(초). 이음매를 여기에 둬서 재생기가 잠깐 비워도 티 나지 않게 한다 */
const BREATH = 1.2;
/** aac_at가 앞에 붙이는 표본과 한 묶음의 표본 수 */
const AAC_PRIMING = 2112;
const AAC_FRAME = 1024;

// ---- 악보: 음이름은 모두 다장조로 적고 KEY(반음)만큼 옮긴다. "음:박", 박이 없으면 1박, "-"는 쉼표 ----

const KEY = 3; // 내림마장조
const BEATS = 4;
const BPM = 96;
/** 한 박에서 뒤 8분음표가 오는 자리. 0.5면 곧고 0.67이면 셋잇단 스윙 */
const SWING = 0.59;

// 주제(도장조 이름으로 미-시-레-솔 | 라-도-미)를 한 음 위에서 되받고, 버금딸림 단화음에서 가장 높이 올랐다 내려온다
const THEME = `E5:1.5 B4:.5 D5 G4 | A4:1.5 C5:.5 E5:2 | F5:1.5 C5:.5 E5 A4 | B4:1.5 D5:.5 G5:2 |
  G5:1.5 D5:.5 E5 C#5 | D5:1.5 F5:.5 A5:2`;
const THEME_CHORDS = `Cmaj7:4 | Fmaj7:4 | Dm7:4 | G7:4 | Em7:2 A7:2 | Dm7:4`;

const SECTIONS = [
  {
    name: '전주',
    comp: 'arpeggio',
    melody: `-:4 | -:4 | E5:1.5 B4:.5 D5:2 | -:3 G4`,
    chords: `Fmaj7:4 | Fm6:4 | Cmaj7:4 | Dm7:2 G7:2`,
  },
  {
    name: 'A',
    comp: 'arpeggio',
    bass: 'long',
    kit: 'light',
    melody: `${THEME} | G#5:1.5 F5:.5 C5 D5 | E5:3 G4`,
    chords: `${THEME_CHORDS} | Fm6:4 | Cmaj7:2 G7:2`,
  },
  {
    name: "A'",
    comp: 'lilt',
    bass: 'lilt',
    kit: 'full',
    melody: `E5:1.5 B4:.5 D5 G4 | A4:1.5 C5:.5 E5:2 | F5:1.5 C5:.5 E5 A4 | B4 D5:.5 G5:.5 B5:2 |
      G5:1.5 D5:.5 E5 C#5 | D5:1.5 F5:.5 A5:2 | G#5:1.5 F5:.5 D5:2 | C5:3 -`,
    chords: `${THEME_CHORDS} | Fm6:4 | C6:2 C7:2`,
    strings: `B4:4 | A4:4 | A4:2 C5:2 | B4:4 | B4:2 C#5:2 | D5:4 | D5:2 C5:2 | C5:2 A#4:2`,
  },
  {
    name: 'B',
    comp: 'wide',
    bass: 'long',
    kit: 'light',
    bell: true,
    melody: `A5:2 C6 A5 | G#5:3 F5 | G5:2 B5 G5 | E5:3 A4 |
      F5 A5 C6:1.5 B5:.5 | A5:2 F#5:2 | G5:1.5 A5:.5 B5:2 | D6:3 -`,
    chords: `Fmaj7:4 | Fm6:4 | Em7:4 | A7:4 | Dm7:4 | D7:4 | G7:4 | G7:4`,
    strings: `E5:4 | D5:4 | D5:4 | C#5:4 | C5:4 | C5:4 | D5:4 | F5:4`,
  },
  {
    name: '이음부',
    comp: 'hush',
    bass: 'long',
    melody: `A4:.5 C5:.5 F5 B4:.5 D5:.5 G5 | C5:.5 E5:.5 A5 B5 G4`,
    chords: `Dm7:2 Em7:2 | Fmaj7:2 G7:2`,
  },
  {
    name: "A''",
    comp: 'lilt',
    bass: 'lilt',
    kit: 'full',
    bell: true,
    sparkle: true,
    melody: `${THEME} | G#5:1.5 F5:.5 D5:2 | C5:4`,
    chords: `${THEME_CHORDS} | Fm6:4 | C6:4`,
    strings: `G4:4 | C5:4 | F4:2 A4:2 | D5:4 | D5:2 E5:2 | F5:4 | F5:2 D5:2 | E5:4`,
  },
  {
    name: '후주',
    comp: 'arpeggio',
    bass: 'long',
    melody: `A4:1.5 C5:.5 E5:2 | G#4:1.5 C5:.5 D5:2 | E5:1.5 B4:.5 D5 G4 | C5:4`,
    chords: `Fmaj7:4 | Fm6:4 | Cmaj7:4 | C6:4`,
  },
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
      if (name !== '-') events.push({ name, beat: at, len: Number(len) });
      at += Number(len);
    }
    if (at - start !== BEATS) throw new Error(`${label} ${i + 1}마디: ${at - start}박`);
  });
  return { events, total: at };
}

/** 앞 화음에서 가장 적게 움직이는 자리바꿈을 고른다. 멜로디(가장 낮은 음 70)보다 아래에 둔다 */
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
    const place = (e) => ({ ...e, beat: base + e.beat, section });
    for (const e of lines[0].events) melody.push({ ...place(e), note: midi(e.name) });
    for (const e of lines[2]?.events ?? []) strings.push({ ...place(e), note: midi(e.name) });
    for (const e of lines[1].events) {
      const root = e.name[0];
      const { shape, tension } = QUALITY[e.name.slice(1)];
      const pc = (s) => (PITCH[root] + KEY + s) % 12;
      chords.push({ ...place(e), root: pc(0), pcs: shape.map(pc), tension: tension.map(pc) });
    }
    base += total;
  }
  voicings(chords);

  // 마지막 두 마디에서 조금씩 느려진다
  const slowFrom = base - BEATS * 2;
  const time = (beat) => {
    const whole = Math.floor(beat);
    const part = beat - whole;
    const swung = whole + (part <= 0.5 ? part * 2 * SWING : SWING + (part - 0.5) * 2 * (1 - SWING));
    const late = Math.max(0, swung - slowFrom);
    return LEAD_IN + ((swung + (0.12 * late * late) / (BEATS * 2)) * 60) / BPM;
  };
  for (const n of [...melody, ...strings, ...chords]) {
    n.at = time(n.beat);
    n.end = time(n.beat + n.len);
  }
  // 같은 빗살을 다시 튕기면 앞 울림은 멎고, 지나간 음은 다음 음을 흐리지 않게 곧 잦아든다
  melody.forEach((n, i) => {
    const again = melody.slice(i + 1).find((m) => m.note === n.note);
    n.stop = Math.min(n.end + (n.len >= 2 ? 0.5 : 0.04), (again?.at ?? Infinity) - 0.06);
  });
  // 마지막 AAC 묶음이 꽉 차게 늘린다: 뒤에 붙는 무음이 2ms 아래로 준다
  const frames = Math.ceil(((time(base) + BREATH - LEAD_IN) * SR + AAC_PRIMING) / AAC_FRAME);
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

// 높은 배음은 짧고 작게만 둬서 날카롭지 않게 한다
const MUSIC_BOX = [
  [1, 1, 2.4],
  [2.003, 0.22, 1.3],
  [3.01, 0.1, 0.7],
  [5.4, 0.05, 0.22],
  [6.3, 0.03, 0.1],
];
const CELESTA = [
  [1, 1, 1.9],
  [2.002, 0.1, 1],
  [4.01, 0.12, 0.45],
  [8.1, 0.02, 0.08],
];
const BELL = [
  [1, 1, 3.4],
  [2, 0.5, 2.6],
  [2.4, 0.16, 1.7],
  [3.01, 0.18, 1.3],
  [4.5, 0.08, 0.7],
];

/** 전자피아노: 주파수 변조로 처음은 또랑또랑하고 곧 둥글어진다 */
function keys(mix, { note, at, end, vel, pan }) {
  const w = TAU * hz(note) * 2 ** (wobble() / 1200);
  const hold = end - at;
  const phase = random() * TAU;
  for (const side of [-1, 1]) {
    const w2 = w * 2 ** ((side * 1.6) / 1200);
    mix.voice(at, hold + 0.3, pan + side * 0.3, 0.3, (_, t) => {
      const index = vel * (0.35 + 1.1 * Math.exp(-5 * t));
      const tine = 0.07 * vel * Math.exp(-28 * t) * Math.sin(w2 * 7 * t);
      const tremolo = 1 + side * 0.1 * Math.sin(TAU * 4.6 * t + phase);
      const body = Math.sin(w2 * t + index * Math.sin(w2 * t)) + 0.16 * Math.sin(2 * w2 * t);
      const env = Math.min(1, t / 0.005) * Math.exp(-1.5 * t) * damp(t, hold, 0.07);
      return (side < 0 ? 0.7 : 0.3) * vel * env * tremolo * (body + tine);
    });
  }
}

/** 둥근 베이스. 폰 스피커에서는 기음이 안 들리므로 배음을 조금 섞는다 */
function bass(mix, { note, at, end, vel }) {
  const w = TAU * hz(note);
  const hold = end - at;
  mix.voice(at, hold + 0.2, 0, 0.04, (_, t) => {
    const bright = 0.25 + 0.75 * Math.exp(-7 * t);
    const v =
      Math.sin(w * t) +
      0.42 * bright * Math.sin(2 * w * t + 0.4) +
      0.2 * bright * Math.sin(3 * w * t + 1.1) +
      0.07 * bright * Math.sin(4 * w * t);
    return vel * v * Math.min(1, t / 0.012) * Math.exp(-0.9 * t) * damp(t, hold, 0.05);
  });
}

// 활로 켜는 소리 한 주기. 높은 배음을 톱니파보다 빨리 줄여 부드럽게 한다
const BOW = Float64Array.from({ length: 2049 }, (_, i) => {
  let v = 0;
  for (let k = 1; k <= 10; k++) v += Math.sin((TAU * k * i) / 2048 + k * k) / k ** 1.7;
  return v;
});

/** 현 여럿: 저마다 음정과 비브라토가 조금씩 다르다 */
function bowed(mix, { note, at, end, vel, attack, players }) {
  const hold = end - at;
  const release = 0.45;
  for (let p = 0; p < players; p++) {
    const spot = players === 1 ? 0 : (2 * p) / (players - 1) - 1;
    const step = (hz(note) * 2 ** ((spot * 7 + wobble() * 2) / 1200) * 2048) / SR;
    const rate = TAU * (4.7 + random() * 0.9);
    let phase = random() * 2048;
    mix.voice(at, hold + release, spot * 0.75, 0.55, (_, t) => {
      phase += step * (1 + 0.0022 * Math.min(1, t / 0.8) * Math.sin(rate * t));
      while (phase >= 2048) phase -= 2048;
      const i = Math.floor(phase);
      const wave = BOW[i] + (BOW[i + 1] - BOW[i]) * (phase - i);
      const inn = Math.min(1, t / attack);
      const out = Math.min(1, Math.max(0, (hold + release - t) / release));
      return (vel / players) * wave * inn * inn * (3 - 2 * inn) * out * out;
    });
  }
}

/** low~high만 남긴 잡음. swell이면 쓸어 올렸다 내린다(브러시) */
function noise(mix, { at, seconds, gain, pan, send, low, high, swell = false }) {
  const a = 1 - Math.exp((-TAU * high) / SR);
  const b = 1 - Math.exp((-TAU * low) / SR);
  let one = 0;
  let two = 0;
  let floor = 0;
  mix.voice(at, seconds, pan, send, (_, t) => {
    one += a * (random() * 2 - 1 - one);
    two += a * (one - two);
    floor += b * (two - floor);
    const x = t / seconds;
    const env = swell ? Math.sin(Math.PI * x) ** 2 : Math.min(1, t / 0.001) * Math.exp(-6.9 * x);
    return gain * env * (two - floor);
  });
}

/** 썰매방울 한 번: 작은 방울 여럿이 흩어져 찰랑인다 */
function sleighBell(mix, at, gain) {
  for (let k = 0; k < 8; k++) {
    const w = TAU * (3900 + 3900 * random());
    const k60 = fall(0.1 + 0.12 * random());
    mix.voice(at + random() * 0.03, 0.2, random() * 1.2 - 0.6, 0.3, (_, t) => {
      const shake = 0.7 + 0.3 * Math.sin(TAU * 38 * t);
      return (gain / 8) * Math.min(1, t / 0.002) * Math.exp(-k60 * t) * shake * Math.sin(w * t);
    });
  }
}

// ---- 편곡 ----

function playMelody(mix, score) {
  score.melody.forEach((n) => {
    const { name: part, bell, comp } = n.section;
    const at = n.at + 0.004 + 0.004 * wobble();
    const vel = (n.beat % 4 === 0 ? 1 : n.beat % 1 ? 0.84 : 0.92) * (1 + 0.05 * wobble());
    const soft = part === '전주' || part === '후주' || comp === 'hush' ? 0.8 : 1;
    const voice = part === "A'" || part === 'B' ? CELESTA : MUSIC_BOX;
    const hit = { note: n.note, at, stop: n.stop, send: 0.3, pan: 0.04 };
    strike(mix, { ...hit, vel: 0.3 * vel * soft, partials: voice, tick: 0.12 });
    // A''는 두 악기가 함께, B는 종이 한 옥타브 위에서 은은하게 겹친다
    if (part === "A''") strike(mix, { ...hit, vel: 0.12 * vel, partials: CELESTA, cents: 5 });
    if (bell && n.len >= 1)
      strike(mix, {
        ...hit,
        note: n.note + 12,
        vel: (part === 'B' ? 0.075 : 0.04) * vel,
        send: 0.7,
        pan: -0.25,
        partials: BELL,
      });
  });
}

function playChord(mix, score, c) {
  const { comp, bass: walk, kit, sparkle, name: part } = c.section;
  const { time } = score;
  const press = (tones, beat, len, vel) =>
    tones.forEach((note, i) =>
      keys(mix, {
        note,
        at: time(c.beat + beat) + i * 0.007 + 0.006 * (wobble() + 1),
        end: time(c.beat + beat + len),
        vel: vel * (1 + 0.12 * wobble()),
        pan: -0.12 + i * 0.08,
      }),
    );

  // 반주
  if (comp === 'lilt') {
    press(c.tones, 0, 1.4, 0.075);
    for (let b = 0; b + 2 <= c.len; b += 2) press(c.tones.slice(1), b + 1.5, 0.5, 0.05);
    if (c.len === 4) press(c.tones, 2, 1.4, 0.062);
  } else {
    const order = comp === 'wide' ? [0, 2, 1, 3, 2, 3, 1, 2] : [0, 1, 2, 3, 2, 1, 2, 1];
    const vel = { arpeggio: 0.085, wide: 0.095, hush: 0.07 }[comp];
    const last = c === score.chords.at(-1);
    for (let s = 0; s < (last ? 4 : c.len * 2); s++)
      press([c.tones[order[s]]], s / 2, last ? 4 - s / 2 : 1.3, vel * (s % 4 ? 0.85 : 1.1));
  }
  for (const note of c.tones)
    bowed(mix, { note, at: c.at, end: c.end, vel: 0.016, attack: 0.45, players: 3 });

  // 베이스: 라♭1~솔2
  const root = 32 + ((c.root - 32 + 48) % 12);
  const low = (beat, len, up, vel) =>
    bass(mix, {
      note: root + up,
      at: time(c.beat + beat) + 0.004 * (wobble() + 1),
      end: time(c.beat + beat + len) - 0.03,
      vel: vel * (1 + 0.08 * wobble()),
    });
  if (walk === 'long') {
    low(0, c.len === 4 ? 2 : c.len, 0, 0.088);
    if (c.len === 4 && c !== score.chords.at(-1)) low(2, 2, 7, 0.07);
  } else if (walk === 'lilt') {
    for (let b = 0; b < c.len; b += 2) {
      low(b, 1.5, b ? 7 : 0, b ? 0.076 : 0.09);
      low(b + 1.5, 0.5, b ? 12 : 7, 0.055);
    }
  }

  // 브러시와 썰매방울
  for (let b = 0; kit && b < c.len; b++) {
    const back = (c.beat + b) % 2 === 1;
    const brush = { pan: 0.25, send: 0.15, low: 1200, high: 5000 };
    const sway = () => 0.004 * (wobble() + 1);
    if (back) noise(mix, { ...brush, at: time(c.beat + b) + sway(), seconds: 0.14, gain: 0.1 });
    noise(mix, {
      ...brush,
      at: time(c.beat + b) + sway(),
      seconds: 0.42,
      gain: 0.032,
      pan: -0.2,
      swell: true,
    });
    if (kit === 'full') {
      sleighBell(mix, time(c.beat + b) + sway(), back ? 0.11 : 0.07);
      sleighBell(mix, time(c.beat + b + 0.5) + sway(), 0.042);
    } else if (back) sleighBell(mix, time(c.beat + b) + sway(), 0.07);
  }

  // 멜로디가 길게 쉬는 마디 끝에서 오르골이 화음을 타고 오른다
  if (sparkle && c.len === 4 && (c.beat / 4) % 2 === 1) {
    const held = score.melody.findLast((n) => n.beat <= c.beat + 2).note;
    c.tones.forEach((note, i) =>
      strike(mix, {
        // 끄는 멜로디의 반음 위에서 부딪히는 음은 화음의 9음으로 비킨다
        note: note + ((note - held + 120) % 12 === 1 ? 26 : 24),
        at: time(c.beat + 2 + i / 2) + 0.004 * wobble(),
        vel: 0.05,
        pan: 0.5,
        send: 0.6,
        partials: MUSIC_BOX,
      }),
    );
  }
  // 전주 첫 화음은 종으로 문을 연다
  if (part === '전주' && c.len === 4)
    strike(mix, {
      note: c.tones[3] + 12,
      at: c.at,
      vel: 0.055,
      pan: -0.3,
      send: 0.7,
      partials: BELL,
    });
}

function play(score) {
  const mix = new Mix(score.length);
  playMelody(mix, score);
  for (const c of score.chords) playChord(mix, score, c);
  for (const s of score.strings)
    bowed(mix, { note: s.note, at: s.at, end: s.end, vel: 0.025, attack: 0.25, players: 4 });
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

  // 이음매는 끝 화음이 잦아든 숨에 있다: 표본이 튀지 않고, 재생기가 잠깐 비워도 티 나지 않을 만큼 조용해야 한다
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
