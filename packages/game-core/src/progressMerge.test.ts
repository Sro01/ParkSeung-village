import { describe, expect, test } from 'vitest';
import { createProgress, HOUSE_ITEM_ID } from '@psv/shared';
import type { PlayerProgress } from '@psv/shared';
import { absorbServerProgress, mergeBackup, mergeProgress } from './progressMerge';

const base = (over: Partial<PlayerProgress> = {}): PlayerProgress => ({
  ...createProgress('p', '주민', 'male', 0),
  ...over,
});

const local = base({
  playerId: 'local-id',
  nickname: '로컬',
  gender: 'female',
  outfit: { top: 'top_short_white', bottom: 'bottom_skirt_pink', hat: 'hat_straw' },
  bugeo: 12,
  churu: 1,
  affinityPoints: 40,
  affinityDay: { dayKey: '2026-12-16', gained: 20, perInteraction: { pat: 3, giveBugeo: 1 } },
  biteMarks: ['leftArm', 'neck'],
  ownedItems: ['top_basic', 'bottom_basic', 'top_short_white'],
  villageCodes: ['AAAAAA'],
  revealSeen: [],
  bestScores: { patChallenge: 150, findSeungjil: 40 },
  updatedAt: 2_000,
});

const remote = base({
  playerId: 'remote-id',
  nickname: '원격',
  gender: 'male',
  bugeo: 5,
  churu: 4,
  affinityPoints: 90,
  affinityDay: { dayKey: '2026-12-16', gained: 35, perInteraction: { pat: 1, walk: 1 } },
  biteMarks: ['neck', 'rightLeg'],
  ownedItems: ['top_basic', 'bottom_basic', 'hat_cap_red'],
  villageCodes: ['BBBBBB', 'AAAAAA'],
  revealSeen: ['BBBBBB'],
  bestScores: { patChallenge: 120, findSeungjil: 25.5, flee366: 400 },
  updatedAt: 1_000,
});

const clone = (p: PlayerProgress): PlayerProgress =>
  JSON.parse(JSON.stringify(p)) as PlayerProgress;

const sorted = (xs: readonly string[]): string[] => [...xs].sort();

describe('mergeProgress', () => {
  test('진행 병합: 큰 값·합집합·더 좋은 기록', () => {
    const m = mergeProgress(local, remote);
    expect(m.playerId).toBe('remote-id');
    expect(m.version).toBe(1);
    expect([m.bugeo, m.churu, m.affinityPoints]).toEqual([12, 4, 90]);
    expect(m.biteMarks).toEqual(['leftArm', 'neck', 'rightLeg']);
    expect(m.ownedItems).toEqual(['top_basic', 'bottom_basic', 'top_short_white', 'hat_cap_red']);
    expect(m.villageCodes).toEqual(['AAAAAA', 'BBBBBB']);
    expect(m.revealSeen).toEqual(['BBBBBB']);
    // findSeungjil은 낮을수록 좋다. flee366은 한쪽에만 있다.
    expect(m.bestScores).toEqual({ patChallenge: 150, findSeungjil: 25.5, flee366: 400 });
    expect(m.updatedAt).toBe(2_000);
  });

  test('외형·닉네임·성별은 updatedAt이 최신인 쪽', () => {
    const m = mergeProgress(local, remote);
    expect([m.nickname, m.gender]).toEqual(['로컬', 'female']);
    expect(m.outfit).toEqual(local.outfit);
    const n = mergeProgress({ ...local, updatedAt: 500 }, remote);
    expect([n.nickname, n.gender]).toEqual(['원격', 'male']);
    expect(n.outfit).toEqual(remote.outfit);
    expect(n.updatedAt).toBe(1_000);
  });

  test('같은 날 하루 기록은 획득량·횟수 각각 큰 값(상한 우회 불가)', () => {
    const m = mergeProgress(local, remote);
    expect(m.affinityDay).toEqual({
      dayKey: '2026-12-16',
      gained: 35,
      perInteraction: { pat: 3, giveBugeo: 1, walk: 1 },
    });
  });

  test('다른 날 하루 기록은 더 최근 날짜 쪽, 빈 dayKey는 가장 오래됨', () => {
    const older = {
      ...local,
      affinityDay: { dayKey: '2026-12-15', gained: 60, perInteraction: { pat: 5 } },
    };
    expect(mergeProgress(older, remote).affinityDay).toEqual(remote.affinityDay);
    expect(mergeProgress(remote, older).affinityDay).toEqual(remote.affinityDay);
    const fresh = { ...local, affinityDay: { dayKey: '', gained: 0, perInteraction: {} } };
    expect(mergeProgress(remote, fresh).affinityDay).toEqual(remote.affinityDay);
  });

  test('교환 가능한 필드는 순서를 바꿔도 같음', () => {
    const a = mergeProgress(local, remote);
    const b = mergeProgress(remote, local);
    expect([b.bugeo, b.churu, b.affinityPoints, b.updatedAt]).toEqual([
      a.bugeo,
      a.churu,
      a.affinityPoints,
      a.updatedAt,
    ]);
    for (const key of ['biteMarks', 'ownedItems', 'villageCodes', 'revealSeen'] as const) {
      expect(sorted(b[key])).toEqual(sorted(a[key]));
    }
    expect(b.bestScores).toEqual(a.bestScores);
    expect(b.affinityDay).toEqual(a.affinityDay);
    // 외형은 updatedAt 기준이라 방향과 무관하게 최신 쪽
    expect([b.nickname, b.gender, b.outfit]).toEqual([a.nickname, a.gender, a.outfit]);
  });

  test('기록이 양쪽에 없으면 빈 채로, 같은 진행을 합치면 그대로', () => {
    const empty = base({ playerId: 'x' });
    expect(mergeProgress(empty, empty).bestScores).toEqual({});
    expect(mergeProgress(remote, remote)).toEqual(remote);
  });

  test('입력을 바꾸지 않고 배열·객체를 공유하지 않음', () => {
    const l = clone(local);
    const r = clone(remote);
    const m = mergeProgress(l, r);
    expect(l).toEqual(local);
    expect(r).toEqual(remote);
    m.biteMarks.push('rightArm');
    m.outfit.top = 'changed';
    m.bestScores.patChallenge = 0;
    m.affinityDay.perInteraction.pat = 99;
    expect(l).toEqual(local);
    expect(r).toEqual(remote);
  });
});

describe('affinityBonusLevel 병합', () => {
  const a = base({ affinityBonusLevel: 2, updatedAt: 100 });
  const b = base({ affinityBonusLevel: 4, updatedAt: 50 });

  test('mergeProgress·mergeBackup은 큰 값(updatedAt과 무관)', () => {
    expect(mergeProgress(a, b).affinityBonusLevel).toBe(4);
    expect(mergeProgress(b, a).affinityBonusLevel).toBe(4);
    expect(mergeBackup(a, b).affinityBonusLevel).toBe(4);
    expect(mergeBackup(b, a).affinityBonusLevel).toBe(4);
  });

  test('absorbServerProgress는 서버가 더 크면 받고, 같으면 그대로 둔다', () => {
    const server = { ...a, affinityBonusLevel: 5 };
    expect(absorbServerProgress(a, server).affinityBonusLevel).toBe(5);
    expect(absorbServerProgress(b, a).affinityBonusLevel).toBe(4);
    expect(absorbServerProgress(a, a)).toBe(a);
  });
});

describe('mergeBackup (서버 백업 저장)', () => {
  const stored = base({
    playerId: 'p',
    nickname: '서버',
    bugeo: 20,
    churu: 4,
    affinityPoints: 300,
    affinityDay: { dayKey: '2026-12-16', gained: 30, perInteraction: { pat: 5 } },
    biteMarks: ['neck'],
    ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
    villageCodes: ['AAAAAA'],
    revealSeen: ['AAAAAA'],
    bestScores: { patChallenge: 200, findSeungjil: 30 },
    updatedAt: 5_000,
  });

  test('새 백업이면 소모성 값·외형·닉네임·하루 기록은 새 쪽, 모은 것은 큰 값·합집합', () => {
    const incoming = base({
      playerId: 'p',
      nickname: '새폰',
      bugeo: 2,
      churu: 0,
      affinityPoints: 100,
      affinityDay: { dayKey: '2026-12-17', gained: 3, perInteraction: { pat: 1 } },
      biteMarks: ['leftArm'],
      ownedItems: ['top_basic', 'bottom_basic', 'top_short_white'],
      villageCodes: ['BBBBBB'],
      revealSeen: [],
      bestScores: { patChallenge: 150, findSeungjil: 20, flee366: 9 },
      updatedAt: 6_000,
    });
    const m = mergeBackup(stored, incoming);
    expect(m).toMatchObject({
      playerId: 'p',
      nickname: '새폰',
      bugeo: 2,
      churu: 0,
      affinityPoints: 300,
      affinityDay: { dayKey: '2026-12-17', gained: 3, perInteraction: { pat: 1 } },
      updatedAt: 6_000,
    });
    expect(new Set(m.biteMarks)).toEqual(new Set(['neck', 'leftArm']));
    expect(new Set(m.ownedItems)).toEqual(
      new Set(['top_basic', 'bottom_basic', 'hat_straw', 'top_short_white']),
    );
    expect(new Set(m.villageCodes)).toEqual(new Set(['AAAAAA', 'BBBBBB']));
    expect(m.revealSeen).toEqual(['AAAAAA']);
    expect(m.bestScores).toEqual({ patChallenge: 200, findSeungjil: 20, flee366: 9 });
  });

  test('옛 백업(updatedAt이 이전)도 모은 것은 반영하지만 소모성 값은 서버 것 그대로', () => {
    const old = base({
      playerId: 'p',
      nickname: '옛폰',
      bugeo: 99,
      affinityPoints: 400,
      biteMarks: ['rightLeg'],
      updatedAt: 1_000,
    });
    const m = mergeBackup(stored, old);
    expect(m.nickname).toBe('서버');
    expect(m.bugeo).toBe(20);
    expect(m.affinityPoints).toBe(400);
    expect(m.biteMarks).toContain('rightLeg');
    expect(m.updatedAt).toBe(5_000);
  });
});

describe('absorbServerProgress (백업 응답을 기기에 반영)', () => {
  const mine = base({
    playerId: 'p',
    nickname: '원래주민',
    gender: 'female',
    bugeo: 7,
    churu: 1,
    affinityPoints: 100,
    affinityDay: { dayKey: '2026-12-16', gained: 10, perInteraction: { pat: 1 } },
    biteMarks: ['neck'],
    ownedItems: ['top_basic', 'bottom_basic'],
    bestScores: { patChallenge: 100 },
    updatedAt: 9_000,
  });
  const other = base({
    playerId: 'p',
    nickname: '새기기',
    gender: 'male',
    outfit: { top: 'top_basic', bottom: 'bottom_short_gym', hat: null },
    bugeo: 20,
    churu: 3,
    affinityPoints: 250,
    affinityDay: { dayKey: '2026-12-16', gained: 30, perInteraction: { pat: 2, walk: 1 } },
    biteMarks: ['neck', 'leftArm'],
    ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
    bestScores: { patChallenge: 300 },
    updatedAt: 9_500,
  });

  test('다른 기기가 더 나중에 저장했으면 마지막 저장 우선 값(닉네임·성별·외형·북어·츄르·하루 기록)을 받아들인다', () => {
    // 서버 응답 = 서버에 있던 다른 기기 것(9,500)과 내가 보낸 것(9,000)을 합친 결과
    const next = absorbServerProgress(mine, mergeBackup(other, mine));
    expect(next).toMatchObject({
      nickname: '새기기',
      gender: 'male',
      outfit: other.outfit,
      bugeo: 20,
      churu: 3,
      affinityDay: other.affinityDay,
      affinityPoints: 250,
      bestScores: { patChallenge: 300 },
      updatedAt: 9_500,
    });
    expect(next.biteMarks).toEqual(['neck', 'leftArm']);
    expect(next.ownedItems).toContain('hat_straw');
    expect(next.outfit).not.toBe(other.outfit);
  });

  test('내 기기가 더 최신이면(보낸 뒤 또 바꿨거나 오프라인으로 쌓은 변경) 그 값을 지키고 모은 것만 받는다', () => {
    const changedAfterSend = { ...mine, bugeo: 2, nickname: '바꾼이름', updatedAt: 9_800 };
    const next = absorbServerProgress(changedAfterSend, mergeBackup(other, mine));
    expect(next).toMatchObject({
      nickname: '바꾼이름',
      gender: 'female',
      bugeo: 2,
      churu: 1,
      affinityDay: mine.affinityDay,
      affinityPoints: 250,
      updatedAt: 9_800,
    });
    expect(next.ownedItems).toContain('hat_straw');
  });

  test('서버의 옛 값은 오프라인으로 쌓인 로컬 변경을 덮지 않는다', () => {
    const offline = {
      ...mine,
      bugeo: 30,
      ownedItems: [...mine.ownedItems, 'hat_cap_red'],
      updatedAt: 20_000,
    };
    const stale = { ...mine, bugeo: 7, updatedAt: 9_000 };
    expect(absorbServerProgress(offline, stale)).toBe(offline);
    // 오프라인 변경을 올린 백업의 응답(같은 시각)도 그대로
    expect(absorbServerProgress(offline, mergeBackup(stale, offline))).toBe(offline);
  });

  test('받아들인 결과를 다시 흡수하면 같은 객체(백업 → 흡수 → 백업이 되풀이되지 않는다)', () => {
    const server = mergeBackup(other, mine);
    const once = absorbServerProgress(mine, server);
    expect(absorbServerProgress(once, server)).toBe(once);
    // 받아들인 진행을 다시 올려도 서버 값이 바뀌지 않는다
    expect(mergeBackup(server, once)).toEqual(server);
  });

  test('서버가 더 새로워도 값이 같고 새로 모은 것이 없으면 같은 객체', () => {
    expect(absorbServerProgress(mine, { ...mine, updatedAt: 9_900 })).toBe(mine);
    expect(absorbServerProgress(mine, { ...mine, ownedItems: ['top_basic'] })).toBe(mine);
  });

  test('다른 플레이어의 진행은 받아들이지 않는다', () => {
    expect(absorbServerProgress(mine, { ...other, playerId: 'q', updatedAt: 99_999 })).toBe(mine);
  });
});

describe('석상 받은 날 병합', () => {
  const claimed = base({ statueDay: '2026-12-23', updatedAt: 1_000 });
  const later = base({ statueDay: '2026-12-22', updatedAt: 2_000 });

  test('mergeProgress·mergeBackup은 어느 쪽이 새 저장이든 늦은 날을 택한다', () => {
    for (const [a, b] of [
      [claimed, later],
      [later, claimed],
    ] as const) {
      expect(mergeProgress(a, b).statueDay).toBe('2026-12-23');
      expect(mergeBackup(a, b).statueDay).toBe('2026-12-23');
    }
  });

  test('absorbServerProgress는 서버의 늦은 날을 받고, 이른 날은 무시한다', () => {
    expect(absorbServerProgress(later, claimed).statueDay).toBe('2026-12-23');
    expect(absorbServerProgress(claimed, later).statueDay).toBe('2026-12-23');
    expect(absorbServerProgress(claimed, claimed)).toBe(claimed);
  });
});

describe('씅코인·가구 배치 병합', () => {
  const layout = (x: number): PlayerProgress['homeLayout'] => [
    { id: 'furn_chair', x, z: 1, rot: 0 },
  ];
  const older = base({ coin: 30, homeLayout: layout(1), updatedAt: 1_000 });
  const newer = base({ coin: 4, homeLayout: layout(2), updatedAt: 2_000 });

  test('이전 코드 병합: 씅코인은 큰 쪽, 집은 가져온 쪽(비어 있으면 이 기기 것)', () => {
    // 새 기기(local)가 더 최신이어도 꾸며 둔 집이 남는다
    const m = mergeProgress(newer, older);
    expect(m.coin).toBe(30);
    expect(m.homeLayout).toEqual(layout(1));

    const night = { wall: 'wall_night', floor: 'floor_wood', frame: 'frame_none' };
    const styled = base({ homeLayout: [], homeStyle: night, updatedAt: 1_000 });
    expect(mergeProgress(newer, styled)).toMatchObject({ homeLayout: [], homeStyle: night });
    const empty = base({ homeLayout: [], updatedAt: 3_000 });
    expect(mergeProgress(older, empty).homeLayout).toEqual(layout(1));
  });

  test('서버 백업과 흡수: 씅코인·배치 모두 마지막 저장 우선', () => {
    for (const m of [mergeBackup(older, newer), mergeBackup(newer, older)]) {
      expect(m).toMatchObject({ coin: 4, homeLayout: layout(2) });
    }
    expect(absorbServerProgress(older, newer)).toMatchObject({ coin: 4, homeLayout: layout(2) });
    expect(absorbServerProgress(newer, older)).toBe(newer);
  });
});

describe('집은 마지막 저장이 아니라 더 나중에 꾸민 쪽', () => {
  const plant: PlayerProgress['homeLayout'] = [{ id: 'furn_plant', x: 2, z: 2, rot: 0 }];
  const decorated = base({ coin: 9, homeLayout: plant, homeUpdatedAt: 2_000, updatedAt: 2_000 });
  const stale = base({ coin: 4, homeUpdatedAt: 1_000, updatedAt: 3_000 });

  test('다른 값만 나중에 바꾼 기기는 집을 덮지 않는다', () => {
    for (const m of [mergeBackup(decorated, stale), mergeBackup(stale, decorated)])
      expect(m).toMatchObject({ coin: 4, homeLayout: plant, homeUpdatedAt: 2_000 });
    expect(absorbServerProgress(stale, decorated)).toMatchObject({
      coin: 4,
      homeLayout: plant,
      updatedAt: 3_000,
    });
  });

  test('나중에 비운 집은 되살아나지 않는다', () => {
    const cleared = base({ homeLayout: [], homeUpdatedAt: 4_000, updatedAt: 4_000 });
    expect(mergeBackup(decorated, cleared).homeLayout).toEqual([]);
    expect(absorbServerProgress(decorated, cleared).homeLayout).toEqual([]);
  });

  test('시각이 없던 저장끼리는 빈 집이 꾸민 집을 이기지 못한다', () => {
    const phone = base({ homeLayout: plant, updatedAt: 1_000 });
    const wiped = base({ updatedAt: 9_000 });
    const server = mergeBackup(wiped, phone);
    expect(server.homeLayout).toEqual(plant);
    expect(absorbServerProgress(phone, server).homeLayout).toEqual(plant);
  });
});

test('산 집은 병합·백업·흡수에서 남고 겹쳐 쌓이지 않는다', () => {
  const house = (p: PlayerProgress) => p.ownedItems.filter((id) => id === HOUSE_ITEM_ID).length;
  const owner = base({ ownedItems: ['top_basic', 'bottom_basic', HOUSE_ITEM_ID], updatedAt: 1 });
  const other = base({ updatedAt: 2 });
  for (const merge of [mergeProgress, mergeBackup, absorbServerProgress]) {
    expect(house(merge(owner, other))).toBe(1);
    expect(house(merge(other, owner))).toBe(1);
    expect(house(merge(owner, owner))).toBe(1);
  }
});

describe('분신 씅질이 코인을 받은 판 병합', () => {
  const plain = base({ updatedAt: 1_000 });
  const paid = base({ updatedAt: 2_000, coin: 6, cloneMatchPaid: 'm1' });

  test('나중 저장의 것을 남기고, 이 칸이 없는 저장(옛 클라이언트)이 지우지 않는다', () => {
    const later = base({ updatedAt: 3_000, cloneMatchPaid: 'm2' });
    expect(mergeBackup(paid, later).cloneMatchPaid).toBe('m2');
    expect(mergeBackup(later, paid).cloneMatchPaid).toBe('m2');
    expect(mergeBackup(paid, { ...plain, updatedAt: 9_000 }).cloneMatchPaid).toBe('m1');
    expect(mergeProgress(plain, paid).cloneMatchPaid).toBe('m1');
    expect(mergeProgress(paid, plain).cloneMatchPaid).toBe('m1');
    expect(mergeBackup(plain, plain)).not.toHaveProperty('cloneMatchPaid');
  });

  test('다른 기기가 받은 판을 흡수하고, 옛 서버의 응답에는 잃지 않는다', () => {
    expect(absorbServerProgress(plain, paid)).toMatchObject({ coin: 6, cloneMatchPaid: 'm1' });
    expect(absorbServerProgress(paid, plain)).toBe(paid);
    expect(absorbServerProgress(paid, { ...plain, coin: 6, updatedAt: 9_000 })).toBe(paid);
  });
});
