/* global console, process, setInterval, setTimeout, clearInterval */
// 서버 부하·통신량 측정: 봇이 공개 채널에서 걸어 다니며 문구·이모티콘을 보낸다.
// 눈 놀이 맵에서는 눈싸움과 눈덩이 굴리기를 번갈아 하고, --walk-only를 주면 걷기만 한다.
// 실행(저장소 루트에서): pnpm --filter @psv/server exec tsx scripts/load.mjs --url ws://localhost:2580 --bots 20 --seconds 300 [--map xmas] [--walk-only] [--seed 1] [--pid <서버 PID>]
// @psv/shared가 TS 소스라 node 대신 tsx로 돌린다.
import { execFileSync } from 'node:child_process';
import { Client } from '@colyseus/sdk';
import { aimSnowball, createRng, walkSpeed } from '@psv/game-core';
import { EMOTES, groundHeight, MAPS, PRESET_PHRASES, VILLAGE_ROOM, isWalkable } from '@psv/shared';
import { meterTraffic } from './traffic.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const url = arg('url', 'ws://localhost:2580');
const botCount = Number(arg('bots', '20'));
const seconds = Number(arg('seconds', '300'));
const pid = arg('pid', undefined);
const map = arg('map', 'parkseung');
const seed = arg('seed', String(Date.now()));

// 클라이언트가 이동을 보내는 간격(80ms)을 60fps 프레임에 맞춘 값
const MOVE_MS = 1000 / 12;
// 클라이언트의 몸이 가려는 쪽으로 도는 시간 상수
const TURN_TAU_MS = 70;
// 서버가 거리 예산(걷기 속도의 1.25배)으로 거부하지 않게 조금 천천히 걷는다
const SPEED_SHARE = 0.9;
const THROW_MS = 950;
// 눈싸움을 하다가 눈덩이를 굴려 놓기를 되풀이한다
const FIGHT_MS = 12_000;
const ROLL_MS = 8_000;
const WARMUP_MS = 3_000;
const mapDef = MAPS[map];
const snowPlay = mapDef.snow !== undefined && !process.argv.includes('--walk-only');
const stats = {
  patches: 0,
  rejected: 0,
  drops: 0,
  leaves: 0,
  joinFailed: 0,
  phrases: 0,
  emotes: 0,
  throws: 0,
  snowmen: 0,
};
/** 봇들이 지금 있는 곳. 눈싸움에서 서로 겨눈다 */
const bodies = new Map();
let meter = null;

// 두 점 사이를 0.1m 간격으로 짚어 모두 통행 가능한지 본다
function pathClear(a, b) {
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(dist / 0.1));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!isWalkable(mapDef, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
  }
  return true;
}

async function runBot(index, deadline) {
  const rand = createRng(`${seed}:${index}`);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const client = new Client(url);
  const room = await client.joinOrCreate(VILLAGE_ROOM, {
    kind: 'public',
    map,
    playerId: `load-bot-${process.pid}-${Date.now()}-${index}`,
    nickname: `봇${index + 1}`,
    gender: index % 2 === 0 ? 'male' : 'female',
    outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
    level: 1,
  });
  room.onStateChange(() => {
    stats.patches++;
  });
  let pos = null;
  let heading = rand() * Math.PI * 2;
  // 거부되면 서버가 알려 준 위치에서 다른 쪽으로 다시 걷는다
  room.onMessage('position', (p) => {
    stats.rejected++;
    if (!pos) return;
    pos = { x: p.x, z: p.z };
    heading = rand() * Math.PI * 2;
  });
  room.onMessage('*', () => {});
  room.onDrop?.(() => {
    stats.drops++;
  });
  room.onLeave(() => {
    stats.leaves++;
  });

  // 첫 상태가 와야 내 시작 위치를 알 수 있다
  if (!room.state?.players) await new Promise((resolve) => room.onStateChange.once(resolve));
  const self = () => room.state.players.get(room.sessionId);
  pos = { x: self()?.x ?? mapDef.spawn.x, z: self()?.z ?? mapDef.spawn.z };
  if (index === 0) {
    meter = meterTraffic(room);
    setTimeout(() => meter.reset(), WARMUP_MS);
  }
  let ry = heading;
  let lastSocial = Date.now();
  let lastThrow = Date.now();
  let phase = 'fight';
  let phaseAt = Date.now();

  function playSnow(now, me) {
    if (phase === 'fight' && now - lastThrow >= THROW_MS) {
      lastThrow = now;
      const others = [...bodies].filter(([id]) => id !== room.sessionId).map(([, body]) => body);
      const from = { ...pos, y: groundHeight(mapDef, pos) };
      const { ry: aim, lift } = aimSnowball(from, ry, others, () => true);
      room.send('throwSnow', { ry: aim, lift });
      stats.throws++;
    }
    if (now - phaseAt < (phase === 'fight' ? FIGHT_MS : ROLL_MS)) return;
    phaseAt = now;
    phase = phase === 'fight' ? 'roll' : 'fight';
    if (phase === 'roll') room.send('rollSnow', {});
    else if (me.roll > 0) {
      room.send('dropSnow', {});
      stats.snowmen++;
    }
  }

  await new Promise((resolve) => {
    const timer = setInterval(() => {
      const now = Date.now();
      if (now >= deadline) {
        clearInterval(timer);
        resolve();
        return;
      }
      const me = self();
      if (me?.frozen) return;
      const step = (walkSpeed(false, (me?.roll ?? 0) > 0) * SPEED_SHARE * MOVE_MS) / 1000;
      // 막히면 방향을 바꿔 다시 고른다. 가끔은 일부러 꺾는다
      if (rand() < 0.03) heading += (rand() - 0.5) * 1.5;
      let next = null;
      for (let tries = 0; tries < 12; tries++) {
        const cand = { x: pos.x + Math.sin(heading) * step, z: pos.z + Math.cos(heading) * step };
        if (pathClear(pos, cand)) {
          next = cand;
          break;
        }
        heading = rand() * Math.PI * 2;
      }
      const turn = Math.atan2(Math.sin(heading - ry), Math.cos(heading - ry));
      ry += turn * (1 - Math.exp(-MOVE_MS / TURN_TAU_MS));
      ry = Math.atan2(Math.sin(ry), Math.cos(ry));
      if (next) {
        const v = 1000 / MOVE_MS;
        bodies.set(room.sessionId, {
          ...next,
          y: groundHeight(mapDef, next),
          vx: (next.x - pos.x) * v,
          vz: (next.z - pos.z) * v,
        });
        pos = next;
        room.send('move', { x: pos.x, z: pos.z, ry });
      }
      if (snowPlay && me) playSnow(now, me);
      if (now - lastSocial > 4000 + rand() * 6000) {
        lastSocial = now;
        if (rand() < 0.5) {
          room.send('phrase', { id: pick(PRESET_PHRASES).id });
          stats.phrases++;
        } else {
          room.send('emote', { id: pick(EMOTES).id });
          stats.emotes++;
        }
      }
    }, MOVE_MS);
  });
  bodies.delete(room.sessionId);
  await room.leave();
}

function sampleRss() {
  if (!pid) return null;
  try {
    const out = execFileSync('ps', ['-o', 'rss=,%cpu=', '-p', String(pid)], { encoding: 'utf8' })
      .trim()
      .split(/\s+/);
    return { rssMb: Number(out[0]) / 1024, cpu: Number(out[1]) };
  } catch {
    return null;
  }
}

const samples = [];
const take = (label) => {
  const s = sampleRss();
  if (s) {
    samples.push({ label, ...s });
    console.log(`[${label}] RSS ${s.rssMb.toFixed(1)} MB, CPU ${s.cpu}%`);
  }
};

const startedAt = Date.now();
const deadline = startedAt + seconds * 1000;
console.log(`봇 ${botCount}명, ${seconds}초, ${map}, ${url}`);
take('시작');
const sampler = setInterval(() => take(`${Math.round((Date.now() - startedAt) / 1000)}초`), 10_000);

const results = await Promise.allSettled(
  Array.from({ length: botCount }, (_, i) => runBot(i, deadline)),
);
clearInterval(sampler);
const traffic = meter?.report();
for (const r of results) {
  if (r.status === 'rejected') {
    stats.joinFailed++;
    console.error('봇 오류:', r.reason?.message ?? r.reason);
  }
}
take('끝');

console.log('\n결과');
console.log(`  받은 상태 패치 ${stats.patches}, 이동 거부(position) ${stats.rejected}`);
console.log(
  `  끊김(drop) ${stats.drops}, 퇴장(leave) ${stats.leaves}, 입장·실행 실패 ${stats.joinFailed}`,
);
console.log(`  보낸 문구 ${stats.phrases}, 이모티콘 ${stats.emotes}`);
if (snowPlay) console.log(`  던진 눈덩이 ${stats.throws}, 놓은 눈덩이 ${stats.snowmen}`);
if (traffic) {
  const perSec = (n) => `${n.toFixed(0).padStart(6)} B/s`;
  console.log(
    `  한 사람이 받은 양 ${perSec(traffic.total)}, 프레임 ${traffic.frames.toFixed(1)}/s`,
  );
  for (const [item, n] of Object.entries(traffic.items)) console.log(`   ${perSec(n)}  ${item}`);
}
if (samples.length > 0) {
  const rss = samples.map((s) => s.rssMb);
  const cpu = samples.map((s) => s.cpu);
  const avgCpu = cpu.reduce((a, b) => a + b, 0) / cpu.length;
  console.log(
    `  서버 RSS 최소 ${Math.min(...rss).toFixed(1)} / 최대 ${Math.max(...rss).toFixed(1)} / 마지막 ${rss[rss.length - 1].toFixed(1)} MB, CPU 평균 ${avgCpu.toFixed(1)}% 최대 ${Math.max(...cpu)}%`,
  );
}
process.exit(stats.joinFailed > 0 ? 1 : 0);
