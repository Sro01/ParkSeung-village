import { applyAffinity, applyChaseGiveUpPenalty, dayKey, levelForPoints } from '@psv/game-core';
import type { SceneStatus } from '@/render/sandbox/sandboxRules';
import {
  AFFINITY_LEVELS,
  INTERACTIONS,
  MINIGAMES,
  type AffinitySource,
  type BodyPart,
  type CatEventMessage,
  type InteractionDef,
  type InteractionId,
  type InteractRejectReason,
  type MinigameId,
  type PlayerProgress,
  type ToastMessage,
} from '@psv/shared';

/**
 * 씅질이 상호작용의 순수 규칙: 메뉴 항목, 큰 행동 버튼, 서버 메시지 → 내 진행·알림.
 * 저장소(`@/store/cat`)가 이 함수들을 부르고, 화면은 저장소만 읽는다.
 */

export const BITE_PART_NAMES: Readonly<Record<BodyPart, string>> = {
  leftArm: '왼팔',
  rightArm: '오른팔',
  leftLeg: '왼다리',
  rightLeg: '오른다리',
  neck: '목',
};

const ITEM_NAMES = { bugeo: '북어', churu: '츄르' } as const;
type Exclusive = '' | 'walk' | 'hold';

const levelName = (level: number) => AFFINITY_LEVELS.find((l) => l.level === level)?.name ?? '';

/** 오늘(KST) 그 출처로 친밀도를 받은 횟수. 저장된 날이 오늘이 아니면 0 */
export function todayCount(p: PlayerProgress, source: AffinitySource, nowMs: number): number {
  return p.affinityDay.dayKey === dayKey(nowMs) ? (p.affinityDay.perInteraction[source] ?? 0) : 0;
}

// ---- 상호작용 메뉴 ----

export interface MenuContext {
  progress: PlayerProgress;
  nowMs: number;
  chased: boolean;
  /** 내가 데려간 독점 */
  myExclusive: Exclusive;
  /** 답을 기다리는 상호작용 */
  pending: InteractionId | null;
}

export interface MenuItem {
  id: InteractionId;
  label: string;
  /** interact = 짧은 상호작용, request = 독점 요청, end = 내 독점 그만하기 */
  kind: 'interact' | 'request' | 'end';
  enabled: boolean;
  /** 단계가 모자라 잠김(흐리게) */
  locked: boolean;
  /** 막힌 이유·상태 한 줄 */
  note: string | null;
  /** 아이템이 필요한 상호작용의 보유 수 */
  count: number | null;
  needsItem: InteractionDef['needsItem'];
}

/** 정의 목록을 그대로 돌며 항목을 만든다(정의를 더하면 메뉴에 자동으로 나온다) */
export function interactionMenu(defs: readonly InteractionDef[], ctx: MenuContext): MenuItem[] {
  const { progress: p, chased, myExclusive, pending } = ctx;
  const level = levelForPoints(p.affinityPoints).level;
  const items: MenuItem[] = [];
  for (const def of defs) {
    // 쫓기는 중에는 북어(아이템을 드리는 것)만 받아 주신다
    if (chased && def.needsItem !== 'bugeo') continue;
    const ending = def.exclusive && myExclusive === def.id;
    const count = def.needsItem ? p[def.needsItem] : null;
    let note: string | null = null;
    const locked = level < def.minLevel;
    if (locked) note = `${levelName(def.minLevel)}부터`;
    else if (!ending && count === 0 && def.needsItem) note = `${ITEM_NAMES[def.needsItem]}가 없어요`;
    else if (!ending && todayCount(p, def.id, ctx.nowMs) >= def.dailyLimit) note = '오늘은 그만';
    if (pending) note = pending === def.id ? '요청 중…' : note;
    items.push({
      id: def.id,
      label: ending ? `${def.label.replace(/^같이 /, '').replace(/하기$/, '')} 그만하기` : def.label,
      kind: ending ? 'end' : def.exclusive ? 'request' : 'interact',
      enabled: pending === null && (ending || note === null),
      locked,
      note,
      count,
      needsItem: def.needsItem,
    });
  }
  return items;
}

// ---- 큰 행동 버튼 ----

export type { SceneStatus } from '@/render/sandbox/sandboxRules';

export const EMPTY_STATUS: SceneStatus = {
  entrance: null,
  nearCat: false,
  demandedMe: false,
  chased: false,
  exclusive: '',
  mood: 'normal',
};

export type SandboxAction =
  | { kind: 'minigame'; minigame: MinigameId; label: string; disabled: boolean; hint: string | null }
  | { kind: 'catMenu' | 'giveBugeo' | 'patMash'; label: string; disabled: boolean; hint: string | null };

export const CHASED_ENTRANCE_HINT = '이장님이 따라와서 못 들어가요';
const NO_BUGEO_HINT = '북어가 없어요… 길에서 찾아보자';

const giveBugeoAction = (bugeo: number): SandboxAction => ({
  kind: 'giveBugeo',
  label: '북어 드리기',
  disabled: bugeo <= 0,
  hint: bugeo <= 0 ? NO_BUGEO_HINT : null,
});

/**
 * 버튼 하나의 우선순위: 추격 해제 > 요구에 응하기 > 씅질이 메뉴 > 미니게임 입구.
 * 씅질이는 움직이는 손님이라 잠깐 곁에 있을 때를 놓치지 않게 입구보다 앞에 둔다.
 */
export function decideAction(
  s: SceneStatus,
  ctx: { bugeo: number; chasePatReady: boolean },
): SandboxAction | null {
  if (s.chased && s.nearCat) {
    return ctx.chasePatReady
      ? { kind: 'patMash', label: '궁디팡팡!', disabled: false, hint: null }
      : giveBugeoAction(ctx.bugeo);
  }
  if (!s.chased && s.nearCat) {
    return s.demandedMe
      ? giveBugeoAction(ctx.bugeo)
      : { kind: 'catMenu', label: '씅질이', disabled: false, hint: null };
  }
  if (!s.entrance) return null;
  return {
    kind: 'minigame',
    minigame: s.entrance,
    label: `${MINIGAMES[s.entrance].name} 시작`,
    disabled: s.chased,
    hint: s.chased ? CHASED_ENTRANCE_HINT : null,
  };
}

/** 저장소에 바뀔 때만 쓰려고 내용으로 비교한다 */
export function sameAction(a: SandboxAction | null, b: SandboxAction | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.kind === b.kind &&
    a.label === b.label &&
    a.disabled === b.disabled &&
    a.hint === b.hint &&
    (a.kind !== 'minigame' || (b.kind === 'minigame' && a.minigame === b.minigame))
  );
}

// ---- 서버 메시지 → 내 진행·알림 ----

export type CatMessage =
  | { type: 'interactResult'; interaction: InteractionId; ok: boolean; reason?: InteractRejectReason }
  | { type: 'affinityGrant'; source: AffinitySource }
  | { type: 'catEvent'; event: CatEventMessage }
  | { type: 'toast'; toast: ToastMessage };

export type CatNotice =
  | { kind: 'toast'; text: string }
  | { kind: 'gain'; amount: number }
  | { kind: 'levelUp'; level: number; name: string; unlocked: string[] }
  /** 팡팡 창이 열렸다: 연타 UI를 띄운다 */
  | { kind: 'patMash'; reason: 'pat' | 'bugeo' };

export interface FlowContext {
  nowMs: number;
  selfId: string | null;
  chased: boolean;
  myExclusive: Exclusive;
  /** 공개 id → 닉네임 */
  nameOf(id: string): string;
}

const REJECT_TEXT: Readonly<Record<InteractRejectReason, ((id: InteractionId) => string) | null>> = {
  level: (id) => `${levelName(INTERACTIONS[id].minLevel)}가 되면 할 수 있어요`,
  distance: () => '조금 더 가까이 가 보자',
  chased: () => '쫓기는 중엔 북어만 드릴 수 있어요',
  daily: () => '오늘은 그만~ 내일 또 해 드리자',
  busy: () => '이장님이 지금 바쁘시다',
  // 물림·하악질은 catEvent가 따로 알린다
  bitten: null,
  hissed: null,
};

const EXCLUSIVE_NAMES = { walk: '산책', hold: '안기' } as const;

export function reduceCatMessage(
  p: PlayerProgress,
  msg: CatMessage,
  ctx: FlowContext,
): { progress: PlayerProgress; notices: CatNotice[] } {
  const notices: CatNotice[] = [];
  const toast = (text: string) => notices.push({ kind: 'toast', text });

  switch (msg.type) {
    case 'interactResult': {
      if (!msg.ok) {
        const text = msg.reason ? REJECT_TEXT[msg.reason] : null;
        if (text) toast(text(msg.interaction));
        return { progress: p, notices };
      }
      const def = INTERACTIONS[msg.interaction];
      let next = p;
      if (def.needsItem && p[def.needsItem] > 0) {
        next = { ...p, [def.needsItem]: p[def.needsItem] - 1, updatedAt: ctx.nowMs };
      }
      // 서버 팡팡 계약: 팡팡이 받아들여졌거나, 독점 중이 아닐 때 북어가 받아들여지면 팡팡 창이 열린다
      if (msg.interaction === 'pat') notices.push({ kind: 'patMash', reason: 'pat' });
      else if (msg.interaction === 'giveBugeo' && ctx.myExclusive === '')
        notices.push({ kind: 'patMash', reason: 'bugeo' });
      return { progress: next, notices };
    }

    case 'affinityGrant': {
      if (ctx.chased) return { progress: p, notices };
      const r = applyAffinity(p, msg.source, ctx.nowMs);
      if (r.gained > 0) notices.push({ kind: 'gain', amount: r.gained });
      if (r.levelUp) {
        const level = r.levelUp.level;
        notices.push({
          kind: 'levelUp',
          level,
          name: r.levelUp.name,
          unlocked: Object.values(INTERACTIONS)
            .filter((d) => d.minLevel === level)
            .map((d) => d.label),
        });
      }
      return { progress: r.progress, notices };
    }

    case 'catEvent': {
      const e = msg.event;
      if (e.type === 'meow' || e.playerId !== ctx.selfId) return { progress: p, notices };
      if (e.type === 'bite') {
        const part = BITE_PART_NAMES[e.part];
        if (p.biteMarks.includes(e.part)) {
          toast(`앗, 물렸다! (${part})`);
          return { progress: p, notices };
        }
        toast(`새 자국! (${part})`);
        return { progress: { ...p, biteMarks: [...p.biteMarks, e.part], updatedAt: ctx.nowMs }, notices };
      }
      if (e.type === 'hiss') toast('오늘은 기분이 별로인가 봐');
      else if (e.type === 'exclusiveStart')
        toast(e.interaction === 'walk' ? '산책 시작! 이장님이 따라오신다' : '이장님을 안았다');
      else if (e.type === 'exclusiveEnd' && e.reason === 'timeout')
        toast(`${EXCLUSIVE_NAMES[ctx.myExclusive === 'hold' ? 'hold' : 'walk']} 끝!`);
      return { progress: p, notices };
    }

    case 'toast': {
      const t = msg.toast;
      if (t.kind === 'rescued') {
        toast(`${ctx.nameOf(t.params.rescuer)}님이 ${ctx.nameOf(t.params.rescued)}님을 구해 줬다! (367일째의 기적)`);
        return { progress: p, notices };
      }
      if (t.kind === 'chaseReleased') {
        toast('이장님이 만족하셨다');
        return { progress: p, notices };
      }
      const next = applyChaseGiveUpPenalty(p, ctx.nowMs);
      toast(`이장님이 지쳐서 포기하셨다… (친밀도 -${p.affinityPoints - next.affinityPoints})`);
      return { progress: next, notices };
    }
  }
}
