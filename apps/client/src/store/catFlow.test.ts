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
  actKeyTarget,
  decideCatAction,
  decorationToast,
  floatAction,
  interactionMenu,
  revealDecision,
  reduceCatMessage,
  sameFloatActions,
  type CatMessage,
  type FloatAction,
  type FloatContext,
  type FlowContext,
  type MenuContext,
  type SceneStatus,
} from './catFlow';
import type { FloatUse } from '@/render/sandbox/sandboxRules';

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
      buys: true,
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
    ).toMatchObject({ gain: 0, spent: true, enabled: true, note: '친밀도는 내일' });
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

  it('내가 데려간 독점은 "그만하기"로 바뀌어 맨 앞에 온다', () => {
    const items = interactionMenu(
      DEFS,
      menuCtx({ progress: progress({ affinityPoints: 400 }), myExclusive: 'walk' }),
    );
    expect(item(items, 'walk')).toMatchObject({
      enabled: true,
      kind: 'end',
      label: '산책 그만하기',
      shortLabel: '산책 그만',
    });
    const holding = interactionMenu(DEFS, menuCtx({ myExclusive: 'hold' }));
    expect(holding[0]).toMatchObject({ id: 'hold', kind: 'end', shortLabel: '내려놓기' });
    expect(items.map((i) => i.id)).toEqual([
      'walk',
      ...DEFS.map((d) => d.id).filter((id) => id !== 'walk'),
    ]);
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
  cloneGate: false,
  statue: false,
  portal: null,
  house: null,
  nearCat: false,
  canCallCat: false,
  demandedMe: false,
  chased: false,
  exclusive: '',
  mood: 'normal',
  seated: false,
  frozen: false,
  snowman: null,
  treatSpot: null,
  treat: '',
  canSit: true,
  jump: 'hop',
  ...patch,
});

it('마이룸에서는 오르는 친밀도를 0으로 보이고 "내일"이라고 하지 않는다', () => {
  const pat = item(interactionMenu(DEFS, menuCtx({ home: true })), 'pat');
  expect(pat).toMatchObject({ gain: 0, note: null, enabled: true });
});

describe('decideCatAction', () => {
  const ctx = { bugeo: 2, coin: 2, chasePatReady: false, statueReady: true };
  const broke = { ...ctx, bugeo: 0, coin: 0 };
  const demand = status({ nearCat: true, canCallCat: true, demandedMe: true });
  const chase = status({ nearCat: true, chased: true });

  it('부를 수 있을 때만 메뉴 버튼이 있다. 얼어 있으면 무엇도 없다', () => {
    expect(decideCatAction(status({ nearCat: true }), ctx)).toBeNull();
    expect(decideCatAction(status({ canCallCat: true }), ctx)).toMatchObject({
      kind: 'menu',
      label: '씅질이',
    });
    expect(decideCatAction({ ...demand, frozen: true }, ctx)).toBeNull();
  });

  it('요구받으면 곁에서 북어 드리기, 조금 떨어지면 다시 메뉴다. 앉아 있어도 같다', () => {
    for (const seated of [false, true])
      expect(decideCatAction({ ...demand, seated }, ctx)).toMatchObject({
        kind: 'giveBugeo',
        label: '북어 드리기',
        disabled: false,
        hint: null,
      });
    expect(decideCatAction({ ...demand, nearCat: false }, ctx)).toMatchObject({ kind: 'menu' });
  });

  it('쫓기는 중: 북어 드리기 → (드린 뒤) 궁디팡팡. 보이지 않아도 뜨고, 손이 닿지 않으면 없다', () => {
    expect(decideCatAction(chase, ctx)).toMatchObject({ kind: 'giveBugeo' });
    const patReady = { ...ctx, chasePatReady: true };
    expect(decideCatAction(chase, patReady)).toMatchObject({ kind: 'patMash', disabled: false });
    expect(decideCatAction({ ...chase, nearCat: false }, patReady)).toBeNull();
  });

  it('북어가 없으면 사서 드리고, 씅코인도 없으면 막고 까닭을 알린다', () => {
    expect(decideCatAction(chase, { ...broke, coin: 1 })).toMatchObject({
      label: '북어 사서 드리기',
      disabled: false,
      hint: null,
    });
    const hint = (s: SceneStatus, statueReady: boolean) => {
      const action = decideCatAction(s, { ...broke, statueReady });
      expect(action).toMatchObject({ kind: 'giveBugeo', disabled: true });
      return action?.hint;
    };
    expect(hint(demand, true)).toBe('북어가 없어요… 석상에서 씅코인을 받아 사자');
    expect(hint(demand, false)).toBe('북어가 없어요… 메뉴 → 옷장 → 간식에서 사자');
    expect(hint(chase, false)).toBe('북어가 없어요… 메뉴 → 옷장 → 간식에서 사거나 60초 버티자');
  });
});

describe('actKeyTarget', () => {
  const menu = { kind: 'menu', label: '씅질이', disabled: false, hint: null } as const;
  const give = { ...menu, kind: 'giveBugeo' } as const;
  const float = (key: string, use: FloatUse, disabled = false): FloatAction => ({
    ...use,
    key,
    label: key,
    text: null,
    disabled,
    hint: null,
  });
  const chair = float('chair', { kind: 'sit', target: 'c:0' });
  const portal = float('portal', { kind: 'portal', target: 'parkseung' });
  const snowman = float('snowman', { kind: 'snowman', target: 's1' });
  const statue = (disabled = false) =>
    float('statue', { kind: 'statue', target: 'statue' }, disabled);
  type Ctx = Parameters<typeof actKeyTarget>[0];
  const at = ({ near = false, treat = '', ...patch }: Partial<Ctx> & AtStatus) =>
    actKeyTarget({
      menuOpen: false,
      catAction: null,
      pending: false,
      floats: [],
      ...patch,
      status: { nearCat: near, treat },
    });
  interface AtStatus {
    near?: boolean;
    treat?: SceneStatus['treat'];
  }

  it('열린 메뉴 > 북어·팡팡 > 장소 > 곁의 씅질이 > 가구 > 떨어진 씅질이', () => {
    expect(at({ menuOpen: true, catAction: give, floats: [portal] })).toBe('menu');
    expect(at({ near: true, catAction: give, floats: [portal] })).toBe('cat');
    expect(at({ near: true, catAction: menu, floats: [portal, chair] })).toBe('portal');
    expect(at({ near: true, catAction: menu, floats: [chair] })).toBe('cat');
    expect(at({ catAction: menu, floats: [chair] })).toBe('chair');
    expect(at({ catAction: menu })).toBe('cat');
    expect(at({})).toBeNull();
  });

  it('손에 든 간식은 포털 다음, 다른 장소보다 먼저다', () => {
    expect(at({ treat: 'cocoa', floats: [portal, snowman] })).toBe('portal');
    expect(at({ treat: 'cocoa', floats: [snowman] })).toBe('treat');
    expect(at({ treat: 'marshmallow', near: true, catAction: menu })).toBe('treat');
  });

  it('누를 수 없는 버튼은 건너뛴다', () => {
    const broke = { ...give, disabled: true };
    expect(at({ near: true, catAction: broke, floats: [statue()] })).toBe('statue');
    expect(at({ near: true, catAction: broke, floats: [chair] })).toBe('chair');
    expect(at({ near: true, catAction: broke, floats: [statue(true)] })).toBeNull();
    expect(at({ near: true, catAction: menu, floats: [statue(true), chair] })).toBe('cat');
    expect(at({ near: true, catAction: menu, pending: true, floats: [chair] })).toBe('chair');
    expect(at({ catAction: menu, pending: true })).toBeNull();
  });

  it('북어를 드리고 답을 기다리는 동안에는 다른 버튼으로 새지 않는다', () => {
    expect(at({ near: true, catAction: give, pending: true, floats: [portal] })).toBeNull();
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

describe('floatAction', () => {
  const at = { key: 'k', x: 1, y: 2, z: 3 };
  const ctx: FloatContext = {
    chased: false,
    statueReady: true,
    houseAt: () => null,
    claiming: false,
  };
  const open = { disabled: false, hint: null };

  it.each<[FloatUse, string, string | null]>([
    [{ kind: 'portal', target: 'dong101' }, '101동 앞마당으로', '101동 앞마당으로'],
    [{ kind: 'portal', target: 'parkseung' }, '박승마을로', '박승마을로'],
    [{ kind: 'portal', target: 'xmas' }, '크리스마스 마을로', '크리스마스 마을로'],
    [{ kind: 'minigame', target: 'flee366' }, '366일 도망 시작', '366일 도망'],
    [{ kind: 'minigame', target: 'patChallenge' }, '궁디팡팡 챌린지 시작', '궁디팡팡 챌린지'],
    [{ kind: 'statue', target: 'statue' }, '씅코인 받기', null],
    [{ kind: 'treat', target: 'marshmallow' }, '마시멜로 굽기', null],
    [{ kind: 'treat', target: 'cocoa' }, '핫초코 받기', null],
    [{ kind: 'snowman', target: 's1' }, '눈사람 꾸미기', null],
    [{ kind: 'sit', target: 'k:0' }, '앉기', null],
    [{ kind: 'switchOff', target: 'k' }, '끄기', null],
  ])('%j → %s', (use, label, text) => {
    expect(floatAction({ ...use, ...at }, ctx)).toEqual({ ...use, ...at, label, text, ...open });
  });

  it('쫓기는 중이면 입구와 포털을 막고 까닭을 알린다. 석상은 받을 수 있다', () => {
    const chased = (use: FloatUse) => floatAction({ ...use, ...at }, { ...ctx, chased: true });
    expect(chased({ kind: 'minigame', target: 'flee366' })).toMatchObject({
      disabled: true,
      hint: '이장님이 따라와서 못 들어가요',
    });
    expect(chased({ kind: 'portal', target: 'dong101' })).toMatchObject({
      disabled: true,
      hint: '이장님이 따라와서 못 가요',
    });
    expect(chased({ kind: 'statue', target: 'statue' })).toMatchObject(open);
  });

  it('오늘 받은 석상은 막고 내일을 알린다', () => {
    const statue = { kind: 'statue', target: 'statue', ...at } as const;
    expect(floatAction(statue, { ...ctx, statueReady: false })).toMatchObject({
      disabled: true,
      hint: '내일 또 받을 수 있어요',
    });
  });

  it('sameFloatActions는 글자와 까닭까지 본다', () => {
    const make = (patch: Partial<FloatContext> = {}) => {
      const f = floatAction({ kind: 'statue', target: 'statue', ...at }, { ...ctx, ...patch });
      return f ? [f] : [];
    };
    expect(sameFloatActions(make(), make())).toBe(true);
    expect(sameFloatActions(make(), make({ statueReady: false }))).toBe(false);
    expect(sameFloatActions(make(), [])).toBe(false);
  });

  describe('집 앞', () => {
    const live = (nickname: string, visitors = 0) => ({
      homeId: 'n',
      house: 3,
      nickname,
      visitors,
    });
    const house = (action: HouseAction | null, patch: Partial<FloatContext> = {}) =>
      floatAction({ kind: 'house', target: 3, ...at }, { ...ctx, houseAt: () => action, ...patch });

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
      expect(house(action)).toMatchObject({
        kind: 'house',
        target: 3,
        label,
        text: label,
        ...open,
      });
    });

    it('씅코인이 모자라거나 답을 기다리거나 쫓기는 중이면 막고 까닭을 알린다', () => {
      const buy = { kind: 'buy', missing: 70 } as const;
      expect(house(buy)).toMatchObject({ disabled: true, hint: '씅코인 70개가 더 필요해요' });
      expect(house({ kind: 'enter' }, { claiming: true })).toMatchObject({ disabled: true });
      expect(house(buy, { chased: true })).toMatchObject({
        disabled: true,
        hint: '이장님이 따라와서 못 들어가요',
      });
    });

    it('집이 장식인 공개 채널이면 없다', () => {
      expect(house(null)).toBeNull();
    });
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
