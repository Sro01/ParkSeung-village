/* global console, process */
// 초기 용량 예산 검사: pnpm build 뒤에 `node scripts/check-budget.mjs`. 초과하면 종료 코드 1.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'apps/client/dist');

const KB = 1024;
const MB = 1024 * 1024;
export const BUDGET = {
  initialJsGzip: 400 * KB,
  initialAssets: 5 * MB,
};

// 첫 샌드박스 입장에 필요한 3D 에셋(dist 기준 경로). 101동 소품은 반전 뒤에만 필요하므로 뺀다.
const INITIAL_ASSETS = [
  'models/seungjil.glb',
  'models/resident-male.glb',
  'models/resident-female.glb',
  'models/props-parkseung.glb',
  'images/seungjil-billboard.webp',
];

if (!existsSync(join(dist, 'index.html'))) {
  console.error('apps/client/dist가 없습니다. 먼저 pnpm build 를 실행하세요.');
  process.exit(1);
}

const fmt = (bytes) => `${(bytes / KB).toFixed(1)} KB`;
const gzipSize = (file) => gzipSync(readFileSync(file), { level: 9 }).length;

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const toFile = (url) => join(dist, url.replace(/^\//, '').replace(/^\.\//, ''));

// index.html이 직접 부르는 스크립트와 modulepreload, 그 청크의 정적 import(재귀)를 초기로 본다
const initial = new Set();
function addChunk(file) {
  if (initial.has(file) || !existsSync(file)) return;
  initial.add(file);
  const src = readFileSync(file, 'utf8');
  // 정적 import/export ... from "./x.js" 만. import("./x.js") 동적 호출은 제외
  for (const m of src.matchAll(
    /(?:^|[;}\s])(?:import|export)\s*(?:[^'"()]*?\sfrom\s*)?["'](\.[^"']+\.js)["']/g,
  )) {
    addChunk(join(dirname(file), m[1]));
  }
}
for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+\.js)"/g)) addChunk(toFile(m[1]));
for (const m of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g))
  addChunk(toFile(m[1]));

const allJs = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.js')) allJs.push(p);
  }
})(dist);

const rows = allJs.map((file) => ({ file, gzip: gzipSize(file), isInitial: initial.has(file) }));
const initialGzip = rows.filter((r) => r.isInitial).reduce((s, r) => s + r.gzip, 0);
const totalGzip = rows.reduce((s, r) => s + r.gzip, 0);
const rel = (p) => p.slice(dist.length + 1);

console.log('JS (gzip)');
for (const r of [...rows].sort((a, b) => b.gzip - a.gzip).slice(0, 8)) {
  console.log(`  ${r.isInitial ? '초기' : '지연'}  ${fmt(r.gzip).padStart(10)}  ${rel(r.file)}`);
}
console.log(`  전체 JS 합계 ${fmt(totalGzip)} (청크 ${rows.length}개)`);

let assetTotal = 0;
let missing = false;
console.log('\n초기 3D 에셋');
for (const a of INITIAL_ASSETS) {
  const p = join(dist, a);
  if (!existsSync(p)) {
    console.log(`  없음  ${a}`);
    missing = true;
    continue;
  }
  const size = statSync(p).size;
  assetTotal += size;
  console.log(`  ${fmt(size).padStart(10)}  ${a}`);
}

console.log('\n참고(예산 밖): 오디오 — BGM은 첫 입력 뒤 스트리밍');
const audioDir = join(dist, 'audio');
if (existsSync(audioDir)) {
  for (const name of readdirSync(audioDir))
    console.log(`  ${fmt(statSync(join(audioDir, name)).size).padStart(10)}  audio/${name}`);
}

const checks = [
  { name: '초기 JS gzip', value: initialGzip, limit: BUDGET.initialJsGzip },
  { name: '초기 3D 에셋', value: assetTotal, limit: BUDGET.initialAssets },
];
console.log('\n항목            측정          예산        결과');
let failed = missing;
for (const c of checks) {
  const ok = c.value <= c.limit;
  if (!ok) failed = true;
  console.log(
    `${c.name.padEnd(14)} ${fmt(c.value).padStart(11)} ${('≤ ' + fmt(c.limit)).padStart(12)}   ${ok ? '통과' : '초과'}`,
  );
}
if (missing) console.log('초기 에셋 파일이 빠져 있어 실패로 처리합니다.');
// three는 3D 화면을 열 때 받는 지연 묶음에만 있어야 한다. __THREE__는 three가 스스로 남기는 전역 이름이라 압축돼도 남는다
for (const r of rows) {
  if (!r.isInitial || !readFileSync(r.file, 'utf8').includes('__THREE__')) continue;
  console.log(`초기 묶음 ${rel(r.file)}에 three가 들어 있어 실패로 처리합니다.`);
  failed = true;
}
process.exit(failed ? 1 : 0);
