/* global console, process, setInterval, clearInterval */
// 서버 부하 측정: 봇이 공개 채널에서 걸어 다니며 문구·이모티콘을 보낸다.
// 실행(저장소 루트에서): pnpm --filter @psv/server exec tsx scripts/load.mjs --url ws://localhost:2580 --bots 20 --seconds 300 [--pid <서버 PID>]
// @psv/shared가 TS 소스라 node 대신 tsx로 돌린다.
import { execFileSync } from 'node:child_process';
import { Client } from '@colyseus/sdk';
import {
  EMOTES,
  MAPS,
  PLAYER_WALK_SPEED,
  PRESET_PHRASES,
  VILLAGE_ROOM,
  isWalkable,
} from '@psv/shared';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const url = arg('url', 'ws://localhost:2580');
const botCount = Number(arg('bots', '20'));
const seconds = Number(arg('seconds', '300'));
const pid = arg('pid', undefined);

const MOVE_HZ = 10;
// 서버가 거리 예산(걷기 속도의 1.25배)으로 거부하지 않게 한참 낮게 걷는다
const SPEED = PLAYER_WALK_SPEED * 0.8;
const mapDef = MAPS.parkseung;
const stats = {
  patches: 0,
  rejected: 0,
  drops: 0,
  leaves: 0,
  joinFailed: 0,
  phrases: 0,
  emotes: 0,
};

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

const pick = (list) => list[Math.floor(Math.random() * list.length)];

async function runBot(index, deadline) {
  const client = new Client(url);
  const room = await client.joinOrCreate(VILLAGE_ROOM, {
    kind: 'public',
    map: 'parkseung',
    playerId: `load-bot-${Date.now()}-${index}`,
    nickname: `봇${index + 1}`,
    gender: index % 2 === 0 ? 'male' : 'female',
    outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
    level: 1,
  });
  room.onStateChange(() => {
    stats.patches++;
  });
  let pos = null;
  // 거부되면 서버가 알려 준 위치에서 다시 걷는다
  room.onMessage('position', (p) => {
    stats.rejected++;
    if (pos) pos = { x: p.x, z: p.z };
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
  const me = room.state.players?.get(room.sessionId);
  pos = { x: me?.x ?? mapDef.spawn.x, z: me?.z ?? mapDef.spawn.z };
  let heading = Math.random() * Math.PI * 2;
  const step = SPEED / MOVE_HZ;
  let lastSocial = Date.now();

  await new Promise((resolve) => {
    const timer = setInterval(() => {
      const now = Date.now();
      if (now >= deadline) {
        clearInterval(timer);
        resolve();
        return;
      }
      // 막히면 방향을 바꿔 다시 고른다. 가끔은 일부러 꺾는다
      if (Math.random() < 0.03) heading += (Math.random() - 0.5) * 1.5;
      let next = null;
      for (let tries = 0; tries < 12; tries++) {
        const cand = { x: pos.x + Math.cos(heading) * step, z: pos.z + Math.sin(heading) * step };
        if (pathClear(pos, cand)) {
          next = cand;
          break;
        }
        heading = Math.random() * Math.PI * 2;
      }
      if (next) {
        pos = next;
        room.send('move', { x: pos.x, z: pos.z, ry: -heading + Math.PI / 2 });
      }
      if (now - lastSocial > 4000 + Math.random() * 6000) {
        lastSocial = now;
        if (Math.random() < 0.5) {
          room.send('phrase', { id: pick(PRESET_PHRASES).id });
          stats.phrases++;
        } else {
          room.send('emote', { id: pick(EMOTES).id });
          stats.emotes++;
        }
      }
    }, 1000 / MOVE_HZ);
  });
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
console.log(`봇 ${botCount}명, ${seconds}초, ${url}`);
take('시작');
const sampler = setInterval(() => take(`${Math.round((Date.now() - startedAt) / 1000)}초`), 10_000);

const results = await Promise.allSettled(
  Array.from({ length: botCount }, (_, i) => runBot(i, deadline)),
);
clearInterval(sampler);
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
if (samples.length > 0) {
  const rss = samples.map((s) => s.rssMb);
  const cpu = samples.map((s) => s.cpu);
  const avgCpu = cpu.reduce((a, b) => a + b, 0) / cpu.length;
  console.log(
    `  서버 RSS 최소 ${Math.min(...rss).toFixed(1)} / 최대 ${Math.max(...rss).toFixed(1)} / 마지막 ${rss[rss.length - 1].toFixed(1)} MB, CPU 평균 ${avgCpu.toFixed(1)}% 최대 ${Math.max(...cpu)}%`,
  );
}
process.exit(stats.joinFailed > 0 ? 1 : 0);
