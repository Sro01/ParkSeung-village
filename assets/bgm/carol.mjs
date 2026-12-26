/* global console, process */
// 크리스마스 맵 배경음악 "은방울 썰매길"을 악보 데이터와 실제 악기 녹음으로 만든다. 곡은 이 게임을 위해 새로 썼고
// 녹음은 CC0 샘플만 쓴다(SAMPLES.md). 처음 돌리면 녹음을 받아 BGM_SAMPLES(기본 /tmp/xmas-samples)에 둔다.
// macOS의 ffmpeg(aac_at)가 필요하다.
//
//   node assets/bgm/carol.mjs          만들고 검사한다 → apps/client/public/audio/bgm-xmas.m4a
//   node assets/bgm/carol.mjs --check  지금 있는 파일만 검사한다
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../apps/client/public/audio/bgm-xmas.m4a',
);
const MANIFEST = JSON.parse(readFileSync(new URL('./samples.json', import.meta.url), 'utf8'));
const CACHE = process.env.BGM_SAMPLES ?? '/tmp/xmas-samples';
const SR = 44100;
const TAU = 2 * Math.PI;
/** bgm-village.m4a의 통합 음량(LUFS). 맵을 오가도 크기가 튀지 않게 맞춘다 */
const TARGET_LUFS = -16.6;
const MAX_TRUE_PEAK = -1;
const MAX_BYTES = 1.2 * 1000 * 1000;
const BITRATE = '80k';
/** 되풀이 이음매가 첫 방울과 겹치지 않게 두는 앞 여백(초). 끝 마디는 첫 박만 치고 비워 이음매가 조용하다 */
const LEAD_IN = 0.3;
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
  { name: "A''", shift: 2, drive: 3, chime: true, ...OPEN },
  { name: "A''", shift: 2, drive: 3, chime: true, strings: GUIDE, ...CLOSED },
  {
    name: "A''",
    shift: 2,
    drive: 3,
    chime: true,
    melody: `F5 A5 B5 D6 | C6:3 -`,
    chords: `Dm7:2 G7:2 | C6:4`,
  },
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

// ---- 악기: 실제 연주를 녹음한 CC0 샘플(samples.json, 출처는 SAMPLES.md) ----

/** 목록에 있는 녹음을 받아 해시를 확인한다. 이미 받은 것은 다시 받지 않는다 */
async function fetchSample({ lib, path, sha256 }) {
  const file = join(CACHE, lib, path);
  if (!existsSync(file)) {
    const { repo, commit } = MANIFEST.libraries[lib];
    const url = `https://raw.githubusercontent.com/${repo}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const data = readFileSync(file);
  if (createHash('sha256').update(data).digest('hex') !== sha256)
    throw new Error(`${file}: 해시가 다르다`);
  return data;
}

/** 16·24비트 PCM WAV를 [왼쪽, 오른쪽]으로 */
function readWav(data) {
  let at = 12;
  let format = null;
  while (at < data.length - 8) {
    const id = data.toString('latin1', at, at + 4);
    const size = data.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ')
      format = {
        channels: data.readUInt16LE(body + 2),
        rate: data.readUInt32LE(body + 4),
        bytes: data.readUInt16LE(body + 14) / 8,
      };
    if (id === 'data') {
      const { channels, rate, bytes } = format;
      const n = Math.floor(Math.min(size, data.length - body) / (channels * bytes));
      const side = (c) =>
        Float32Array.from(
          { length: n },
          (_, i) => data.readIntLE(body + (i * channels + c) * bytes, bytes) / 2 ** (8 * bytes - 1),
        );
      const left = side(0);
      return { rate, left, right: channels > 1 ? side(1) : left };
    }
    at = body + size + (size % 2);
  }
  throw new Error('WAV에 data가 없다');
}

/** 녹음마다 다른 여백과 크기를 맞춘다: hit = 소리가 꽉 차는 순간(초), level = 그 뒤 0.25초쯤의 크기 */
function measure(wav, tuned) {
  const block = Math.round(0.005 * wav.rate);
  const power = [];
  for (let i = 0; i + block <= wav.left.length; i += block) {
    let sum = 0;
    for (let k = i; k < i + block; k++) sum += wav.left[k] ** 2 + wav.right[k] ** 2;
    power.push(sum / block / 2);
  }
  const top = Math.max(...power.slice(0, 160));
  const first = power.findIndex((p) => p > top * 0.25);
  // 음이 있는 악기는 때리는 소음을 빼고 울림으로 잰다
  const from = first + (tuned ? 8 : 0);
  const body = power.slice(from, from + 50);
  return {
    ...wav,
    hit: (first * block) / wav.rate,
    level: Math.sqrt(body.reduce((s, p) => s + p, 0) / body.length),
  };
}

/** 되풀이되는 버퍼: 끝을 넘긴 울림은 처음으로 이어진다. send만큼은 울림으로도 보낸다 */
class Mix {
  constructor(length) {
    this.size = Math.round(length * SR);
    this.dry = [new Float64Array(this.size), new Float64Array(this.size)];
    this.wet = [new Float64Array(this.size), new Float64Array(this.size)];
  }
}

/** 곡 전체의 악기별 크기(dB)·자리·울림. 크기를 고르게 맞춘 녹음에 건다 */
const DESK = {
  sleigh: { db: -9, pan: 0.15, send: 0.12 },
  handchime: { db: -4, pan: -0.15, send: 0.3 },
  glock: { db: -12, pan: 0.25, send: 0.35 },
  tubular: { db: -13, pan: -0.3, send: 0.35 },
  marktree: { db: -15, pan: 0.3, send: 0.4 },
  triangle: { db: -19, pan: -0.4, send: 0.3 },
  piano: { db: -10, pan: -0.1, send: 0.15 },
  bass: { db: -5, pan: 0, send: 0.05 },
  violin: { db: -17, pan: 0.2, send: 0.4 },
  trumpet: { db: -11.5, pan: 0.3, send: 0.3 },
  trombone: { db: -11.5, pan: -0.3, send: 0.3 },
  clap: { db: -13, pan: 0.05, send: 0.25 },
  snare: { db: -13, pan: 0, send: 0.2 },
  kick: { db: -9, pan: 0, send: 0.08 },
  hihat: { db: -24, pan: -0.25, send: 0.08 },
};

const bank = new Map();
const turns = new Map();

/** 한 음을 가장 가까운 녹음으로 연주한다. 같은 음에 녹음이 여럿이면 번갈아 쓴다 */
function hit(
  mix,
  inst,
  { at, note = 0, vel = 1, stop = Infinity, release = 0.08, pan = 0, early = 0 },
) {
  const all = bank.get(inst);
  const layers = [...new Set(all.map((s) => s.layer))].sort();
  const layer = layers[Math.min(layers.length - 1, Math.floor(vel * layers.length * 0.99))];
  const set = all.filter((s) => s.layer === layer);
  const gap = Math.min(...set.map((s) => Math.abs((s.note ?? 0) - note)));
  const near = set.filter((s) => Math.abs((s.note ?? 0) - note) === gap);
  const key = `${inst} ${note} ${layer}`;
  const turn = (turns.get(key) ?? Math.floor(random() * near.length)) + 1;
  turns.set(key, turn);
  const s = near[turn % near.length];
  s.used = true;

  const desk = DESK[inst];
  const bend = s.note === undefined ? 0.35 * wobble() : note - s.note - s.cents / 100;
  const rate = (2 ** (bend / 12) * s.rate) / SR;
  const gain = ((10 ** (desk.db / 20) * 0.35) / s.level) * vel ** 1.3;
  const where = Math.max(-1, Math.min(1, desk.pan + pan));
  const left = gain * Math.min(1, 1 - where);
  const right = gain * Math.min(1, 1 + where);
  // 녹음 속 타격이 박에 오게 앞당겨 튼다
  const lead = Math.min(s.hit, 0.12) + early;
  const start = Math.round((at - lead) * SR) + mix.size;
  const skip = Math.max(0, s.hit - 0.12) * s.rate;
  const last = s.left.length - 3;
  for (let i = 0; ; i++) {
    const p = skip + i * rate;
    const k = Math.floor(p);
    if (k >= last) break;
    const t = i / SR - lead;
    const fade = damp(t, stop - at, release) * Math.min(1, i / 60) * Math.min(1, (last - k) / 2000);
    if (fade < 0.0005 && t > 0) break;
    const x = p - k;
    const cubic = (a) => {
      const [y0, y1, y2, y3] = [k ? a[k - 1] : 0, a[k], a[k + 1], a[k + 2]];
      const c = y2 - y0;
      return (
        y1 + 0.5 * x * (c + x * (2 * y0 - 5 * y1 + 4 * y2 - y3 + x * (3 * (y1 - y2) + y3 - y0)))
      );
    };
    const l = left * fade * cubic(s.left);
    const r = right * fade * cubic(s.right);
    const j = (start + i) % mix.size;
    mix.dry[0][j] += l;
    mix.dry[1][j] += r;
    mix.wet[0][j] += l * desk.send;
    mix.wet[1][j] += r * desk.send;
  }
}

const damp = (t, stop, tau) => (t > stop ? Math.exp((stop - t) / tau) : 1);

// ---- 편곡 ----

function playMelody(mix, score) {
  for (const n of score.melody) {
    const { drive } = n.section;
    const at = n.at + 0.004 * wobble();
    const vel = (n.beat % 2 === 0 ? 0.95 : n.beat % 1 ? 0.82 : 0.88) * (1 + 0.06 * wobble());
    // 빠른 음은 다음 음을 흐리지 않게 짧게 거두고, 긴 음은 여운을 남긴다
    const release = n.len < 2 ? 0.035 : 0.09;
    const stop = Math.min(n.end - (n.len < 2 ? 0.02 : 0), n.stop);
    hit(mix, 'handchime', { at, note: n.note, vel, stop, release });
    hit(mix, 'glock', { at: at + 0.003, note: n.note + 12, vel, stop: n.stop + 0.8, release: 0.3 });
    if (drive > 0)
      hit(mix, 'piano', {
        at: at + 0.004,
        note: n.note,
        vel: vel * 0.75,
        stop,
        release,
        pan: 0.15,
      });
  }
}

/** 마디 끝에서 글로켄슈필이 화음을 타고 오른다 */
function glitter(mix, score, c) {
  const held = score.melody.findLast((n) => n.beat < c.beat + c.len).note;
  const steps = [];
  // 끄는 멜로디의 반음 위 음은 부딪히므로 건너뛴다
  for (let n = 84; steps.length < 6; n++)
    if (c.pcs.includes(n % 12) && (n - held) % 12 !== 1) steps.push(n);
  steps.forEach((note, i) =>
    hit(mix, 'glock', {
      note,
      at: score.time(c.beat + c.len - 1.5) + (i * 1.5 * 60) / BPM / 6 + 0.006 * wobble(),
      vel: 0.45 + 0.06 * i,
      pan: -0.5 + i * 0.15,
    }),
  );
}

/** 썰매방울 한 번 흔들기: 두 벌을 겹쳐 작은 방울 여럿이 찰랑인다 */
function shake(mix, at, vel) {
  hit(mix, 'sleigh', { at: at + 0.004 * wobble(), vel });
  hit(mix, 'sleigh', { at: at + 0.012 + 0.006 * wobble(), vel: vel * 0.6, pan: -0.4 });
}

function playChord(mix, score, c, next) {
  const { drive, walking, claps, chime } = c.section;
  const { time } = score;
  const last = c === score.chords.at(-1);
  const sway = () => 0.006 * wobble();
  const beat = 60 / BPM;
  const press = (b, len, vel) =>
    c.tones.forEach((note, i) => {
      const at = time(c.beat + b) + i * 0.003 + sway();
      hit(mix, 'piano', { at, note, vel: vel * (1 + 0.1 * wobble()), stop: at + len * beat });
    });
  const root = 36 + (c.root % 12);
  const low = (b, len, note, vel) => {
    const at = time(c.beat + b) + sway();
    const stop = time(c.beat + b + len) - 0.02;
    hit(mix, 'bass', { at, note, stop, release: 0.05, vel: vel * (1 + 0.08 * wobble()) });
    // 폰 스피커에서는 콘트라베이스가 거의 안 들리므로 피아노 왼손이 한 옥타브 위에서 겹친다
    hit(mix, 'piano', { at, note: note + 12, stop, vel: vel * 0.8, pan: -0.15 });
  };
  // 아래 두 음은 트롬본, 위 두 음은 트럼펫이 한 옥타브 올려 분다
  const brass = (b, vel) =>
    c.tones.forEach((note, i) =>
      hit(mix, i < 2 ? 'trombone' : 'trumpet', {
        note: i < 2 ? note : note + 12,
        at: time(c.beat + b) + sway(),
        vel: vel * (1 + 0.08 * wobble()),
      }),
    );

  if (
    c.beat === 0 ||
    (c.section !== score.chords[score.chords.indexOf(c) - 1]?.section && drive > 1)
  )
    hit(mix, 'tubular', {
      at: c.at,
      note: 60 + (c.root % 12),
      vel: 0.8,
      stop: c.at + 2.5,
      release: 0.6,
    });

  if (last) {
    // 끝 마디: 다 함께 첫 박만 치고 멈춘 뒤 방울만 남아 처음으로 이끈다
    press(0, 0.6, 0.9);
    brass(0, 0.9);
    low(0, 0.8, root, 0.95);
    hit(mix, 'kick', { at: c.at, vel: 0.9 });
    hit(mix, 'clap', { at: c.at, vel: 0.9 });
    for (const b of [0, 1]) shake(mix, time(c.beat + b), b ? 0.5 : 0.9);
    return;
  }

  for (let b = 0; b < c.len; b++) {
    const back = b % 2 === 1;
    const at = time(c.beat + b);
    const off = time(c.beat + b + 0.5);
    // 썰매방울은 8분음표로 쉬지 않고 흔든다
    shake(mix, at, (back ? 0.95 : 0.8) * (1 + 0.1 * wobble()));
    shake(mix, off, 0.52 * (1 + 0.15 * wobble()));
    if (back && (drive > 1 || claps))
      hit(mix, 'clap', { at: at + sway(), vel: drive > 2 || claps ? 0.95 : 0.7 });
    if (!drive) continue;
    hit(mix, back ? 'snare' : 'kick', { at: at + sway(), vel: 0.5 + 0.13 * drive });
    if (drive > 1) {
      hit(mix, 'hihat', { at: at + sway(), vel: 0.6 });
      hit(mix, 'hihat', { at: off + sway(), vel: 0.8 });
    }
    // 뒷박 피아노, 앞박 베이스. B에서는 베이스가 다음 화음으로 걸어간다
    if (back) press(b, 0.4, 0.62);
    if (walking) {
      const to = 36 + (next.root % 12);
      const third = c.pcs.includes((c.root + 4) % 12) ? 4 : 3;
      const step = [0, third, 7][b];
      low(b, 1, b === c.len - 1 ? to + (to > root ? -1 : 1) : root + step, 0.85);
    } else if (!back) low(b, 1.2, b ? root + 7 - (root > 40 ? 12 : 0) : root, b ? 0.8 : 0.95);
  }
  if (claps && (c.beat / 4) % 2 === 1)
    for (const b of [0, 0.5, 2, 2.5]) hit(mix, 'clap', { at: time(c.beat + b), vel: 0.8 });

  if (drive > 1 && c.len === 4) {
    press(3.5, 0.35, 0.5);
    // 멜로디가 끄는 마디 끝에서 금관이 받아친다
    if (!walking && (c.beat / 4) % 2 === 1) {
      brass(2.5, 0.72);
      brass(3, 0.9);
    }
  }
  if (chime && c.beat % 8 === 0) hit(mix, 'triangle', { at: c.at, vel: 0.8 });
  if ((c.beat + c.len) % 16 === 0) glitter(mix, score, c);
  // 큰 구간이 바뀌기 직전에는 바람종을 훑는다
  if (next.section !== c.section && next.section.drive > 1)
    hit(mix, 'marktree', {
      at: time(c.beat + c.len - 2),
      vel: 0.8,
      stop: time(c.beat + c.len + 2),
      release: 0.4,
    });
}

function play(score) {
  const mix = new Mix(score.length);
  playMelody(mix, score);
  score.chords.forEach((c, i) => playChord(mix, score, c, score.chords[i + 1]));
  for (const s of score.strings)
    hit(mix, 'violin', { at: s.at, note: s.note, stop: s.end - 0.05, release: 0.12, early: 0.04 });
  return withRoom(mix);
}

/** 고속 푸리에 변환(제자리, 길이는 2의 거듭제곱) */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const cos = Float64Array.from({ length: half }, (_, k) => Math.cos((TAU * k) / size));
    const sin = Float64Array.from({ length: half }, (_, k) => -Math.sin((TAU * k) / size));
    for (let i = 0; i < n; i += size)
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cos[k] - im[b] * sin[k];
        const xi = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
  }
}

/** 작은 홀의 울림을 합성곱으로 더한다. 끝을 넘긴 울림은 처음으로 이어 되풀이를 매끄럽게 한다 */
function withRoom(mix) {
  const seconds = 1.5;
  const tail = Math.round(seconds * SR);
  const size = 2 ** Math.ceil(Math.log2(mix.size + tail));
  return mix.dry.map((dry, side) => {
    // 입력은 실수부, 홀의 응답은 허수부에 넣어 한 번에 변환한다
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    re.set(mix.wet[side]);
    let soft = 0;
    for (let i = Math.round(0.014 * SR); i < tail; i++) {
      const t = i / SR;
      // 뒤로 갈수록 높은 소리가 먼저 사라진다
      soft += (random() * 2 - 1 - soft) * (0.12 + 0.5 * Math.exp(-3.5 * t));
      im[i] = 0.055 * soft * Math.exp((-6.9 * t) / 1.3) * Math.min(1, (t - 0.014) / 0.01);
    }
    fft(re, im);
    const outRe = new Float64Array(size);
    const outIm = new Float64Array(size);
    for (let k = 0; k < size; k++) {
      const m = (size - k) % size;
      const [ar, ai] = [(re[k] + re[m]) / 2, (im[k] - im[m]) / 2];
      const [br, bi] = [(im[k] + im[m]) / 2, (re[m] - re[k]) / 2];
      outRe[k] = ar * br - ai * bi;
      // 켤레로 넣고 다시 변환하면 역변환이 된다
      outIm[k] = -(ar * bi + ai * br);
    }
    fft(outRe, outIm);
    const out = dry.slice();
    for (let i = 0; i < mix.size + tail; i++) out[i % mix.size] += outRe[i] / size;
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
      ...[
        '-y',
        '-i',
        wav,
        '-af',
        `volume=${gain}dB,alimiter=limit=0.76:attack=4:release=80:level=false:latency=true`,
        '-c:a',
        'aac_at',
        '-b:a',
        BITRATE,
      ],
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
if (!process.argv.includes('--check')) {
  for (const s of MANIFEST.samples)
    bank.set(s.inst, [
      ...(bank.get(s.inst) ?? []),
      { ...s, ...measure(readWav(await fetchSample(s)), s.note !== undefined) },
    ]);
  write(play(score));
  const idle = [...bank.values()].flat().filter((s) => !s.used);
  if (idle.length)
    console.log(`안 쓴 녹음 ${idle.length}개: ${idle.map((s) => s.path).join(', ')}`);
}
check(score, problems);
