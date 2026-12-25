/* global console, process */
// 크리스마스 맵 배경음악을 악보 데이터에서 합성한다. 남의 녹음·MIDI·샘플은 쓰지 않는다. macOS의 ffmpeg(aac_at)가 필요하다.
//
//   node assets/bgm/carol.mjs          만들고 검사한다 → apps/client/public/audio/bgm-xmas.m4a
//   node assets/bgm/carol.mjs --check  지금 있는 파일만 검사한다
//
// 곡(모두 저작권 만료):
//   고요한 밤 거룩한 밤  Franz Xaver Gruber(1787~1863), 1818
//   Deck the Halls       웨일스 민요 Nos Galan, 18세기
//   Jingle Bells 후렴    James Lord Pierpont(1822~1893), 1857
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
/** 되풀이 이음매가 첫 음의 타격과 겹치지 않게 두는 앞 여백(초) */
const LEAD_IN = 0.25;
/** 곡 사이의 숨(초). 마지막 곡 뒤에도 같은 길이라 이음매가 곡 사이처럼 들린다 */
const BREATH = 1.1;
/** aac_at가 앞에 붙이는 표본과 한 묶음의 표본 수 */
const AAC_PRIMING = 2112;
const AAC_FRAME = 1024;

// ---- 악보: 음이름은 모두 다장조로 적고 key(반음)만큼 옮긴다. "음:박", 박이 없으면 1박 ----

const SONGS = [
  {
    name: '고요한 밤 거룩한 밤',
    key: -2,
    beats: 3,
    bpm: 98,
    style: 'lullaby',
    melody: `G5:1.5 A5:.5 G5 | E5:3 | G5:1.5 A5:.5 G5 | E5:3 |
      D6:2 D6 | B5:3 | C6:2 C6 | G5:3 |
      A5:2 A5 | C6:1.5 B5:.5 A5 | G5:1.5 A5:.5 G5 | E5:3 |
      A5:2 A5 | C6:1.5 B5:.5 A5 | G5:1.5 A5:.5 G5 | E5:3 |
      D6:2 D6 | F6:1.5 D6:.5 B5 | C6:3 | E6:3 |
      C6 G5 E5 | G5:1.5 F5:.5 D5 | C5:3`,
    chords: `C:3 | C:3 | C:3 | C:3 | G7:3 | G7:3 | C:3 | C:3 |
      F:3 | F:3 | C:3 | C:3 | F:3 | F:3 | C:3 | C:3 |
      G7:3 | G7:3 | C:3 | C:3 | C:3 | G7:3 | C:3`,
  },
  {
    name: 'Deck the Halls',
    key: 5,
    beats: 4,
    bpm: 114,
    style: 'stroll',
    melody: `G5:1.5 F5:.5 E5 D5 | C5 D5 E5 C5 | D5:.5 E5:.5 F5:.5 D5:.5 E5:1.5 D5:.5 | C5 B4 C5:2 |
      G5:1.5 F5:.5 E5 D5 | C5 D5 E5 C5 | D5:.5 E5:.5 F5:.5 D5:.5 E5:1.5 D5:.5 | C5 B4 C5:2 |
      D5:1.5 E5:.5 F5 D5 | E5:1.5 F5:.5 G5 D5 | E5:.5 F#5:.5 G5 A5:.5 B5:.5 C6 | B5 A5 G5:2 |
      G5:1.5 F5:.5 E5 D5 | C5 D5 E5 C5 | A5:.5 A5:.5 A5:.5 A5:.5 G5:1.5 F5:.5 | E5 D5 C5:2`,
    chords: `C:2 C G | C:4 | G7:2 C:2 | Am G C:2 | C:2 C G | C:4 | G7:2 C:2 | Am G C:2 |
      G7:4 | C:2 G:2 | Em:2 Am:2 | G D7 G:2 | C:2 C G | C:4 | F:2 C:2 | C G7 C:2`,
  },
  {
    name: 'Jingle Bells',
    key: 7,
    beats: 4,
    bpm: 118,
    style: 'sleigh',
    melody: `E5 E5 E5:2 | E5 E5 E5:2 | E5 G5 C5:1.5 D5:.5 | E5:4 |
      F5 F5 F5:1.5 F5:.5 | F5 E5 E5 E5:.5 E5:.5 | E5 D5 D5 E5 | D5:2 G5:2 |
      E5 E5 E5:2 | E5 E5 E5:2 | E5 G5 C5:1.5 D5:.5 | E5:4 |
      F5 F5 F5:1.5 F5:.5 | F5 E5 E5 E5:.5 E5:.5 | G5 G5 F5 D5 | C5:4`,
    chords: `C:4 | C:4 | C:4 | C:4 | F:4 | C:4 | D7:4 | G:2 G7:2 |
      C:4 | C:4 | C:4 | C:4 | F:4 | C:4 | G7:4 | C:4`,
  },
];

const PITCH = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, B: 11 };
const QUALITY = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10] };

const midi = (name) => PITCH[name.slice(0, -1)] + 12 * (Number(name.slice(-1)) + 1);
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

/** 마디마다 박 수를 확인하며 [이름, 시작 박, 길이]로 푼다 */
function parse(text, beats, label) {
  const events = [];
  let at = 0;
  text.split('|').forEach((bar, i) => {
    const start = at;
    for (const token of bar.trim().split(/\s+/)) {
      const [name, len = '1'] = token.split(':');
      events.push({ name, beat: at, len: Number(len) });
      at += Number(len);
    }
    if (at - start !== beats) throw new Error(`${label} ${i + 1}마디: ${at - start}박`);
  });
  return { events, total: at };
}

/** 곡들을 초 단위 음표로 펼친다 */
function arrange() {
  const out = { melody: [], chords: [], length: 0 };
  let t0 = LEAD_IN;
  for (const song of SONGS) {
    const melody = parse(song.melody, song.beats, `${song.name} 멜로디`);
    const chords = parse(song.chords, song.beats, `${song.name} 화음`);
    if (melody.total !== chords.total) throw new Error(`${song.name}: 멜로디와 화음 길이가 다르다`);
    // 마지막 두 마디에서 조금씩 느려진다
    const slowFrom = melody.total - song.beats * 2;
    const time = (beat) => {
      const late = Math.max(0, beat - slowFrom);
      return t0 + ((beat + (0.13 * late * late) / (song.beats * 2)) * 60) / song.bpm;
    };
    for (const { name, beat, len } of melody.events) {
      out.melody.push({
        song: song.name,
        name,
        note: midi(name) + song.key,
        at: time(beat),
        dur: time(beat + len) - time(beat),
        accent: beat % song.beats === 0 ? 1 : 0.9,
      });
    }
    for (const { name, beat, len } of chords.events) {
      const root = name[0];
      out.chords.push({
        root: (PITCH[root] + song.key + 12) % 12,
        shape: QUALITY[name.slice(1)],
        style: song.style,
        at: time(beat),
        end: time(beat + len),
        steps: Array.from({ length: len * 2 }, (_, i) => time(beat + i / 2)),
        // 마디 안에서 몇 번째 8분음표인지
        firstStep: (beat % song.beats) * 2,
        last: beat + len === chords.total,
      });
    }
    t0 = time(melody.total) + BREATH;
  }
  // 마지막 AAC 묶음이 꽉 차게 늘린다: 뒤에 붙는 무음이 2ms 아래로 준다
  const frames = Math.ceil(((t0 - LEAD_IN) * SR + AAC_PRIMING) / AAC_FRAME);
  out.length = (frames * AAC_FRAME - AAC_PRIMING) / SR;
  // 같은 빗살을 다시 튕기면 앞 울림은 멎고, 지나간 음은 다음 음을 흐리지 않게 곧 잦아든다
  out.melody.forEach((n, i) => {
    const again = out.melody.slice(i + 1).find((m) => m.note === n.note);
    n.stop = Math.min(n.at + n.dur + (n.dur > 0.9 ? 0.4 : 0.03), (again?.at ?? Infinity) - 0.06);
  });
  return out;
}

// ---- 악기 ----

let seed = 1225;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

/** 되풀이되는 버퍼: 끝을 넘긴 울림은 처음으로 이어진다 */
class Loop {
  constructor(length) {
    this.size = Math.round(length * SR);
    this.l = new Float64Array(this.size);
    this.r = new Float64Array(this.size);
  }
  add(i, value, pan) {
    const k = i % this.size;
    this.l[k] += value * Math.cos(((pan + 1) * Math.PI) / 4);
    this.r[k] += value * Math.sin(((pan + 1) * Math.PI) / 4);
  }
}

/** 때려서 울리는 소리. partials = [배음, 크기, 60dB 줄어드는 초], stop = 울림을 손으로 막는 시각 */
function strike(bus, { note, at, gain, pan = 0, attack = 0.004, stop = Infinity, partials }) {
  const start = Math.round(at * SR);
  for (const [ratio, level, decay] of partials) {
    const step = (2 * Math.PI * hz(note) * ratio) / SR;
    const n = Math.round(decay * SR);
    const fall = Math.log(1000) / n;
    for (let i = 0; i < n; i++) {
      const rise = Math.min(1, i / (attack * SR));
      const damp = Math.exp(-Math.max(0, at + i / SR - stop) / 0.02);
      if (damp < 0.001) break;
      bus.add(
        start + i,
        gain * level * rise * damp * Math.exp(-fall * i) * Math.sin(step * i),
        pan,
      );
    }
  }
}

// 오르골 빗살의 높은 배음은 아주 짧고 작게만 둬서 날카롭지 않게 한다
const MUSIC_BOX = [
  [1, 1, 2.6],
  [2, 0.2, 1.3],
  [3, 0.07, 0.7],
  [6.27, 0.025, 0.12],
];
const CELESTA = [
  [1, 1, 1.5],
  [2, 0.12, 0.8],
  [4, 0.05, 0.3],
];
const BELL = [
  [1, 1, 4],
  [2, 0.4, 2.6],
  [2.76, 0.1, 1.4],
];
// 폰 스피커에서는 기음이 안 들리므로 배음을 조금 섞는다
const BASS = [
  [1, 1, 1.6],
  [2, 0.35, 1.1],
  [3, 0.12, 0.7],
];

function pad(bus, { note, at, end, gain, pan }) {
  const start = Math.round(at * SR);
  const n = Math.round((end - at + 0.7) * SR);
  for (const [ratio, level] of [
    [0.9985, 1],
    [1.0015, 1],
    [2, 0.18],
    [3, 0.05],
  ]) {
    const step = (2 * Math.PI * hz(note) * ratio) / SR;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.5) * Math.min(1, (n / SR - t) / 0.7);
      bus.add(start + i, gain * level * env * env * Math.sin(step * i), pan);
    }
  }
}

/** 썰매방울 한 번: 높은 금속 배음 여럿을 아주 작게 */
function sleighBell(bus, at, gain) {
  const start = Math.round(at * SR);
  const n = Math.round(0.16 * SR);
  for (let k = 0; k < 7; k++) {
    const step = (2 * Math.PI * (4200 + 3600 * random())) / SR;
    const lag = Math.round(random() * 0.018 * SR);
    const pan = random() * 1.2 - 0.6;
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / (0.003 * SR)) * Math.exp((-6.9 * i) / n);
      bus.add(start + lag + i, (gain / 7) * env * Math.sin(step * i), pan);
    }
  }
}

/** 화음 구성음을 솔3~솔#4 사이에 모은다: 멜로디(가장 낮은 음 라#4)와 겹치지 않는다 */
function voicing({ root, shape }) {
  return shape.map((s) => 55 + ((((root + s - 55) % 12) + 12) % 12)).sort((a, b) => a - b);
}

function play(score) {
  const dry = new Loop(score.length);
  const wet = new Loop(score.length);
  const both = (fn, send) => {
    fn(dry, 1);
    fn(wet, send);
  };

  for (const n of score.melody) {
    const at = n.at + random() * 0.006;
    both((bus, s) => {
      strike(bus, {
        note: n.note,
        at,
        stop: n.stop,
        gain: 0.3 * n.accent * s,
        partials: MUSIC_BOX,
      });
      // 긴 음은 한 옥타브 아래 첼레스타로 받쳐 포근하게 한다
      if (n.dur > 0.9)
        strike(bus, { note: n.note - 12, at, gain: 0.07 * s, pan: -0.2, partials: CELESTA });
    }, 0.33);
  }

  for (const c of score.chords) {
    const tones = voicing(c);
    const bass = 36 + ((c.root - 36 + 48) % 12);
    both((bus, s) => {
      tones.forEach((note, i) =>
        pad(bus, { note, at: c.at, end: c.end, gain: 0.018 * s, pan: i % 2 ? 0.5 : -0.5 }),
      );
    }, 0.6);
    c.steps.forEach((at, i) => {
      const step = c.firstStep + i;
      const pluck = (note, gain, pan, delay = 0) =>
        both(
          (bus, s) => strike(bus, { note, at: at + delay, gain: gain * s, pan, partials: CELESTA }),
          0.4,
        );
      if (c.last && i > 0) return;
      if (i === 0 || (c.style !== 'lullaby' && step % 4 === 0))
        strike(dry, { note: bass, at, gain: 0.17, attack: 0.012, partials: BASS });
      if (c.style === 'lullaby') {
        const order = [0, 1, 2, 1, 2, 1];
        pluck(tones[order[step % 6]], step ? 0.05 : 0.065, 0.3);
      } else if (step % 4 === 2) {
        tones.forEach((note, k) => pluck(note, 0.05, 0.35, k * 0.012));
      }
      if (c.style === 'sleigh') sleighBell(dry, at, step % 2 ? 0.045 : 0.09);
      else if (c.style === 'stroll' && step % 2 === 0) sleighBell(dry, at, 0.055);
      else if (c.style === 'lullaby' && step === 0) sleighBell(dry, at, 0.035);
    });
    if (c.last)
      both((bus, s) => {
        strike(bus, { note: 60 + c.root, at: c.at, gain: 0.05 * s, pan: 0.2, partials: BELL });
      }, 0.8);
  }

  const room = reverb(wet);
  for (let i = 0; i < dry.size; i++) {
    dry.l[i] += room.l[i];
    dry.r[i] += room.r[i];
  }
  return dry;
}

/** 빗·전역통과 필터 울림. 두 바퀴 돌려 둘째 바퀴만 써서 끝의 울림이 처음으로 이어진다 */
function reverb(input) {
  const out = new Loop(input.size / SR);
  for (const [side, spread] of [
    ['l', 0],
    ['r', 23],
  ]) {
    const combs = [1557, 1617, 1491, 1422, 1277, 1356].map((d) => ({
      buf: new Float64Array(d + spread),
      i: 0,
      low: 0,
    }));
    const passes = [556, 441, 341].map((d) => ({ buf: new Float64Array(d + spread), i: 0 }));
    for (let n = 0; n < input.size * 2; n++) {
      const x = input[side][n % input.size];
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
      if (n >= input.size) out[side][n - input.size] = y;
    }
  }
  return out;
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

function write(mix) {
  const dir = mkdtempSync(join(tmpdir(), 'psv-carol-'));
  try {
    const raw = new Float32Array(mix.size * 2);
    for (let i = 0; i < mix.size; i++) {
      raw[i * 2] = mix.l[i];
      raw[i * 2 + 1] = mix.r[i];
    }
    const pcm = join(dir, 'mix.f32');
    const wav = join(dir, 'mix.wav');
    writeFileSync(pcm, raw);
    ffmpeg(['-f', 'f32le', '-ar', `${SR}`, '-ac', '2', '-i', pcm, '-c:a', 'pcm_f32le', wav]);
    const gain = TARGET_LUFS - loudness(wav).lufs;
    ffmpeg([
      ...['-y', '-i', wav, '-af', `volume=${gain}dB`, '-c:a', 'aac_at', '-b:a', '72k'],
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

function check(score) {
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
  const problems = [];

  // 음마다: 위아래 7반음 안에서 악보의 음이 가장 크고, 악보의 시각에 새로 울리는지
  let wrong = 0;
  let closest = Infinity;
  let faintest = Infinity;
  const short = Math.round(0.05 * SR);
  for (const n of score.melody) {
    const from = Math.round((n.at + 0.01) * SR);
    const size = Math.round((Math.min(n.dur, 0.4) - 0.01) * SR);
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
      `${n.song} ${n.at.toFixed(2)}초 ${n.name}: ${who}반음 떨어진 음보다 ${margin.toFixed(1)}dB, 직전보다 ${onset.toFixed(1)}dB`,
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

  // 이음매는 곡 사이의 숨에 있다: 표본이 튀지 않고, 재생기가 잠깐 비워도 티 나지 않을 만큼 조용해야 한다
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
if (!process.argv.includes('--check')) write(play(score));
check(score);
