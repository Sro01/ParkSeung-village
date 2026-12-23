import { describe, expect, it } from 'vitest';
import {
  CHASE_SPEED_FACTOR,
  INTERACTION_IDS,
  MAPS,
  PLAYER_WALK_SPEED,
  STATUE_RADIUS,
  isWalkable,
  type Vec2,
} from '@psv/shared';
import {
  EMPTY_STATUS,
  ENTRANCE_RADIUS,
  INTERACTION_CLIPS,
  canStand,
  createCameraOccluder,
  entranceNear,
  furnitureNear,
  portalNear,
  portalOpen,
  sameStatus,
  statueNear,
  stepPlayer,
  turnToward,
  wailIntervalMs,
  yawToCat,
} from './sandboxRules';

const map = MAPS.parkseung;

function walk(from: Vec2, dir: Vec2, ms: number, speed = PLAYER_WALK_SPEED, frame = 16): Vec2 {
  let p = { ...from };
  for (let t = 0; t < ms; t += frame) p = stepPlayer(map, p, dir, speed, frame, { x: 0, z: 0 });
  return p;
}

describe('stepPlayer', () => {
  it('걷기 속도로 움직인다(1초 = 걷기 속도만큼)', () => {
    const p = walk({ x: 20, z: 20 }, { x: 1, z: 0 }, 1000);
    expect(p.x).toBeCloseTo(20 + PLAYER_WALK_SPEED, 0);
    expect(p.z).toBeCloseTo(20);
  });

  it('대각선 입력도 속도는 같다(길이 1로 자름)', () => {
    const p = walk({ x: 30, z: 20 }, { x: 1, z: 1 }, 500);
    expect(Math.hypot(p.x - 30, p.z - 20)).toBeCloseTo(PLAYER_WALK_SPEED / 2, 0);
  });

  it('쫓기는 중이면 느리다', () => {
    const p = walk({ x: 20, z: 20 }, { x: 1, z: 0 }, 1000, PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR);
    expect(p.x - 20).toBeCloseTo(PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR, 0);
  });

  it('dt 0이나 입력 0이면 그대로', () => {
    expect(stepPlayer(map, { x: 20, z: 20 }, { x: 1, z: 0 }, 4, 0, { x: 0, z: 0 })).toEqual({
      x: 20,
      z: 20,
    });
    expect(stepPlayer(map, { x: 20, z: 20 }, { x: 0, z: 0 }, 4, 16, { x: 0, z: 0 })).toEqual({
      x: 20,
      z: 20,
    });
  });

  it('벽(맵 가장자리)을 뚫지 않는다', () => {
    const p = walk({ x: 2.5, z: 20 }, { x: -1, z: 0 }, 3000);
    expect(p.x).toBeGreaterThanOrEqual(1);
    expect(isWalkable(map, p)).toBe(true);
  });

  it('긴 시간 걸어도 막힌 칸에 들어가지 않는다(집 벽)', () => {
    // 북쪽 첫 집(x 11~17, z 4~10) 쪽으로 정면 돌진
    const p = walk({ x: 14.5, z: 12.5 }, { x: 0, z: -1 }, 3000);
    expect(canStand(map, p.x, p.z)).toBe(true);
    expect(p.z).toBeGreaterThan(10);
  });

  it('벽에 비스듬히 부딪히면 벽을 따라 미끄러진다', () => {
    // 북쪽 가장자리(z=1 아래가 막힘)를 향해 북동으로: z는 멈추고 x는 계속 간다
    const from = { x: 40.5, z: 1.6 };
    const p = walk(from, { x: 0.7071, z: -0.7071 }, 1000);
    expect(p.z).toBeGreaterThanOrEqual(1);
    expect(p.x - from.x).toBeGreaterThan(2);
  });
});

describe('entranceNear', () => {
  it('입구 반경 안이면 그 미니게임', () => {
    expect(entranceNear(map, { x: 95, z: 33 })).toBe('patChallenge');
    expect(entranceNear(map, { x: 90, z: 32.4 })).toBe('findSeungjil');
    expect(entranceNear(map, { x: 85, z: 32.4 })).toBe('flee366');
  });

  it('입구에서 멀면 없음', () => {
    expect(entranceNear(map, { x: 50, z: 20 })).toBeNull();
    expect(entranceNear(map, { x: 95, z: 33.5 - ENTRANCE_RADIUS - 0.1 })).toBeNull();
    expect(entranceNear(MAPS.dong101, { x: 24, z: 58 })).toBeNull();
  });
});

describe('yawToCat', () => {
  it('+Z가 0, +X가 π/2. 안겨 있거나 무릎 위면 방향이 없다', () => {
    expect(yawToCat({ x: 1, z: 1 }, { x: 1, z: 3 })).toBeCloseTo(0);
    expect(yawToCat({ x: 1, z: 1 }, { x: 3, z: 1 })).toBeCloseTo(Math.PI / 2);
    expect(yawToCat({ x: 1, z: 1 }, { x: 1, z: 1 })).toBeNull();
  });
});

describe('INTERACTION_CLIPS', () => {
  it('모든 상호작용에 주민 동작이 정해져 있다(독점은 이동 클립이 대신해 null)', () => {
    for (const id of INTERACTION_IDS) expect(id in INTERACTION_CLIPS).toBe(true);
    expect(INTERACTION_CLIPS.giveBugeo).toBe('give');
    expect(INTERACTION_CLIPS.pat).toBe('pat');
    expect(INTERACTION_CLIPS.walk).toBeNull();
  });
});

describe('wailIntervalMs', () => {
  it('처음엔 6~8초', () => {
    expect(wailIntervalMs(0, () => 0)).toBe(6000);
    expect(wailIntervalMs(0, () => 0.999)).toBeLessThanOrEqual(8000);
  });

  it('60초에 걸쳐 간격이 늘어 잦아든다', () => {
    const r = () => 0.5;
    expect(wailIntervalMs(30_000, r)).toBeGreaterThan(wailIntervalMs(0, r));
    expect(wailIntervalMs(60_000, r)).toBeGreaterThan(wailIntervalMs(30_000, r));
    expect(wailIntervalMs(120_000, r)).toBe(wailIntervalMs(60_000, r));
  });
});

describe('createCameraOccluder', () => {
  const occ = createCameraOccluder(map);

  it('트인 도로에서는 원하는 거리 그대로', () => {
    // 도로 가운데에서 서쪽(뒤)으로 6m
    expect(occ.clearDistance({ x: 40, y: 1.3, z: 20 }, { x: -1, y: 0.3, z: 0 }, 6)).toBeCloseTo(6);
  });

  it('반투명해지는 집·나무·아치·전광판은 카메라를 당기지 않는다', () => {
    const north = { x: 0, y: 0.3, z: -0.95 };
    expect(occ.clearDistance({ x: 14.5, y: 1.3, z: 12.4 }, north, 6)).toBe(6);
    expect(occ.clearDistance({ x: 12.5, y: 1.3, z: 16.5 }, north, 6)).toBe(6);
    const west = { x: -0.95, y: 0.31, z: 0 };
    expect(occ.clearDistance({ x: 10.5, y: 1.3, z: 21 }, west, 6.5)).toBe(6.5);
    expect(occ.clearDistance({ x: 97, y: 1.3, z: 20 }, west, 6.5)).toBe(6.5);
  });

  it('반투명해지지 않는 소품 앞에서는 당긴다', () => {
    // 가로등(20.5, 15.5) 남쪽에서 북쪽으로 카메라를 뺀다
    const lamp = occ.clearDistance({ x: 20.5, y: 1.3, z: 18 }, { x: 0, y: 0.3, z: -0.95 }, 6);
    expect(lamp).toBeLessThan(2.5);
    expect(lamp).toBeGreaterThanOrEqual(0.8);
    // 101동 기둥(18.5, 50.5) 동쪽에서 서쪽으로
    const dong101 = createCameraOccluder(MAPS.dong101);
    const pillar = dong101.clearDistance({ x: 21, y: 1.3, z: 50.5 }, { x: -0.95, y: 0.3, z: 0 }, 6);
    expect(pillar).toBeLessThan(2.5);
  });
});

describe('turnToward', () => {
  it('목표 방향으로 돌고 k = 1이면 도착한다', () => {
    expect(turnToward(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(turnToward(0, 1, 1)).toBeCloseTo(1);
  });

  it('최단 방향으로 돈다(π 경계를 넘어)', () => {
    const r = turnToward(3, -3, 1);
    expect(Math.cos(r)).toBeCloseTo(Math.cos(-3));
    expect(Math.sin(r)).toBeCloseTo(Math.sin(-3));
  });

  it('한쪽으로 계속 돌아도 [-π, π]를 벗어나지 않는다(서버가 ±2π 밖의 move를 버린다)', () => {
    let ry = 0;
    for (let i = 0; i < 400; i++) {
      ry = turnToward(ry, ry + 1, 0.9);
      expect(Math.abs(ry)).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});

describe('포털', () => {
  it('공개 채널은 늘 열려 있고, 친구 마을은 반전됐을 때만 박승마을 포털이 열린다. 101동에서는 늘 열린다', () => {
    expect(portalOpen('friend', 'parkseung', true)).toBe(true);
    expect(portalOpen('friend', 'parkseung', false)).toBe(false);
    expect(portalOpen('public', 'parkseung', false)).toBe(true);
    expect(portalOpen('public', 'dong101', false)).toBe(true);
    expect(portalOpen('friend', 'dong101', true)).toBe(true);
    expect(portalOpen('friend', 'myroom', false)).toBe(true);
  });

  it('포털 반경 안이면 그 포털이 가는 맵', () => {
    expect(portalNear(MAPS.parkseung, { x: 2.5, z: 20 })).toBe('dong101');
    expect(portalNear(MAPS.parkseung, { x: 9.5, z: 21.5 })).toBeNull();
    expect(portalNear(MAPS.dong101, { x: 3.5, z: 59 })).toBe('parkseung');
  });

  it('포털에 정한 반경이 있으면 그 거리까지만(마이룸 문)', () => {
    const door = MAPS.myroom.portals[0];
    if (!door) throw new Error('마이룸 문이 없다');
    const r = door.radius ?? 0;
    expect(portalNear(MAPS.myroom, { x: 6, z: door.at.z - r + 0.05 })).toBe('dong101');
    expect(portalNear(MAPS.myroom, { x: 6, z: door.at.z - r - 0.05 })).toBeNull();
  });
});

describe('statueNear', () => {
  it('석상 반경 안만 참이고, 석상 없는 맵은 늘 거짓', () => {
    const statue = MAPS.parkseung.statue;
    expect(statue).not.toBeNull();
    if (!statue) return;
    const south = (d: number) => ({ x: statue.x, z: statue.z + d });
    expect(statueNear(MAPS.parkseung, south(STATUE_RADIUS - 0.1))).toBe(true);
    expect(statueNear(MAPS.parkseung, south(STATUE_RADIUS + 0.1))).toBe(false);
    expect(statueNear(MAPS.dong101, MAPS.dong101.spawn)).toBe(false);
  });
});

describe('sameStatus', () => {
  it('모든 칸이 같으면 true, 한 칸이라도 다르면 false', () => {
    expect(sameStatus(EMPTY_STATUS, { ...EMPTY_STATUS })).toBe(true);
    expect(sameStatus(EMPTY_STATUS, { ...EMPTY_STATUS, chased: true })).toBe(false);
    expect(sameStatus(EMPTY_STATUS, { ...EMPTY_STATUS, exclusive: 'hold' })).toBe(false);
    expect(sameStatus(EMPTY_STATUS, { ...EMPTY_STATUS, entrance: 'flee366' })).toBe(false);
  });
});

describe('furnitureNear', () => {
  const layout = [
    { id: 'furn_chair', x: 2, z: 2, rot: 0 },
    { id: 'furn_lamp', x: 4, z: 2, rot: 0 },
  ] as const;
  const none = new Set<string>();

  it('자리와 스위치가 함께 닿으면 가까운 쪽 하나만', () => {
    expect(furnitureNear(layout, { x: 3.2, z: 3.2 }, none, null, none)).toMatchObject({
      seat: 'furn_chair:0',
      light: null,
    });
    expect(
      furnitureNear(layout, { x: 3.8, z: 3.2 }, none, null, new Set(['furn_lamp'])),
    ).toMatchObject({ seat: null, light: 'furn_lamp', lightOn: false });
  });

  it('남이 앉았거나 씅질이가 올라간 자리는 빼고 스위치를 준다', () => {
    const me = { x: 3.2, z: 3.2 };
    const lamp = { seat: null, light: 'furn_lamp', lightOn: true };
    expect(furnitureNear(layout, me, new Set(['furn_chair:0']), null, none)).toMatchObject(lamp);
    expect(furnitureNear(layout, me, none, { x: 2.5, z: 2.5 }, none)).toMatchObject(lamp);
  });
});
