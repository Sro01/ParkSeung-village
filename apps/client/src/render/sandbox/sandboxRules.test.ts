import {
  bumpGlide,
  createGlide,
  createHomeMaps,
  guestSpots,
  homeSeats,
  mapSeats,
  seatsBlockedByCat,
  stepGlide,
} from '@psv/game-core';
import { describe, expect, it } from 'vitest';
import {
  CHASE_SPEED_FACTOR,
  ENTRANCE_RADIUS,
  HOUSE_RADIUS,
  INTERACTION_IDS,
  INTERACT_RANGE,
  INTERACT_RANGE_SLACK,
  MAPS,
  type MapDef,
  PLAYER_WALK_SPEED,
  STATUE_RADIUS,
  isWalkable,
  type Vec2,
} from '@psv/shared';
import {
  EMPTY_STATUS,
  INTERACTION_CLIPS,
  canStand,
  catInReach,
  createCatPresence,
  entranceNear,
  floatsNear,
  houseNear,
  jumpUse,
  moveBody,
  openPortals,
  placesNear,
  portalNear,
  sameStatus,
  statueNear,
  stepPlayer,
  turnToward,
  wailIntervalMs,
  yawToward,
  type SceneStatus,
  type ThingSpot,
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

describe('빙판에서 부딪히기', () => {
  /** 씬이 프레임마다 하는 순서로 빙판을 달린다 */
  function slide(from: Vec2, dir: Vec2, ms: number, frame = 16) {
    const glide = createGlide();
    const path = [from];
    for (let t = 0; t < ms; t += frame) {
      const at = path.at(-1)!;
      const step = stepGlide(glide, dir, 7.5, true, frame, { x: 0, z: 0 });
      const next = moveBody(map, at, step, { x: 0, z: 0 });
      bumpGlide(glide, step, next.x - at.x, next.z - at.z);
      path.push(next);
    }
    return path;
  }

  it('비스듬히 부딪히면 떨지 않고 벽을 따라 계속 빨라진다', () => {
    const from = { x: 30.5, z: 2.6 };
    const path = slide(from, { x: 0.7071, z: -0.7071 }, 1500);
    path.slice(1).forEach((p, i) => {
      expect(canStand(map, p.x, p.z)).toBe(true);
      expect(p.z).toBeLessThanOrEqual(path[i]!.z);
      expect(p.x).toBeGreaterThan(path[i]!.x);
    });
    const end = path.at(-1)!;
    expect(end.z).toBeLessThan(1.3);
    // 벽에 닿지 않은 쪽 속도는 벽이 없을 때와 같다
    expect(end.x).toBeCloseTo(
      slide({ x: 30.5, z: 20 }, { x: 0.7071, z: 0.7071 }, 1500).at(-1)!.x,
      3,
    );
  });

  it('정면으로 부딪히면 그 자리에 서 있는다', () => {
    const last = slide({ x: 14.5, z: 13.5 }, { x: 0, z: -1 }, 3000)
      .slice(-60)
      .map((p) => p.z);
    expect(last.at(-1)).toBeGreaterThan(10);
    expect(Math.max(...last) - Math.min(...last)).toBeLessThan(0.01);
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

describe('yawToward', () => {
  it('+Z가 0, +X가 π/2. 안겨 있거나 무릎 위면 방향이 없다', () => {
    expect(yawToward({ x: 1, z: 1 }, { x: 1, z: 3 })).toBeCloseTo(0);
    expect(yawToward({ x: 1, z: 1 }, { x: 3, z: 1 })).toBeCloseTo(Math.PI / 2);
    expect(yawToward({ x: 1, z: 1 }, { x: 1, z: 1 })).toBeNull();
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
  const { parkseung, dong101, myroom, xmas } = MAPS;

  it('101동 포털은 공개 채널과 반전된 친구 마을에서만, 다른 맵의 돌아가는 길은 늘 열린다', () => {
    expect(openPortals(parkseung, 'friend', true, false)).toEqual(['dong101']);
    expect(openPortals(parkseung, 'friend', false, false)).toEqual([]);
    expect(openPortals(parkseung, 'public', false, false)).toEqual(['dong101']);
    expect(openPortals(dong101, 'public', false, false)).toEqual(['parkseung']);
    expect(openPortals(dong101, 'friend', true, false)).toEqual(['parkseung']);
    expect(openPortals(myroom, 'friend', false, false)).toEqual(['parkseung']);
    expect(openPortals(xmas, 'friend', false, false)).toEqual(['parkseung']);
  });

  it('이벤트 포털은 반전과 상관없이 이벤트 동안에만 열린다', () => {
    expect(openPortals(parkseung, 'friend', false, true)).toEqual(['xmas']);
    expect(openPortals(parkseung, 'friend', true, true)).toEqual(['dong101', 'xmas']);
    expect(openPortals(parkseung, 'public', false, true)).toEqual(['dong101', 'xmas']);
  });

  it('닫힌 포털은 곁에 서도 버튼이 없다', () => {
    const event = parkseung.portals.find((p) => p.event)!;
    expect(portalNear(parkseung, event.at, ['dong101'])).toBeNull();
    expect(portalNear(parkseung, event.at, ['dong101', 'xmas'])).toBe('xmas');
  });

  it('포털 반경 안이면 그 포털이 가는 맵', () => {
    expect(portalNear(MAPS.parkseung, { x: 2.5, z: 20 }, ['dong101'])).toBe('dong101');
    expect(portalNear(MAPS.parkseung, { x: 9.5, z: 21.5 }, ['dong101'])).toBeNull();
    expect(portalNear(MAPS.dong101, { x: 3.5, z: 59 }, ['parkseung'])).toBe('parkseung');
  });

  it('포털에 정한 반경이 있으면 그 거리까지만(마이룸 문)', () => {
    const door = MAPS.myroom.portals[0];
    if (!door) throw new Error('마이룸 문이 없다');
    const r = door.radius ?? 0;
    expect(portalNear(MAPS.myroom, { x: 6, z: door.at.z - r + 0.05 }, ['parkseung'])).toBe(
      'parkseung',
    );
    expect(portalNear(MAPS.myroom, { x: 6, z: door.at.z - r - 0.05 }, ['parkseung'])).toBeNull();
  });
});

describe('houseNear', () => {
  it('문 앞 2.5m 안이면 그 집의 번호. 집이 없는 맵은 늘 null', () => {
    const { houses } = MAPS.parkseung;
    houses.forEach(({ door }, i) => {
      expect(houseNear(MAPS.parkseung, door)).toBe(i);
      expect(houseNear(MAPS.parkseung, { x: door.x + HOUSE_RADIUS - 0.05, z: door.z })).toBe(i);
      expect(houseNear(MAPS.parkseung, { x: door.x + HOUSE_RADIUS + 0.05, z: door.z })).toBeNull();
    });
    expect(houseNear(MAPS.dong101, houses[0]!.door)).toBeNull();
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

describe('placesNear', () => {
  const top = { x: 1, y: 2, z: 3 };
  const keys = (map: MapDef, patch: Partial<SceneStatus>) =>
    placesNear(map, { ...EMPTY_STATUS, ...patch }, () => top).map((f) => f.kind);
  const { xmas, parkseung } = MAPS;

  it('곁의 장소를 모두, 포털 > 눈사람 > 간식 순으로 띄운다', () => {
    expect(keys(xmas, {})).toEqual([]);
    expect(keys(xmas, { treatSpot: 'cocoa', snowman: 's1', portal: 'parkseung' })).toEqual([
      'portal',
      'snowman',
      'treat',
    ]);
    expect(keys(parkseung, { house: 3 })).toEqual(['house']);
    expect(keys(parkseung, { statue: true })).toEqual(['statue']);
    expect(keys(parkseung, { entrance: 'flee366' })).toEqual(['minigame']);
  });

  it('앉아 있으면 간식만 받을 수 있고 다른 곳은 일어나야 나온다', () => {
    const near = { house: 3, portal: 'dong101', statue: true, entrance: 'flee366' } as const;
    expect(keys(parkseung, { ...near, seated: true })).toEqual([]);
    expect(keys(xmas, { treatSpot: 'marshmallow', seated: true })).toEqual(['treat']);
  });

  it('간식은 손이 비어 있을 때만 받는다', () => {
    for (const patch of [{ treat: 'cocoa' }, { chased: true }, { exclusive: 'hold' }] as const)
      expect(keys(xmas, { treatSpot: 'marshmallow', ...patch })).toEqual([]);
  });

  it('버튼은 그 장소 위에 선다', () => {
    const [house] = placesNear(parkseung, { ...EMPTY_STATUS, house: 3 }, () => null);
    const { sign } = parkseung.houses[3]!;
    expect(house).toMatchObject({ target: 3, x: sign.x, z: sign.z });
    expect(house?.y).toBeGreaterThan(sign.y);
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

describe('씅질이 버튼', () => {
  const yes = () => true;
  const no = () => false;

  it('손이 닿는 거리의 경계에서 떨리지 않고, 서버가 받아 주는 거리 안에서만 닿는다', () => {
    expect(catInReach(INTERACT_RANGE, false)).toBe(true);
    expect(catInReach(INTERACT_RANGE + 0.1, false)).toBe(false);
    expect(catInReach(INTERACT_RANGE + 0.1, true)).toBe(true);
    expect(catInReach(INTERACT_RANGE + INTERACT_RANGE_SLACK, true)).toBe(false);
  });

  it('3m 안에서 보여야 뜨고, 4m를 넘으면 바로 사라진다', () => {
    const cat = createCatPresence();
    expect(cat.update(100, false, 3.1, yes)).toBe(false);
    expect(cat.update(100, false, 2.9, no)).toBe(false);
    expect(cat.update(100, false, 2.9, yes)).toBe(true);
    expect(cat.update(100, false, 3.9, yes)).toBe(true);
    expect(cat.update(100, false, 4.1, yes)).toBe(false);
    expect(cat.update(100, false, 3.9, yes)).toBe(false);
  });

  it('잠깐 가리는 것은 넘기고, 이어서 안 보여야 사라진다', () => {
    const cat = createCatPresence();
    cat.update(100, false, 2, yes);
    for (const sees of [no, no, no, yes, no, no, no])
      expect(cat.update(100, false, 2, sees)).toBe(true);
    expect(cat.update(100, false, 2, no)).toBe(false);
    expect(cat.update(100, false, 2, no)).toBe(false);
    expect(cat.update(100, false, 2, yes)).toBe(true);
  });

  it('데리고 있는 동안에는 멀고 가려도 떠 있고, 끝나면 보통 규칙으로 돌아간다', () => {
    const cat = createCatPresence();
    for (let i = 0; i < 10; i++) expect(cat.update(100, true, 20, no)).toBe(true);
    expect(cat.update(100, false, 20, no)).toBe(false);
  });
});

describe('floatsNear', () => {
  const layout = [
    { id: 'furn_bed', x: 1, z: 1, rot: 0 },
    { id: 'furn_lamp', x: 4, z: 2, rot: 0 },
    { id: 'furn_chair', x: 4, z: 4, rot: 0 },
  ] as const;
  const seats = homeSeats(layout);
  const none = new Set<string>();
  const at = (
    me: Vec2,
    taken: ReadonlySet<string> = none,
    prev: readonly ThingSpot[] = [],
    off: ReadonlySet<string> = none,
  ) => floatsNear(seats, layout, me, taken, off, prev);
  const targets = (floats: readonly ThingSpot[]) => floats.map((f) => f.target);
  const bed = (i: number) => {
    const seat = seats.find((s) => s.key === `furn_bed:${i}`);
    if (!seat) throw new Error('침대 자리가 없다');
    return seat;
  };
  const beside = { x: 3.4, z: bed(1).z };

  it('가까운 물건 둘까지, 가까운 순으로 띄운다', () => {
    const near = at({ x: 4.5, z: 3.5 });
    expect(near).toHaveLength(2);
    expect(near.map((f) => f.key).sort()).toEqual(['furn_chair', 'furn_lamp']);
    expect(at({ x: 9, z: 9 })).toEqual([]);
  });

  it('침대 한쪽을 못 쓰면 같은 침대의 다른 쪽에 눕기를 띄운다', () => {
    expect(at(beside)[0]).toMatchObject({ key: 'furn_bed', kind: 'lie', target: 'furn_bed:1' });
    const other = at({ x: 2.4, z: bed(1).z }, new Set(['furn_bed:1']));
    expect(other.find((f) => f.key === 'furn_bed')).toMatchObject({ target: 'furn_bed:0' });
    expect(targets(at(beside, new Set(['furn_bed:0', 'furn_bed:1'])))).not.toContain('furn_bed:0');
  });

  it('두 자리 사이를 걸어도 조금 더 가깝다고 바로 바뀌지 않는다', () => {
    const mid = (bed(0).x + bed(1).x) / 2;
    const p = (dx: number) => ({ x: mid + dx, z: bed(0).z + 0.4 });
    const first = at(p(0.02));
    expect(targets(first)).toContain('furn_bed:1');
    expect(targets(at(p(-0.02), none, first))).toContain('furn_bed:1');
    expect(targets(at(p(-0.6), none, first))).toContain('furn_bed:0');
    // 앉을 수 없게 된 자리는 붙들지 않는다
    expect(targets(at(p(0.02), new Set(['furn_bed:1']), first))).toContain('furn_bed:0');
  });

  it('손이 닿는 거리 끝에서는 조금 더 다가가야 뜨고, 떠 있던 것은 끝까지 남는다', () => {
    const chair = homeSeats([{ id: 'furn_chair', x: 4, z: 4, rot: 0 }]);
    const near = (fromEdge: number, prev: readonly ThingSpot[]) =>
      floatsNear(chair, [], { x: 5 + fromEdge, z: 4.5 }, none, none, prev);
    expect(near(1.1, [])).toEqual([]);
    const shown = near(1, []);
    expect(shown).toHaveLength(1);
    expect(near(1.1, shown)).toHaveLength(1);
    expect(near(1.3, shown)).toEqual([]);
  });

  it('씅질이가 침대 어디에 누워 있든, 둘레 어느 쪽에서 다가가도 남은 자리가 뜬다', () => {
    for (const rot of [0, 1, 2, 3] as const) {
      const alone = [{ id: 'furn_bed', x: 5, z: 4, rot }] as const;
      const { walk } = createHomeMaps(alone);
      const w = rot % 2 ? 3 : 2;
      const d = rot % 2 ? 2 : 3;
      for (const cat of guestSpots(alone, none)) {
        const taken = seatsBlockedByCat(alone, cat.at);
        let checked = 0;
        for (let x = 4.1; x < 6 + w; x += 0.1)
          for (let z = 3.1; z < 5 + d; z += 0.1) {
            const gap = Math.hypot(Math.max(5 - x, 0, x - 5 - w), Math.max(4 - z, 0, z - 4 - d));
            if (gap > 1 || !canStand(walk, x, z)) continue;
            checked++;
            const [float] = floatsNear(homeSeats(alone), alone, { x, z }, taken, none, []);
            expect(float, `회전 ${rot} ${cat.key} ${x},${z}`).toMatchObject({ kind: 'lie' });
            expect(taken.has(float?.target ?? '')).toBe(false);
          }
        expect(checked).toBeGreaterThan(300);
      }
    }
  });

  it('켜 둔 것은 끄기, 꺼 둔 것은 켜기', () => {
    const me = { x: 4.5, z: 3.5 };
    const kind = (off: ReadonlySet<string>) =>
      at(me, none, [], off).find((f) => f.key === 'furn_lamp')?.kind;
    expect(kind(none)).toBe('switchOff');
    expect(kind(new Set(['furn_lamp']))).toBe('switchOn');
  });

  it('101동 그네는 남이 탄 쪽을 빼고 그네 타기로 띄운다', () => {
    const all = mapSeats(MAPS.dong101);
    const swing = all.filter((s) => s.pose === 'swing');
    const [a, b] = swing;
    if (!a || !b) throw new Error('그네가 없다');
    const me = { x: 9, z: 24.5 };
    expect(floatsNear(all, [], me, new Set([a.key]), none, [])).toMatchObject([
      { key: a.owner, kind: 'swing', target: b.key },
    ]);
  });
});

it('점프 누름: 앉아 있으면 손에 든 것과 상관없이 일어나고, 아무것도 못 하는 때는 받지 않는다', () => {
  const idle = { still: false, seated: false, cannotHop: false };
  expect(jumpUse(idle)).toBe('hop');
  expect(jumpUse({ ...idle, cannotHop: true })).toBeNull();
  expect(jumpUse({ ...idle, seated: true })).toBe('stand');
  expect(jumpUse({ ...idle, seated: true, cannotHop: true })).toBe('stand');
  expect(jumpUse({ ...idle, seated: true, still: true })).toBeNull();
});
