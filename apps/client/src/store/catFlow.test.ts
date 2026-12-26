import { dayKey, type HouseAction } from '@psv/game-core';
import {
  CHASE_GIVEUP_PENALTY,
  INTERACTIONS,
  createProgress,
  type InteractionDef,
  type PlayerProgress,
} from '@psv/shared';
import { describe, expect, it } from 'vitest';
import {
  decideAction,
  decorationToast,
  interactionMenu,
  revealDecision,
  reduceCatMessage,
  sameAction,
  type CatMessage,
  type FlowContext,
  type MenuContext,
  type SceneStatus,
} from './catFlow';

const NOW = Date.UTC(2026, 11, 16, 3);
const DEFS = Object.values(INTERACTIONS);

function progress(patch: Partial<PlayerProgress> = {}): PlayerProgress {
  return { ...createProgress('p1', '고양이집사', 'female', 1), ...patch };
}

function menuCtx(patch: Partial<MenuContext> = {}): MenuContext {
  return {
    progress: progress(),
    nowMs: NOW,
    chased: false,
    myExclusive: '',
    pending: null,
    home: false,
    ...patch,
  };
}

const item = (items: ReturnType<typeof interactionMenu>, id: string) => {
  const found = items.find((i) => i.id === id);
  if (!found) throw new Error(`${id} 없음`);
  return found;
};

describe('interactionMenu', () => {
  it('1단계: 북어 드리기·궁디팡팡만 열리고 나머지는 필요 단계 이름과 함께 잠긴다', () => {
    const items = interactionMenu(DEFS, menuCtx());
    expect(items.filter((i) => i.enabled).map((i) => i.id)).toEqual(['giveBugeo', 'pat']);
    expect(item(items, 'giveChuru')).toMatchObject({
      enabled: false,
      locked: true,
      note: '츄르 셔틀부터',
    });
    expect(item(items, 'walk')).toMatchObject({ enabled: false, locked: true, note: '캔따개부터' });
  });

  it('단계가 오르면 그 단계까지 열린다', () => {
    const items = interactionMenu(
      DEFS,
      menuCtx({ progress: progress({ affinityPoints: 240, churu: 1 }) }),
    );
    expect(item(items, 'walk').enabled).toBe(true);
    expect(item(items, 'giveChuru').enabled).toBe(true);
    expect(item(items, 'hold')).toMatchObject({ enabled: false, note: '등 긁개부터' });
  });

  it('아이템이 필요한 것은 보유 수를 보이고 0이면 막는다', () => {
    const items = interactionMenu(DEFS, menuCtx({ progress: progress({ bugeo: 0, coin: 0 }) }));
    expect(item(items, 'giveBugeo')).toMatchObject({
      enabled: false,
      count: 0,
      note: '북어가 없어요',
    });
    expect(item(interactionMenu(DEFS, menuCtx()), 'giveBugeo')).toMatchObject({
      enabled: true,
      count: 3,
    });
  });

  it('북어가 0이어도 씅코인이 있으면 사서 드릴 수 있다', () => {
    const items = interactionMenu(DEFS, menuCtx({ progress: progress({ bugeo: 0, coin: 1 }) }));
    expect(item(items, 'giveBugeo')).toMatchObject({
      enabled: true,
      count: 0,
      note: '🪙1로 사서 드려요',
    });
  });

  it('오늘 횟수를 다 써도 할 수 있고 "친밀도는 내일"만 붙는다(어제 기록은 세지 않는다)', () => {
    const today = {
      dayKey: dayKey(NOW),
      gained: 9,
      perInteraction: { pat: INTERACTIONS.pat.dailyLimit },
    };
    expect(
      item(interactionMenu(DEFS, menuCtx({ progress: progress({ affinityDay: today }) })), 'pat'),
    ).toMatchObject({ enabled: true, note: '친밀도는 내일' });
    const old = { ...today, dayKey: '2020-01-01' };
    expect(
      item(interactionMenu(DEFS, menuCtx({ progress: progress({ affinityDay: old }) })), 'pat'),
    ).toMatchObject({ enabled: true, note: null });
  });

  it('받으면 오르는 친밀도(gain): 정의 값, 오늘 상한이 모자라면 남은 만큼, 다 쓰면 0 + "친밀도는 내일"', () => {
    const fresh = interactionMenu(DEFS, menuCtx());
    expect(item(fresh, 'pat')).toMatchObject({ gain: INTERACTIONS.pat.affinity, note: null });
    expect(item(fresh, 'giveBugeo').gain).toBe(INTERACTIONS.giveBugeo.affinity);
    const nearCap = { dayKey: dayKey(NOW), gained: 58, perInteraction: {} };
    expect(
      item(interactionMenu(DEFS, menuCtx({ progress: progress({ affinityDay: nearCap }) })), 'pat'),
    ).toMatchObject({ gain: 2, note: null });
    const full = { ...nearCap, gained: 60 };
    expect(
      item(interactionMenu(DEFS, menuCtx({ progress: progress({ affinityDay: full }) })), 'pat'),
    ).toMatchObject({ gain: 0, enabled: true, note: '친밀도는 내일' });
  });

  it('gain은 잠긴 것·그만하기·쫓기는 중에는 0이고 "친밀도는 내일"도 붙지 않는다', () => {
    const items = interactionMenu(DEFS, menuCtx());
    expect(item(items, 'walk')).toMatchObject({ gain: 0, note: '캔따개부터' });
    const ending = interactionMenu(
      DEFS,
      menuCtx({ progress: progress({ affinityPoints: 400 }), myExclusive: 'walk' }),
    );
    expect(item(ending, 'walk')).toMatchObject({ gain: 0, note: null });
    const chased = interactionMenu(DEFS, menuCtx({ chased: true }));
    expect(item(chased, 'giveBugeo')).toMatchObject({ gain: 0, note: null });
  });

  it('내가 데려간 독점은 "그만하기"로 바뀐다', () => {
    const items = interactionMenu(
      DEFS,
      menuCtx({ progress: progress({ affinityPoints: 400 }), myExclusive: 'walk' }),
    );
    expect(item(items, 'walk')).toMatchObject({
      enabled: true,
      kind: 'end',
      label: '산책 그만하기',
    });
    expect(item(items, 'hold').kind).toBe('request');
    expect(item(items, 'pat').kind).toBe('interact');
  });

  it('쫓기는 중에는 북어 드리기만 보인다', () => {
    const items = interactionMenu(DEFS, menuCtx({ chased: true }));
    expect(items.map((i) => i.id)).toEqual(['giveBugeo']);
  });

  it('답을 기다리는 동안은 모두 막고 그 항목에 "요청 중…"', () => {
    const items = interactionMenu(DEFS, menuCtx({ pending: 'pat' }));
    expect(items.every((i) => !i.enabled)).toBe(true);
    expect(item(items, 'pat').note).toBe('요청 중…');
  });

  it('정의를 하나 더하면 메뉴에 그대로 나온다(id별 분기 없음)', () => {
    const extra = {
      ...INTERACTIONS.pat,
      id: 'pat',
      label: '꼬리 잡기 놀이',
      minLevel: 1,
    } satisfies InteractionDef;
    const items = interactionMenu([...DEFS, extra], menuCtx());
    expect(items.map((i) => i.label)).toContain('꼬리 잡기 놀이');
    expect(items).toHaveLength(DEFS.length + 1);
  });
});

const status = (patch: Partial<SceneStatus> = {}): SceneStatus => ({
  entrance: null,
  statue: false,
  portal: null,
  house: null,
  nearCat: false,
  demandedMe: false,
  chased: false,
  exclusive: '',
  mood: 'normal',
  seated: false,
  frozen: false,
  snowman: null,
  treatSpot: null,
  treat: '',
  canJump: true,
  ...patch,
});

it('마이룸에서는 오르는 친밀도를 0으로 보이고 "내일"이라고 하지 않는다', () => {
  const pat = item(interactionMenu(DEFS, menuCtx({ home: true })), 'pat');
  expect(pat).toMatchObject({ gain: 0, note: null, enabled: true });
});

describe('decideAction', () => {
  const ctx = {
    bugeo: 2,
    coin: 2,
    chasePatReady: false,
    statueReady: true,
    house: null,
    claiming: false,
  };

  it('아무것도 없으면 버튼 없음, 입구 근처면 미니게임', () => {
    expect(decideAction(status(), ctx)).toBeNull();
    expect(decideAction(status({ entrance: 'patChallenge' }), ctx)).toMatchObject({
      kind: 'minigame',
      minigame: 'patChallenge',
      label: '궁디팡팡 챌린지 시작',
      disabled: false,
    });
  });

  it('씅질이 곁이면 입구보다 "씅질이"가 먼저', () => {
    expect(decideAction(status({ entrance: 'patChallenge', nearCat: true }), ctx)).toMatchObject({
      kind: 'catMenu',
      label: '씅질이',
    });
  });

  it('얼어 있으면 무엇이 곁에 있어도 버튼이 없다', () => {
    const near = { nearCat: true, portal: 'parkseung', treatSpot: 'cocoa' } as const;
    expect(decideAction(status({ ...near, frozen: true }), ctx)).toBeNull();
    expect(decideAction(status({ demandedMe: true, nearCat: true, frozen: true }), ctx)).toBeNull();
  });

  it('눈사람 꾸미기는 씅질이·손에 든 간식 다음, 간식 받기보다 먼저다', () => {
    const near = { snowman: 's1', treatSpot: 'cocoa' } as const;
    expect(decideAction(status(near), ctx)).toMatchObject({ kind: 'snowman', snowman: 's1' });
    expect(decideAction(status({ ...near, nearCat: true }), ctx)?.kind).toBe('catMenu');
    expect(decideAction(status({ ...near, treat: 'cocoa' }), ctx)?.kind).toBe('treat');
  });

  it('포털 반경 안이면 씅질이가 곁에 있어도 포털이 먼저, 요구·추격이 있으면 그쪽이 먼저', () => {
    expect(decideAction(status({ portal: 'dong101', nearCat: true }), ctx)).toMatchObject({
      kind: 'portal',
      map: 'dong101',
      disabled: false,
    });
    expect(
      decideAction(status({ portal: 'dong101', nearCat: true, demandedMe: true }), ctx),
    ).toMatchObject({ kind: 'giveBugeo' });
    expect(
      decideAction(status({ portal: 'dong101', nearCat: true, chased: true }), ctx),
    ).toMatchObject({ kind: 'giveBugeo' });
  });

  it('나에게 요구 중이면 "북어 드리기", 북어가 없으면 막고 안내', () => {
    expect(decideAction(status({ nearCat: true, demandedMe: true }), ctx)).toMatchObject({
      kind: 'giveBugeo',
      disabled: false,
    });
    expect(
      decideAction(status({ nearCat: true, demandedMe: true }), { ...ctx, bugeo: 0, coin: 0 }),
    ).toMatchObject({
      kind: 'giveBugeo',
      disabled: true,
      hint: '북어가 없어요… 석상에서 씅코인을 받아 사자',
    });
    expect(
      decideAction(status({ nearCat: true, chased: true }), {
        ...ctx,
        bugeo: 0,
        coin: 0,
        statueReady: false,
      }),
    ).toMatchObject({
      disabled: true,
      hint: '북어가 없어요… 메뉴 → 옷장 → 간식에서 사거나 60초 버티자',
    });
    expect(
      decideAction(status({ nearCat: true, demandedMe: true }), {
        ...ctx,
        bugeo: 0,
        coin: 0,
        statueReady: false,
      }),
    ).toMatchObject({ disabled: true, hint: '북어가 없어요… 메뉴 → 옷장 → 간식에서 사자' });
  });

  it('쫓기는 중: 북어 드리기 → (드린 뒤) 궁디팡팡, 입구는 막힘', () => {
    expect(decideAction(status({ nearCat: true, chased: true }), ctx)).toMatchObject({
      kind: 'giveBugeo',
    });
    expect(
      decideAction(status({ nearCat: true, chased: true }), { ...ctx, chasePatReady: true }),
    ).toMatchObject({
      kind: 'patMash',
      label: '궁디팡팡!',
    });
    expect(decideAction(status({ chased: true, entrance: 'flee366' }), ctx)).toMatchObject({
      kind: 'minigame',
      disabled: true,
      hint: '이장님이 따라와서 못 들어가요',
    });
  });

  it('sameAction은 내용으로 비교한다', () => {
    const a = decideAction(status({ nearCat: true }), ctx);
    expect(sameAction(a, decideAction(status({ nearCat: true }), ctx))).toBe(true);
    expect(sameAction(a, null)).toBe(false);
    expect(sameAction(null, null)).toBe(true);
  });
});

const flow = (patch: Partial<FlowContext> = {}): FlowContext => ({
  nowMs: NOW,
  selfId: 'me',
  chased: false,
  myExclusive: '',
  nameOf: (id) => ({ me: '고양이집사', b: '츄르셔틀' })[id] ?? '주민',
  ...patch,
});

const run = (p: PlayerProgress, msg: CatMessage, ctx = flow()) => reduceCatMessage(p, msg, ctx);

describe('reduceCatMessage', () => {
  it('interactResult ok일 때만 북어·츄르를 쓰고, 북어·팡팡이면 팡팡 UI를 연다', () => {
    const p = progress({ bugeo: 2, churu: 1 });
    const ok = run(p, { type: 'interactResult', interaction: 'giveBugeo', ok: true });
    expect(ok.progress.bugeo).toBe(1);
    expect(ok.notices).toContainEqual({ kind: 'patMash', reason: 'bugeo' });
    const no = run(p, {
      type: 'interactResult',
      interaction: 'giveBugeo',
      ok: false,
      reason: 'distance',
    });
    expect(no.progress).toBe(p);
    expect(no.notices).toContainEqual({ kind: 'toast', text: '조금 더 가까이 가 보자' });
    expect(
      run(p, { type: 'interactResult', interaction: 'giveChuru', ok: true }).progress.churu,
    ).toBe(0);
    expect(run(p, { type: 'interactResult', interaction: 'pat', ok: true }).notices).toContainEqual(
      {
        kind: 'patMash',
        reason: 'pat',
      },
    );
  });

  it('독점 중에 드린 북어는 팡팡 창이 열리지 않는다', () => {
    const r = run(
      progress(),
      { type: 'interactResult', interaction: 'giveBugeo', ok: true },
      flow({ myExclusive: 'walk' }),
    );
    expect(r.notices.some((n) => n.kind === 'patMash')).toBe(false);
  });

  it('거부 사유별 안내(단계는 필요한 단계 이름)', () => {
    const p = progress();
    const text = (reason: 'level' | 'chased' | 'busy') =>
      run(p, { type: 'interactResult', interaction: 'walk', ok: false, reason }).notices;
    expect(text('level')).toContainEqual({ kind: 'toast', text: '캔따개가 되면 할 수 있어요' });
    expect(text('chased')).toContainEqual({
      kind: 'toast',
      text: '쫓기는 중엔 북어만 드릴 수 있어요',
    });
    expect(text('busy')).toContainEqual({ kind: 'toast', text: '이장님이 지금 바쁘시다' });
  });

  it('affinityGrant: 점수를 더하고 단계가 오르면 새 단계와 새로 열린 상호작용을 알린다', () => {
    const p = progress({ affinityPoints: 38 });
    const r = run(p, { type: 'affinityGrant', source: 'giveBugeo' });
    expect(r.progress.affinityPoints).toBe(42);
    expect(r.notices).toContainEqual({ kind: 'gain', amount: 4 });
    const up = r.notices.find((n) => n.kind === 'levelUp');
    expect(up).toEqual({
      kind: 'levelUp',
      level: 2,
      name: '츄르 셔틀',
      unlocked: ['츄르 주기', '머리 쓰다듬기'],
      coin: 2,
    });
  });

  it('affinityGrant: 단계가 오르면 같은 진행 안에서 씅코인 보너스(단계 수)를 더하고, 안 오르면 그대로', () => {
    const same = run(progress({ affinityPoints: 230, coin: 3 }), {
      type: 'affinityGrant',
      source: 'pat',
    });
    expect(same.progress.affinityPoints).toBe(233);
    expect(same.progress.coin).toBe(3);
    expect(same.notices.some((n) => n.kind === 'levelUp')).toBe(false);
    const cross = run(progress({ affinityPoints: 238, coin: 3 }), {
      type: 'affinityGrant',
      source: 'pat',
    });
    expect(cross.progress.affinityPoints).toBe(241);
    expect(cross.progress.coin).toBe(3 + 4);
    expect(cross.notices.find((n) => n.kind === 'levelUp')).toMatchObject({ level: 4, coin: 4 });
  });

  it('affinityGrant: 보너스를 이미 받은 단계로 다시 오르면 카드는 뜨되 씅코인은 더하지 않는다', () => {
    const r = run(progress({ affinityPoints: 238, coin: 3, affinityBonusLevel: 4 }), {
      type: 'affinityGrant',
      source: 'pat',
    });
    expect(r.progress.coin).toBe(3);
    expect(r.notices.find((n) => n.kind === 'levelUp')).toMatchObject({ level: 4, coin: 0 });
  });

  it('쫓기는 중의 affinityGrant는 반영하지 않는다(방어)', () => {
    const p = progress();
    const r = run(p, { type: 'affinityGrant', source: 'pat' }, flow({ chased: true }));
    expect(r.progress).toBe(p);
    expect(r.notices).toEqual([]);
  });

  it('물림: 자국을 중복 없이 더하고 북어는 그대로, 처음 얻은 부위만 "새 자국!"', () => {
    const p = progress({ bugeo: 3 });
    const first = run(p, {
      type: 'catEvent',
      event: { type: 'bite', playerId: 'me', part: 'leftArm' },
    });
    expect(first.progress.biteMarks).toEqual(['leftArm']);
    expect(first.progress.bugeo).toBe(3);
    expect(first.notices).toContainEqual({ kind: 'toast', text: '새 자국! (왼팔)' });
    const again = run(first.progress, {
      type: 'catEvent',
      event: { type: 'bite', playerId: 'me', part: 'leftArm' },
    });
    expect(again.progress.biteMarks).toEqual(['leftArm']);
    expect(again.notices).toContainEqual({ kind: 'toast', text: '앗, 물렸다! (왼팔)' });
    const other = run(p, {
      type: 'catEvent',
      event: { type: 'bite', playerId: 'b', part: 'neck' },
    });
    expect(other.progress).toBe(p);
  });

  it('추격 포기: 친밀도 -5와 안내', () => {
    const p = progress({ affinityPoints: 30 });
    const r = run(p, { type: 'toast', toast: { kind: 'catGaveUp', params: {} } });
    expect(r.progress.affinityPoints).toBe(30 - CHASE_GIVEUP_PENALTY);
    expect(r.notices).toContainEqual({
      kind: 'toast',
      text: `이장님이 지쳐서 포기하셨다… (친밀도 -${CHASE_GIVEUP_PENALTY})`,
    });
  });

  it('구해 줌·만족은 닉네임으로 알린다', () => {
    const p = progress();
    expect(
      run(p, { type: 'toast', toast: { kind: 'rescued', params: { rescuer: 'b', rescued: 'me' } } })
        .notices,
    ).toContainEqual({
      kind: 'toast',
      text: '츄르셔틀님이 고양이집사님을 구해 줬다! (367일째의 기적)',
    });
    expect(
      run(p, { type: 'toast', toast: { kind: 'chaseReleased', params: {} } }).notices,
    ).toContainEqual({
      kind: 'toast',
      text: '이장님이 만족하셨다',
    });
  });

  it('하악질·독점 시작·끝은 나에게 온 것만 안내한다', () => {
    const p = progress();
    expect(
      run(p, { type: 'catEvent', event: { type: 'hiss', playerId: 'me' } }).notices,
    ).toContainEqual({
      kind: 'toast',
      text: '오늘은 기분이 별로인가 봐',
    });
    expect(run(p, { type: 'catEvent', event: { type: 'hiss', playerId: 'b' } }).notices).toEqual(
      [],
    );
    expect(
      run(p, {
        type: 'catEvent',
        event: { type: 'exclusiveEnd', playerId: 'me', reason: 'timeout' },
      }).notices,
    ).toContainEqual({ kind: 'toast', text: '산책 끝!' });
  });
});

describe('석상 버튼', () => {
  const ctx = {
    bugeo: 2,
    coin: 2,
    chasePatReady: false,
    statueReady: true,
    house: null,
    claiming: false,
  };

  it('석상 곁이면 "씅코인 받기", 오늘 받았으면 막고 안내', () => {
    expect(decideAction(status({ statue: true }), ctx)).toEqual({
      kind: 'statue',
      label: '씅코인 받기',
      disabled: false,
      hint: null,
    });
    expect(decideAction(status({ statue: true }), { ...ctx, statueReady: false })).toMatchObject({
      kind: 'statue',
      disabled: true,
      hint: '내일 또 받을 수 있어요',
    });
    // 쫓기는 중이어도 씅질이가 떨어져 있으면 받을 수 있다
    expect(decideAction(status({ statue: true, chased: true }), ctx)).toMatchObject({
      kind: 'statue',
      disabled: false,
    });
  });

  it('우선순위: 추격 해제 > 요구 > 포털 > 씅질이 메뉴 > 석상 > 입구', () => {
    const at = (patch: Partial<SceneStatus>) =>
      decideAction(status({ statue: true, ...patch }), ctx);
    expect(at({ chased: true, nearCat: true })).toMatchObject({ kind: 'giveBugeo' });
    expect(at({ nearCat: true, demandedMe: true })).toMatchObject({ kind: 'giveBugeo' });
    expect(at({ portal: 'dong101' })).toMatchObject({ kind: 'portal' });
    expect(at({ nearCat: true })).toMatchObject({ kind: 'catMenu' });
    expect(at({ entrance: 'flee366' })).toMatchObject({ kind: 'statue' });
  });

  it('북어가 없어도 씅코인이 있으면 사서 드리고, 석상 곁이어도 드리기가 먼저', () => {
    for (const patch of [{ chased: true }, { demandedMe: true }]) {
      const s = status({ statue: true, nearCat: true, ...patch });
      expect(decideAction(s, { ...ctx, bugeo: 0, coin: 1 })).toMatchObject({
        kind: 'giveBugeo',
        label: '북어 사서 드리기',
        disabled: false,
        hint: null,
      });
      const broke = { ...ctx, bugeo: 0, coin: 0 };
      expect(decideAction(s, broke)).toMatchObject({ kind: 'statue', disabled: false });
      expect(decideAction(s, { ...broke, statueReady: false })).toMatchObject({
        kind: 'giveBugeo',
        label: '북어 드리기',
        disabled: true,
      });
    }
  });
});

describe('포털 버튼', () => {
  const ctx = {
    bugeo: 2,
    coin: 2,
    chasePatReady: false,
    statueReady: true,
    house: null,
    claiming: false,
  };

  it('포털 앞이면 그 맵으로 가는 버튼', () => {
    expect(decideAction(status({ portal: 'dong101' }), ctx)).toMatchObject({
      kind: 'portal',
      map: 'dong101',
      label: '101동 앞마당으로',
      disabled: false,
    });
    expect(decideAction(status({ portal: 'parkseung' }), ctx)).toMatchObject({
      label: '박승마을로',
    });
  });

  it('앉아 있으면 씅질이 것만 남고, 포털·석상·입구는 일어나야 나온다', () => {
    const seated = { seated: true, portal: 'dong101', statue: true, entrance: 'flee366' } as const;
    expect(decideAction(status(seated), ctx)).toBeNull();
    expect(decideAction(status({ ...seated, nearCat: true }), ctx)).toMatchObject({
      kind: 'catMenu',
      label: '씅질이',
    });
    const demand = status({ ...seated, nearCat: true, demandedMe: true });
    expect(decideAction(demand, ctx)).toMatchObject({ kind: 'giveBugeo' });
    expect(decideAction(status({ ...seated, seated: false }), ctx)).toMatchObject({
      kind: 'portal',
    });
  });

  it('쫓기는 중이면 포털을 막는다', () => {
    expect(decideAction(status({ portal: 'dong101', chased: true }), ctx)).toMatchObject({
      kind: 'portal',
      disabled: true,
      hint: '이장님이 따라와서 못 가요',
    });
  });

  it('sameAction은 포털의 맵도 본다', () => {
    const a = decideAction(status({ portal: 'dong101' }), ctx);
    expect(sameAction(a, decideAction(status({ portal: 'dong101' }), ctx))).toBe(true);
    expect(sameAction(a, decideAction(status({ portal: 'parkseung' }), ctx))).toBe(false);
  });
});

describe('집 앞 버튼', () => {
  const ctx = {
    bugeo: 2,
    coin: 2,
    chasePatReady: false,
    statueReady: true,
    claiming: false,
  };
  const live = (nickname: string, visitors = 0) => ({ homeId: 'n', house: 3, nickname, visitors });
  const at = (house: HouseAction | null, patch: Partial<SceneStatus> = {}, claiming = false) =>
    decideAction(status({ house: 3, ...patch }), { ...ctx, house, claiming });

  it.each<[HouseAction, string]>([
    [{ kind: 'buy', missing: 0 }, '이 집 사기 · 100'],
    [{ kind: 'settle' }, '이 집으로 정하기'],
    [{ kind: 'move' }, '이 집으로 이사하기'],
    [{ kind: 'enter' }, '내 집 들어가기'],
    [{ kind: 'visit', resident: live('츄르') }, '츄르네 놀러 가기'],
    [{ kind: 'visit', resident: live('츄르', 2) }, '츄르네 놀러 가기 · 2명'],
    [{ kind: 'visit', resident: live('고양이집사님') }, '고양이집사님네 놀러 가기'],
    [{ kind: 'visit', resident: live('고양이집사님들') }, '고양이집사님…네 놀러 가기'],
    [{ kind: 'list', residents: [live('츄르')], join: null }, '집 들어가기'],
  ])('%j → %s', (action, label) => {
    expect(at(action)).toEqual({ kind: 'house', house: 3, label, disabled: false, hint: null });
  });

  it('씅코인이 모자라거나 답을 기다리거나 쫓기는 중이면 막고 까닭을 알린다', () => {
    const buy = { kind: 'buy', missing: 70 } as const;
    expect(at(buy)).toMatchObject({ disabled: true, hint: '씅코인 70개가 더 필요해요' });
    expect(at({ kind: 'enter' }, {}, true)).toMatchObject({ disabled: true });
    expect(at(buy, { chased: true })).toMatchObject({
      disabled: true,
      hint: '이장님이 따라와서 못 들어가요',
    });
  });

  it('씅질이가 먼저다: 추격 해제·요구·메뉴 > 집. 앉아 있거나 집이 장식인 공개 채널이면 없다', () => {
    const enter = { kind: 'enter' } as const;
    expect(at(enter, { nearCat: true })).toMatchObject({ kind: 'catMenu' });
    expect(at(enter, { nearCat: true, demandedMe: true })).toMatchObject({ kind: 'giveBugeo' });
    expect(at(enter, { nearCat: true, chased: true })).toMatchObject({ kind: 'giveBugeo' });
    expect(at(enter, { seated: true })).toBeNull();
    expect(at(null)).toBeNull();
  });

  it('sameAction은 어느 집인지도 본다', () => {
    const a = at({ kind: 'settle' });
    expect(sameAction(a, at({ kind: 'settle' }))).toBe(true);
    expect(sameAction(a, at({ kind: 'settle' }, { house: 4 }))).toBe(false);
  });
});

describe('장식 안내', () => {
  it('장식 id로 "마을에 ○○이(가) 생겼다!"', () => {
    expect(decorationToast('deco_0')).toBe('마을에 화단이 생겼다!');
    expect(decorationToast('deco_4')).toBe('마을에 꽃가루가 생겼다!');
    expect(decorationToast('deco_99')).toBeNull();
  });
});

describe('revealDecision', () => {
  const base = {
    kind: 'friend' as const,
    map: 'parkseung' as const,
    code: 'ABC234',
    revealed: true,
    revealSeen: [] as string[],
    handled: new Set<string>(),
  };

  it('입장: 반전됐고 아직 못 본 마을이면 혼자 본다', () => {
    expect(revealDecision({ ...base, trigger: 'enter' })).toBe(true);
    expect(revealDecision({ ...base, trigger: 'enter', revealed: false })).toBe(false);
    expect(revealDecision({ ...base, trigger: 'enter', revealSeen: ['ABC234'] })).toBe(false);
  });

  it('접속 중 reveal: 아직 반전 표시가 오기 전이어도 본다', () => {
    expect(revealDecision({ ...base, trigger: 'live', revealed: false })).toBe(true);
  });

  it('같은 마을은 한 번만(이번 접속에서 이미 시작했거나 기록이 있으면 다시 안 함)', () => {
    expect(revealDecision({ ...base, trigger: 'live', handled: new Set(['ABC234']) })).toBe(false);
    expect(revealDecision({ ...base, trigger: 'enter', handled: new Set(['ABC234']) })).toBe(false);
    expect(revealDecision({ ...base, trigger: 'live', revealSeen: ['ABC234'] })).toBe(false);
  });

  it('공개 채널·101동 방·코드 없음은 연출하지 않는다', () => {
    expect(revealDecision({ ...base, trigger: 'enter', kind: 'public' })).toBe(false);
    expect(revealDecision({ ...base, trigger: 'enter', map: 'dong101' })).toBe(false);
    expect(revealDecision({ ...base, trigger: 'live', code: '' })).toBe(false);
  });
});
