import { describe, expect, test } from 'vitest';
import {
  CHASE_GIVEUP_PENALTY,
  DAILY_AFFINITY_CAP,
  DAILY_GREETING_AFFINITY,
  FIND_SUCCESS_AFFINITY,
  INTERACTIONS,
  createProgress,
} from '@psv/shared';
import type { PlayerProgress } from '@psv/shared';
import {
  affinityGain,
  affinityProgress,
  todayAffinityGained,
  applyAffinity,
  applyChaseGiveUpPenalty,
  levelForPoints,
  levelUpBugeo,
} from './affinity';
import type { AffinitySource } from './affinity';

const KST_DEC15_NOON = Date.UTC(2026, 11, 15, 3, 0);
const KST_DEC15_2359 = Date.UTC(2026, 11, 15, 14, 59);
const KST_DEC16_0000 = Date.UTC(2026, 11, 15, 15, 0);

const fresh = (points = 0): PlayerProgress => ({
  ...createProgress('p1', '주민', 'male', 0),
  affinityPoints: points,
});

const applyMany = (
  start: PlayerProgress,
  sources: AffinitySource[],
  nowMs: number,
): { progress: PlayerProgress; gains: number[] } => {
  let progress = start;
  const gains: number[] = [];
  for (const source of sources) {
    const r = applyAffinity(progress, source, nowMs);
    progress = r.progress;
    gains.push(r.gained);
  }
  return { progress, gains };
};

describe('levelForPoints', () => {
  test('단계 경계', () => {
    expect(levelForPoints(39).level).toBe(1);
    expect(levelForPoints(40).name).toBe('츄르 셔틀');
    expect(levelForPoints(850).name).toBe('집사');
  });

  test('0점과 음수는 1단계, 아주 큰 값은 7단계', () => {
    expect(levelForPoints(0).name).toBe('낯선 주민');
    expect(levelForPoints(-3).level).toBe(1);
    expect(levelForPoints(1_000_000).level).toBe(7);
  });
});

describe('affinityProgress', () => {
  test('0점: 1단계, 다음은 2단계까지 40, 비율 0', () => {
    const r = affinityProgress(0);
    expect([r.level.level, r.next?.level, r.toNext, r.ratio]).toEqual([1, 2, 40, 0]);
  });

  test('130점: 3단계 안에서 10/120, 4단계까지 110', () => {
    const r = affinityProgress(130);
    expect([r.level.level, r.next?.level, r.toNext]).toEqual([3, 4, 110]);
    expect(r.ratio).toBeCloseTo(10 / 120);
  });

  test('마지막 단계는 다음이 없고 비율 1', () => {
    expect(affinityProgress(900)).toMatchObject({ next: null, toNext: 0, ratio: 1 });
    expect(affinityProgress(850)).toMatchObject({ next: null, ratio: 1 });
  });

  test('단계 경계 바로 아래는 거의 가득, 경계는 0', () => {
    expect(affinityProgress(39)).toMatchObject({ toNext: 1 });
    expect(affinityProgress(39).ratio).toBeCloseTo(39 / 40);
    expect(affinityProgress(40)).toMatchObject({ toNext: 80, ratio: 0 });
  });
});

describe('levelUpBugeo', () => {
  test('올라간 단계 수만큼', () => {
    expect(levelUpBugeo(4)).toBe(4);
    expect(levelUpBugeo(2)).toBe(2);
  });
});

describe('todayAffinityGained', () => {
  const day = (dayKey: string, gained: number): PlayerProgress => ({
    ...fresh(),
    affinityDay: { dayKey, gained, perInteraction: {} },
  });

  test('같은 날은 그 값, 옛 날은 0', () => {
    expect(todayAffinityGained(day('2026-12-15', 17), KST_DEC15_NOON)).toBe(17);
    expect(todayAffinityGained(day('2026-12-14', 17), KST_DEC15_NOON)).toBe(0);
  });

  test('저장된 날이 미래(시계 되돌림)면 그 날을 오늘로 보고 affinityGain과 같은 기준', () => {
    const future = day('2026-12-20', DAILY_AFFINITY_CAP);
    expect(todayAffinityGained(future, KST_DEC15_NOON)).toBe(DAILY_AFFINITY_CAP);
    expect(affinityGain(future, 'pat', KST_DEC15_NOON)).toBe(0);
  });
});

describe('affinityGain', () => {
  test('정의 값 그대로, 하루 횟수를 다 쓰면 0, 상한이 모자라면 남은 만큼', () => {
    expect(affinityGain(fresh(), 'pat', KST_DEC15_NOON)).toBe(INTERACTIONS.pat.affinity);
    const used = applyAffinity(fresh(), 'dailyGreeting', KST_DEC15_NOON).progress;
    expect(affinityGain(used, 'dailyGreeting', KST_DEC15_NOON)).toBe(0);
    const nearCap = {
      ...fresh(),
      affinityDay: { dayKey: '2026-12-15', gained: DAILY_AFFINITY_CAP - 2, perInteraction: {} },
    };
    expect(affinityGain(nearCap, 'pat', KST_DEC15_NOON)).toBe(2);
    expect(affinityGain(nearCap, 'pat', KST_DEC16_0000)).toBe(INTERACTIONS.pat.affinity);
  });

  test('applyAffinity가 실제로 올린 양과 항상 같다', () => {
    let p = fresh();
    for (const source of [
      ...Array<AffinitySource>(8).fill('pat'),
      'walk',
      'giveBugeo',
    ] as AffinitySource[]) {
      const expected = affinityGain(p, source, KST_DEC15_NOON);
      const r = applyAffinity(p, source, KST_DEC15_NOON);
      expect(r.gained).toBe(expected);
      p = r.progress;
    }
  });
});

describe('applyAffinity', () => {
  test('상호작용 수치만큼 얻고 하루 기록을 남김', () => {
    const r = applyAffinity(fresh(), 'pat', KST_DEC15_NOON);
    expect(r.gained).toBe(INTERACTIONS.pat.affinity);
    expect(r.progress.affinityPoints).toBe(INTERACTIONS.pat.affinity);
    expect(r.progress.affinityDay).toEqual({
      dayKey: '2026-12-15',
      gained: INTERACTIONS.pat.affinity,
      perInteraction: { pat: 1 },
    });
    expect(r.progress.updatedAt).toBe(KST_DEC15_NOON);
    expect(r.levelUp).toBeNull();
  });

  test('하루 상한 60을 넘지 않음', () => {
    const sources: AffinitySource[] = [
      ...Array<AffinitySource>(INTERACTIONS.pat.dailyLimit).fill('pat'),
      ...Array<AffinitySource>(INTERACTIONS.giveBugeo.dailyLimit).fill('giveBugeo'),
      ...Array<AffinitySource>(INTERACTIONS.petHead.dailyLimit).fill('petHead'),
      ...Array<AffinitySource>(INTERACTIONS.giveChuru.dailyLimit).fill('giveChuru'),
      ...Array<AffinitySource>(INTERACTIONS.scratchChin.dailyLimit).fill('scratchChin'),
      'walk',
      'hold',
      'napTogether',
      'dailyGreeting',
      'findSuccess',
    ];
    const { progress, gains } = applyMany(fresh(), sources, KST_DEC15_NOON);
    expect(gains.reduce((s, g) => s + g, 0)).toBe(DAILY_AFFINITY_CAP);
    expect(progress.affinityDay.gained).toBe(DAILY_AFFINITY_CAP);
    expect(progress.affinityPoints).toBe(DAILY_AFFINITY_CAP);
    expect(applyAffinity(progress, 'lapSit', KST_DEC15_NOON).gained).toBe(0);
  });

  test('상한 직전에는 남은 만큼만 획득 (58점 + 5 → +2)', () => {
    const p: PlayerProgress = {
      ...fresh(100),
      affinityDay: { dayKey: '2026-12-15', gained: 58, perInteraction: {} },
    };
    const r = applyAffinity(p, 'dailyGreeting', KST_DEC15_NOON);
    expect(DAILY_GREETING_AFFINITY).toBe(5);
    expect(r.gained).toBe(2);
    expect(r.progress.affinityPoints).toBe(102);
    expect(r.progress.affinityDay.gained).toBe(DAILY_AFFINITY_CAP);
  });

  test('상호작용별 dailyLimit 초과 시 0 획득', () => {
    const limit = INTERACTIONS.pat.dailyLimit;
    const { progress, gains } = applyMany(
      fresh(),
      Array<AffinitySource>(limit).fill('pat'),
      KST_DEC15_NOON,
    );
    expect(gains.every((g) => g === INTERACTIONS.pat.affinity)).toBe(true);
    const over = applyAffinity(progress, 'pat', KST_DEC15_NOON + 1000);
    expect(over.gained).toBe(0);
    expect(over.levelUp).toBeNull();
    expect(over.progress).toEqual(progress);
    // 다른 상호작용은 여전히 얻는다
    expect(applyAffinity(progress, 'giveBugeo', KST_DEC15_NOON).gained).toBe(
      INTERACTIONS.giveBugeo.affinity,
    );
  });

  test('dailyGreeting은 하루 1회, 다음 날 다시', () => {
    const first = applyAffinity(fresh(), 'dailyGreeting', KST_DEC15_NOON);
    expect(first.gained).toBe(DAILY_GREETING_AFFINITY);
    const again = applyAffinity(first.progress, 'dailyGreeting', KST_DEC15_2359);
    expect(again.gained).toBe(0);
    const nextDay = applyAffinity(again.progress, 'dailyGreeting', KST_DEC16_0000);
    expect(nextDay.gained).toBe(DAILY_GREETING_AFFINITY);
    expect(nextDay.progress.affinityPoints).toBe(DAILY_GREETING_AFFINITY * 2);
  });

  test('findSuccess는 하루 1회', () => {
    const first = applyAffinity(fresh(), 'findSuccess', KST_DEC15_NOON);
    expect(first.gained).toBe(FIND_SUCCESS_AFFINITY);
    expect(applyAffinity(first.progress, 'findSuccess', KST_DEC15_NOON).gained).toBe(0);
  });

  test('dailyGreeting·findSuccess는 서로, 그리고 상호작용과 따로 센다', () => {
    const { gains } = applyMany(fresh(), ['dailyGreeting', 'findSuccess', 'pat'], KST_DEC15_NOON);
    expect(gains).toEqual([
      DAILY_GREETING_AFFINITY,
      FIND_SUCCESS_AFFINITY,
      INTERACTIONS.pat.affinity,
    ]);
  });

  test('자정 넘으면 하루 상한 초기화', () => {
    const capped: PlayerProgress = {
      ...fresh(200),
      affinityDay: {
        dayKey: '2026-12-15',
        gained: DAILY_AFFINITY_CAP,
        perInteraction: { pat: INTERACTIONS.pat.dailyLimit },
      },
    };
    expect(applyAffinity(capped, 'pat', KST_DEC15_2359).gained).toBe(0);
    const r = applyAffinity(capped, 'pat', KST_DEC16_0000);
    expect(r.gained).toBe(INTERACTIONS.pat.affinity);
    expect(r.progress.affinityDay).toEqual({
      dayKey: '2026-12-16',
      gained: INTERACTIONS.pat.affinity,
      perInteraction: { pat: 1 },
    });
  });

  test('저장된 날보다 이른 날짜로 불리면 초기화하지 않고 그날 기록을 이어 씀', () => {
    const capped: PlayerProgress = {
      ...fresh(200),
      affinityDay: { dayKey: '2026-12-16', gained: DAILY_AFFINITY_CAP, perInteraction: { pat: 1 } },
    };
    const back = applyAffinity(capped, 'giveBugeo', KST_DEC15_2359);
    expect(back.gained).toBe(0);
    expect(back.progress).toBe(capped);

    const partial: PlayerProgress = {
      ...fresh(),
      affinityDay: { dayKey: '2026-12-16', gained: 10, perInteraction: { pat: 1 } },
    };
    const r = applyAffinity(partial, 'pat', KST_DEC15_2359);
    expect(r.gained).toBe(INTERACTIONS.pat.affinity);
    expect(r.progress.affinityDay).toEqual({
      dayKey: '2026-12-16',
      gained: 10 + INTERACTIONS.pat.affinity,
      perInteraction: { pat: 2 },
    });
  });

  test('날짜가 바뀌면 어제 횟수 기록은 버림', () => {
    const p: PlayerProgress = {
      ...fresh(),
      affinityDay: { dayKey: '2026-12-15', gained: 30, perInteraction: { pat: 2, giveBugeo: 3 } },
    };
    const r = applyAffinity(p, 'pat', KST_DEC16_0000);
    expect(r.progress.affinityDay.gained).toBe(INTERACTIONS.pat.affinity);
    expect(r.progress.affinityDay.dayKey).toBe('2026-12-16');
    expect(r.progress.affinityDay.perInteraction).toEqual({ pat: 1 });
  });

  test('단계가 오르면 북어 보너스(단계 수)를 같은 progress에 더하고 받은 단계를 기록한다', () => {
    const p = { ...fresh(38), bugeo: 3 };
    const r = applyAffinity(p, 'pat', KST_DEC15_NOON);
    expect(r.levelUp?.level).toBe(2);
    expect(r.bonusBugeo).toBe(2);
    expect(r.progress.bugeo).toBe(5);
    expect(r.progress.affinityBonusLevel).toBe(2);
    const same = applyAffinity(fresh(10), 'pat', KST_DEC15_NOON);
    expect(same.bonusBugeo).toBe(0);
    expect(same.progress.bugeo).toBe(fresh().bugeo);
  });

  test('포기 벌점으로 내려갔다 다시 오른 단계는 보너스를 다시 주지 않는다(카드는 뜬다)', () => {
    const up = applyAffinity({ ...fresh(38), bugeo: 0 }, 'pat', KST_DEC15_NOON);
    expect(up.progress.affinityPoints).toBe(41);
    const down = applyChaseGiveUpPenalty(up.progress, KST_DEC15_NOON);
    expect(down.affinityPoints).toBe(41 - CHASE_GIVEUP_PENALTY);
    expect(levelForPoints(down.affinityPoints).level).toBe(1);
    const again = applyAffinity(down, 'giveBugeo', KST_DEC15_NOON);
    expect(again.levelUp?.level).toBe(2);
    expect(again.bonusBugeo).toBe(0);
    expect(again.progress.bugeo).toBe(2);
    expect(again.progress.affinityBonusLevel).toBe(2);
  });

  test('이미 받은 단계보다 높은 단계로 처음 오르면 그 단계 보너스를 준다', () => {
    const p = { ...fresh(118), affinityBonusLevel: 2, bugeo: 0 };
    const r = applyAffinity(p, 'pat', KST_DEC15_NOON);
    expect(r.levelUp?.level).toBe(3);
    expect(r.bonusBugeo).toBe(3);
    expect(r.progress.affinityBonusLevel).toBe(3);
  });

  test('단계 상승 시 levelUp 반환', () => {
    const r = applyAffinity(fresh(38), 'dailyGreeting', KST_DEC15_NOON);
    expect(r.progress.affinityPoints).toBe(43);
    expect(r.levelUp?.name).toBe('츄르 셔틀');
    expect(applyAffinity(r.progress, 'pat', KST_DEC15_NOON).levelUp).toBeNull();
  });

  test('입력 객체를 바꾸지 않음', () => {
    const p: PlayerProgress = {
      ...fresh(10),
      affinityDay: { dayKey: '2026-12-15', gained: 3, perInteraction: { pat: 1 } },
    };
    const snapshot = JSON.parse(JSON.stringify(p)) as PlayerProgress;
    const r = applyAffinity(p, 'pat', KST_DEC15_NOON);
    applyAffinity(p, 'dailyGreeting', KST_DEC16_0000);
    expect(p).toEqual(snapshot);
    expect(r.progress).not.toBe(p);
    expect(r.progress.affinityDay.perInteraction).not.toBe(p.affinityDay.perInteraction);
  });
});

describe('applyChaseGiveUpPenalty', () => {
  test('감점한 진행은 updatedAt이 감점 시각으로 바뀜', () => {
    expect(applyChaseGiveUpPenalty(fresh(100), 5_000).updatedAt).toBe(5_000);
  });

  test('추격 포기 페널티는 5점, 0 아래로 안 내려감', () => {
    expect(CHASE_GIVEUP_PENALTY).toBe(5);
    expect(applyChaseGiveUpPenalty(fresh(100), 1).affinityPoints).toBe(95);
    expect(applyChaseGiveUpPenalty(fresh(3), 1).affinityPoints).toBe(0);
    expect(applyChaseGiveUpPenalty(fresh(0), 1).affinityPoints).toBe(0);
  });

  test('입력 객체를 바꾸지 않음', () => {
    const p = fresh(20);
    applyChaseGiveUpPenalty(p, 1);
    expect(p.affinityPoints).toBe(20);
  });
});
