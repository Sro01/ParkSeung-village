import {
  PROP_FOOTPRINTS,
  STATUE_RADIUS,
  groundHeight,
  isWalkable,
  type CatMood,
  type ExclusiveInteractionId,
  type InteractionId,
  type MapDef,
  type MapId,
  type MinigameId,
  type PropKind,
  type RoomKind,
  type Vec2,
} from '@psv/shared';
import type { ResidentClip } from './avatars';

/** 주민 몸 반지름(m). 서버는 점으로 검사하므로 이만큼 넉넉히 막으면 서버가 거부할 이동이 없다 */
export const PLAYER_RADIUS = 0.25;
// 한 번에 이보다 길게 옮기지 않는다(얇은 막힌 칸을 건너뛰지 않게)
const MAX_SUBSTEP = 0.2;

/** 몸의 네 모서리가 모두 통행 칸이면 설 수 있다 */
export function canStand(map: MapDef, x: number, z: number): boolean {
  const r = PLAYER_RADIUS;
  return (
    isWalkable(map, { x: x - r, z: z - r }) &&
    isWalkable(map, { x: x + r, z: z - r }) &&
    isWalkable(map, { x: x - r, z: z + r }) &&
    isWalkable(map, { x: x + r, z: z + r })
  );
}

/**
 * 한 프레임 이동. dir은 월드 방향(길이 1을 넘으면 1로 자름), maxSpeed는 m/s.
 * 막히면 x·z를 따로 시도해 벽을 따라 미끄러진다. 결과는 out에 써서 돌려준다(프레임마다 객체를 만들지 않게).
 */
export function stepPlayer(
  map: MapDef,
  from: Vec2,
  dir: Vec2,
  maxSpeed: number,
  dtMs: number,
  out: Vec2,
): Vec2 {
  out.x = from.x;
  out.z = from.z;
  const len = Math.hypot(dir.x, dir.z);
  if (len < 1e-6 || dtMs <= 0) return out;
  const k = Math.min(1, len) / len;
  const dist = maxSpeed * Math.min(1, len) * (dtMs / 1000);
  const steps = Math.max(1, Math.ceil(dist / MAX_SUBSTEP));
  const dx = (dir.x * k * maxSpeed * (dtMs / 1000)) / steps;
  const dz = (dir.z * k * maxSpeed * (dtMs / 1000)) / steps;
  // 서버가 맞춰 준 자리가 몸 반지름만큼 벽에 붙어 있으면 점 검사로 빠져나오게 한다
  const free = canStand(map, out.x, out.z)
    ? (x: number, z: number) => canStand(map, x, z)
    : (x: number, z: number) => isWalkable(map, { x, z });
  for (let i = 0; i < steps; i++) {
    if (free(out.x + dx, out.z + dz)) {
      out.x += dx;
      out.z += dz;
    } else if (dx !== 0 && free(out.x + dx, out.z)) out.x += dx;
    else if (dz !== 0 && free(out.x, out.z + dz)) out.z += dz;
    else break;
  }
  return out;
}

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 바라보는 방향(ry)을 목표 쪽으로 최단 경로로 k만큼 돌린다. 결과는 [-π, π](서버는 ±2π 밖의 move를 버린다) */
export function turnToward(from: number, to: number, k: number): number {
  return wrapAngle(from + wrapAngle(to - from) * k);
}

// 안겨 있거나 무릎·배 위면 같은 자리라 바라볼 방향이 없다
const FACE_MIN_DIST = 0.3;

/** 내 자리에서 씅질이를 바라보는 방향. 몸에 붙어 있으면 null */
export function yawToCat(me: Vec2, cat: Vec2): number | null {
  const dx = cat.x - me.x;
  const dz = cat.z - me.z;
  return Math.hypot(dx, dz) < FACE_MIN_DIST ? null : Math.atan2(dx, dz);
}

/** 미니게임 입구 아치 가운데에서 이 거리 안이면 행동 버튼이 "○○ 시작"이 된다 */
export const ENTRANCE_RADIUS = 2.5;

/** 반경 안에서 가장 가까운 미니게임 입구 */
export function entranceNear(map: MapDef, me: Vec2): MinigameId | null {
  let best: { id: MinigameId; d: number } | null = null;
  for (const e of map.minigameEntrances) {
    const d = Math.hypot(e.at.x - me.x, e.at.z - me.z);
    if (d <= ENTRANCE_RADIUS && (!best || d < best.d)) best = { id: e.minigame, d };
  }
  return best?.id ?? null;
}

/** 포털 바닥 표시 가운데에서 이 거리 안이면 행동 버튼이 "○○로"가 된다 */
export const PORTAL_RADIUS = 2.5;

/** 포털이 열려 있는지: 101동에서는 늘(돌아가는 길), 박승마을은 공개 채널(다 열린 마을)과 반전된 친구 마을 */
export function portalOpen(kind: RoomKind, map: MapId, revealed: boolean): boolean {
  return map === 'dong101' || kind === 'public' || revealed;
}

/** 반경 안의 포털이 가는 맵 */
export function portalNear(map: MapDef, me: Vec2): MapId | null {
  for (const p of map.portals) {
    if (Math.hypot(p.at.x - me.x, p.at.z - me.z) <= PORTAL_RADIUS) return p.to;
  }
  return null;
}

/** 씅질이 석상 곁(북어를 받을 수 있는 거리) */
export function statueNear(map: MapDef, me: Vec2): boolean {
  return (
    map.statue !== null && Math.hypot(map.statue.x - me.x, map.statue.z - me.z) <= STATUE_RADIUS
  );
}

/** 씬이 바뀔 때만 알려 주는 내 주변 상태(행동 버튼·씅질이 메뉴가 이것으로 정해진다) */
export interface SceneStatus {
  /** 반경 안의 미니게임 입구 */
  entrance: MinigameId | null;
  /** 씅질이 석상 곁 */
  statue: boolean;
  /** 반경 안의 열린 포털이 가는 맵 */
  portal: MapId | null;
  /** 씅질이가 상호작용 거리(INTERACT_RANGE) 안 */
  nearCat: boolean;
  /** 씅질이가 나에게 북어를 요구 중 */
  demandedMe: boolean;
  chased: boolean;
  exclusive: '' | ExclusiveInteractionId;
  mood: CatMood;
}

export const EMPTY_STATUS: SceneStatus = {
  entrance: null,
  statue: false,
  portal: null,
  nearCat: false,
  demandedMe: false,
  chased: false,
  exclusive: '',
  mood: 'normal',
};

/** 칸이 하나라도 다르면 false. 칸을 더해도 여기는 고칠 필요가 없다 */
export function sameStatus(a: SceneStatus, b: SceneStatus): boolean {
  let key: keyof SceneStatus;
  for (key in a) if (a[key] !== b[key]) return false;
  return true;
}

/**
 * 상호작용이 받아들여졌을 때 내 캐릭터가 하는 동작. 상호작용 정의에 주민 클립 칸이 없어 여기 한 곳에 둔다
 * (새 상호작용을 더하면 여기가 타입 오류로 알려 준다). 독점(산책·안기)과 무릎·낮잠은 상태가 이어지는 동안 이동 클립(walkWithCat·hold·sit·lie)이 대신한다.
 */
export const INTERACTION_CLIPS: Readonly<Record<InteractionId, ResidentClip | null>> = {
  giveBugeo: 'give',
  giveChuru: 'give',
  pat: 'pat',
  petHead: 'pet',
  scratchChin: 'pet',
  scratchBack: 'pet',
  scratchCrown: 'pet',
  rubLegs: 'pet',
  lapSit: null,
  napTogether: null,
  walk: null,
  hold: null,
};

const WAIL_BASE_MS = 6000;
const WAIL_JITTER_MS = 2000;
const WAIL_FADE_MS = 60_000;
const WAIL_MAX_STRETCH = 1.5;

/** 추격 울음 다음 간격: 처음 6~8초, 60초에 걸쳐 2.5배까지 늘어나 잦아든다(스펙 5.4) */
export function wailIntervalMs(elapsedMs: number, rand: () => number): number {
  const stretch = 1 + (Math.min(elapsedMs, WAIL_FADE_MS) / WAIL_FADE_MS) * WAIL_MAX_STRETCH;
  return (WAIL_BASE_MS + WAIL_JITTER_MS * rand()) * stretch;
}

// ---- 카메라 가림: 소품 발자국 칸마다 막는 높이 띠를 두고 시선 선분을 짚어 본다(메시 레이캐스트보다 훨씬 싸다) ----

/** 아래가 트인 소품은 위쪽 띠만 막는다(아치 가로대, 입구 간판, 정자 지붕) */
const OVERHEAD_BANDS: Partial<Record<PropKind, [number, number]>> = {
  gate_arch: [2.7, 5.6],
  minigame_gate: [2.3, 3.3],
  pavilion: [2.3, 3.7],
};
/** 발자국보다 위가 넓은 소품(수관)은 둘레 한 칸까지 막는다 */
const CANOPY: Partial<Record<PropKind, number>> = { tree: 1.6, pine: 2 };
const IGNORED: ReadonlySet<PropKind> = new Set<PropKind>([
  'sandbox',
  'stairs',
  'fence',
  'flowerbed',
  'planter_blue',
]);
const SAMPLE_STEP = 0.25;
const WALL_GAP = 0.35;
const MIN_CAMERA_DIST = 0.8;
// 화면 위쪽 절반도 가리지 않게 시선 위로 거리에 비례해 넓혀 본다(카메라 바로 위 가로대가 화면을 덮는 것 방지)
const UPWARD_CONE = 0.12;

export interface CameraOccluder {
  /**
   * focus(머리 높이)에서 dir(단위 벡터) 방향으로 카메라를 maxDist만큼 뺄 때, 소품에 가리지 않는 최대 거리.
   * 막히면 부딪히는 곳에서 조금 앞, 최소 0.8m
   */
  clearDistance(
    focus: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    maxDist: number,
  ): number;
}

export function createCameraOccluder(map: MapDef): CameraOccluder {
  const w = map.widthCells;
  const d = map.depthCells;
  const bottom = new Float32Array(w * d).fill(Infinity);
  const top = new Float32Array(w * d).fill(-Infinity);
  const mark = (cx: number, cz: number, lo: number, hi: number) => {
    if (cx < 0 || cz < 0 || cx >= w || cz >= d) return;
    const i = cz * w + cx;
    bottom[i] = Math.min(bottom[i] ?? Infinity, lo);
    top[i] = Math.max(top[i] ?? -Infinity, hi);
  };
  for (const p of map.props) {
    if (IGNORED.has(p.kind)) continue;
    const base = groundHeight(map, p.at);
    const band = OVERHEAD_BANDS[p.kind] ?? [0, PROP_FOOTPRINTS[p.kind].h];
    const lo = base + band[0];
    const hi = base + band[1];
    const canopy = CANOPY[p.kind];
    if (canopy !== undefined) {
      const c = { cx: Math.floor(p.at.x / map.cellSize), cz: Math.floor(p.at.z / map.cellSize) };
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++)
          mark(c.cx + dx, c.cz + dz, dx === 0 && dz === 0 ? lo : base + canopy, hi);
      continue;
    }
    // 발자국 사각형(90도 단위 회전)이 걸치는 칸
    const fp = PROP_FOOTPRINTS[p.kind];
    const sideways = Math.abs(Math.round(p.rotY / (Math.PI / 2))) % 2 === 1;
    const hw = (sideways ? fp.d : fp.w) / 2;
    const hd = (sideways ? fp.w : fp.d) / 2;
    const s = map.cellSize;
    for (
      let cz = Math.floor((p.at.z - hd) / s + 1e-6);
      cz < Math.ceil((p.at.z + hd) / s - 1e-6);
      cz++
    )
      for (
        let cx = Math.floor((p.at.x - hw) / s + 1e-6);
        cx < Math.ceil((p.at.x + hw) / s - 1e-6);
        cx++
      )
        mark(cx, cz, lo, hi);
  }

  return {
    clearDistance(focus, dir, maxDist) {
      for (let t = SAMPLE_STEP; t <= maxDist; t += SAMPLE_STEP) {
        const x = focus.x + dir.x * t;
        const z = focus.z + dir.z * t;
        const cx = Math.floor(x / map.cellSize);
        const cz = Math.floor(z / map.cellSize);
        if (cx < 0 || cz < 0 || cx >= w || cz >= d) continue;
        const i = cz * w + cx;
        const y = focus.y + dir.y * t;
        if (y + t * UPWARD_CONE >= (bottom[i] ?? Infinity) && y <= (top[i] ?? -Infinity))
          return Math.max(MIN_CAMERA_DIST, t - WALL_GAP);
      }
      return maxDist;
    },
  };
}
