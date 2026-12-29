import {
  affinityGain,
  applyAffinity,
  applyChaseGiveUpPenalty,
  BUGEO_PRICE,
  levelForPoints,
  type HouseAction,
} from '@psv/game-core';
import {
  EMPTY_STATUS,
  type FloatSpot,
  type FloatUse,
  type SceneStatus,
} from '@/render/sandbox/sandboxRules';
import { josaIGa } from '@/text/josa';
import { shortName } from '@/text/shortName';
import {
  AFFINITY_LEVELS,
  CHASE_GIVEUP_MS,
  HOUSE_PRICE,
  INTERACTIONS,
  MINIGAMES,
  VILLAGE_DECORATIONS,
  type AffinitySource,
  type BodyPart,
  type CatEventMessage,
  type InteractionDef,
  type InteractionId,
  type InteractRejectReason,
  type MapId,
  type PlayerProgress,
  type PortalMap,
  type TreatKind,
  type RoomKind,
  type ToastMessage,
} from '@psv/shared';

/**
 * 씅질이 상호작용의 순수 규칙: 메뉴 항목, 씅질이 버튼, 물건·장소 버튼, E키 순서, 서버 메시지 → 내 진행·알림.
 * 저장소(`@/store/cat`)가 이 함수들을 부르고, 화면은 저장소만 읽는다.
 */

export const BITE_PART_NAMES: Readonly<Record<BodyPart, string>> = {
  leftArm: '왼팔',
  rightArm: '오른팔',
  leftLeg: '왼다리',
  rightLeg: '오른다리',
  neck: '목',
};

export const ITEM_NAMES = { bugeo: '북어', churu: '츄르' } as const;

const levelName = (level: number) => AFFINITY_LEVELS.find((l) => l.level === level)?.name ?? '';

// ---- 상호작용 메뉴 ----

export interface MenuContext {
  progress: PlayerProgress;
  nowMs: number;
  chased: boolean;
  /** 내가 데려간 독점 */
  myExclusive: SceneStatus['exclusive'];
  /** 답을 기다리는 상호작용 */
  pending: InteractionId | null;
  /** 마이룸 안(친밀도가 오르지 않는다) */
  home: boolean;
}

export interface MenuItem {
  id: InteractionId;
  label: string;
  /** 칸에 쓰는 짧은 이름 */
  shortLabel: string;
  /** interact = 짧은 상호작용, request = 독점 요청, end = 내 독점 그만하기 */
  kind: 'interact' | 'request' | 'end';
  enabled: boolean;
  /** 단계가 모자라 잠김(흐리게) */
  locked: boolean;
  /** 열리는 단계 */
  minLevel: number;
  /** 오늘은 친밀도가 더 오르지 않는다 */
  spent: boolean;
  /** 가진 것이 없어 고르면 씅코인으로 사서 드린다 */
  buys: boolean;
  /** 막힌 이유·상태 한 줄 */
  note: string | null;
  /** 지금 받으면 실제로 오르는 친밀도(오늘 횟수·상한 반영). 잠김·그만하기·오늘 더 못 받으면 0 */
  gain: number;
  /** 아이템이 필요한 상호작용의 보유 수 */
  count: number | null;
  needsItem: InteractionDef['needsItem'];
}

/** 정의 목록을 그대로 돌며 항목을 만든다(정의를 더하면 메뉴에 자동으로 나온다). "그만하기"만 맨 앞으로 온다 */
export function interactionMenu(defs: readonly InteractionDef[], ctx: MenuContext): MenuItem[] {
  const { progress: p, chased, myExclusive, pending } = ctx;
  const level = levelForPoints(p.affinityPoints).level;
  const items: MenuItem[] = [];
  for (const def of defs) {
    // 쫓기는 중에는 북어(아이템을 드리는 것)만 받아 주신다
    if (chased && def.needsItem !== 'bugeo') continue;
    const ending = def.exclusive && myExclusive === def.id;
    const count = def.needsItem ? p[def.needsItem] : null;
    let block: string | null = null;
    const locked = !ending && level < def.minLevel;
    if (locked) block = `${levelName(def.minLevel)}부터`;
    const buys = !locked && def.needsItem === 'bugeo' && count === 0 && p.coin >= BUGEO_PRICE;
    if (!locked && !ending && count === 0 && def.needsItem && !buys)
      block = `${ITEM_NAMES[def.needsItem]}가 없어요`;
    // 하루 횟수나 하루 상한을 다 써도 할 수 있다. 친밀도만 더 오르지 않는다는 것을 알린다.
    // 쫓기는 중과 마이룸에서는 친밀도가 오르지 않으니(서버도 주지 않는다) 안내하지 않는다
    const counted = !ending && !locked && !chased && !ctx.home;
    const gain = counted ? affinityGain(p, def.id, ctx.nowMs) : 0;
    const spent = counted && gain === 0;
    let note = block ?? (buys ? `🪙${BUGEO_PRICE}로 사서 드려요` : spent ? '친밀도는 내일' : null);
    if (pending) note = pending === def.id ? '요청 중…' : note;
    items.push({
      id: def.id,
      label: ending ? (def.stopLabel ?? `${def.shortLabel} 그만하기`) : def.label,
      shortLabel: ending ? (def.stopLabel ?? `${def.shortLabel} 그만`) : def.shortLabel,
      kind: ending ? 'end' : def.exclusive ? 'request' : 'interact',
      enabled: pending === null && (ending || block === null),
      locked,
      minLevel: def.minLevel,
      spent,
      buys,
      note,
      gain,
      count,
      needsItem: def.needsItem,
    });
  }
  // 줄을 밀지 않아도 바로 내려놓을 수 있게
  return items.sort((a, b) => Number(b.kind === 'end') - Number(a.kind === 'end'));
}

export { EMPTY_STATUS };
export type { SceneStatus };

// ---- 씅질이 버튼 ----

export interface CatAction {
  /** menu = 씅질이 메뉴 열기 */
  kind: 'menu' | 'giveBugeo' | 'patMash';
  label: string;
  disabled: boolean;
  hint: string | null;
}

/** 씅질이 버튼 하나: 쫓기거나 요구받으면 곁에서 북어 드리기(드린 뒤에는 궁디팡팡), 아니면 메뉴 */
export function decideCatAction(
  s: SceneStatus,
  ctx: { bugeo: number; coin: number; chasePatReady: boolean; statueReady: boolean },
): CatAction | null {
  if (s.frozen) return null;
  if (s.nearCat && s.chased && ctx.chasePatReady)
    return { kind: 'patMash', label: '궁디팡팡!', disabled: false, hint: null };
  if (s.nearCat && (s.chased || s.demandedMe)) return giveBugeoAction(ctx, s.chased);
  return s.canCallCat ? { kind: 'menu', label: '씅질이', disabled: false, hint: null } : null;
}

// ---- 물건·장소 버튼 ----

export type FloatAction = FloatUse & {
  /** 자리가 아니라 물건마다 하나다. 가까운 자리가 바뀌어도 누르던 버튼이 새로 그려지지 않게 */
  key: string;
  /** 접근성 이름 */
  label: string;
  /** 화면에 쓰는 이름. null이면 아이콘만 */
  text: string | null;
  disabled: boolean;
  /** 누를 수 없는 까닭 */
  hint: string | null;
};

const THING_LABELS = {
  sit: '앉기',
  lie: '눕기',
  swing: '그네 타기',
  switchOn: '켜기',
  switchOff: '끄기',
} as const;

const TREAT_LABELS: Readonly<Record<TreatKind, string>> = {
  marshmallow: '마시멜로 굽기',
  cocoa: '핫초코 받기',
};

export const CHASED_ENTRANCE_HINT = '이장님이 따라와서 못 들어가요';
const CHASED_PORTAL_HINT = '이장님이 따라와서 못 가요';
const PORTAL_LABELS: Readonly<Record<PortalMap, string>> = {
  dong101: '101동 앞마당으로',
  parkseung: '박승마을로',
  xmas: '크리스마스 마을로',
};
// 버튼 이름표 폭에 한 줄로 들어가는 닉네임 길이
const HOUSE_NAME_MAX = 6;

/** 집 앞 버튼과 집 목록이 함께 쓴다 */
export const ENTER_MY_HOME = '내 집 들어가기';

function houseLabel(action: HouseAction): string {
  switch (action.kind) {
    case 'buy':
      return `이 집 사기 · ${HOUSE_PRICE}`;
    case 'settle':
      return '이 집으로 정하기';
    case 'move':
      return '이 집으로 이사하기';
    case 'enter':
      return ENTER_MY_HOME;
    case 'visit': {
      const { nickname, visitors } = action.resident;
      const inside = visitors > 0 ? ` · ${visitors}명` : '';
      return `${shortName(nickname, HOUSE_NAME_MAX)}네 놀러 가기${inside}`;
    }
    case 'list':
      return '집 들어가기';
  }
}

export const missingCoinHint = (missing: number) => `씅코인 ${missing}개가 더 필요해요`;

/** 집 앞 버튼. 누를 수 없으면 hint가 까닭이다 */
function houseButton(action: HouseAction, { chased, claiming }: FloatContext) {
  const missing = action.kind === 'buy' ? action.missing : 0;
  const label = houseLabel(action);
  return {
    label,
    text: label,
    hint: chased
      ? CHASED_ENTRANCE_HINT
      : claiming
        ? '문패를 거는 중이에요…'
        : missing > 0
          ? missingCoinHint(missing)
          : null,
  };
}

/** 북어도 살 씅코인도 없을 때의 안내(버튼·배너 공용). statueReady = 지금 맵 석상에서 오늘 받을 수 있다 */
export function noBugeoHint(statueReady: boolean, chased = true): string {
  if (statueReady) return '북어가 없어요… 석상에서 씅코인을 받아 사자';
  // 요구는 버티면 추격으로 바뀌므로 버티라고 하지 않는다
  return chased
    ? `북어가 없어요… 메뉴 → 옷장 → 간식에서 사거나 ${CHASE_GIVEUP_MS / 1000}초 버티자`
    : '북어가 없어요… 메뉴 → 옷장 → 간식에서 사자';
}

function giveBugeoAction(
  { bugeo, coin, statueReady }: { bugeo: number; coin: number; statueReady: boolean },
  chased: boolean,
): CatAction {
  const canBuy = bugeo <= 0 && coin >= BUGEO_PRICE;
  const empty = bugeo <= 0 && !canBuy;
  return {
    kind: 'giveBugeo',
    label: canBuy ? '북어 사서 드리기' : '북어 드리기',
    disabled: empty,
    hint: empty ? noBugeoHint(statueReady, chased) : null,
  };
}

export interface FloatContext {
  chased: boolean;
  /** 지금 맵의 석상에서 오늘 씅코인을 받을 수 있다 */
  statueReady: boolean;
  /** 그 문 앞에서 할 수 있는 일. 집이 장식인 공개 채널은 null */
  houseAt(house: number): HouseAction | null;
  /** 자리 신청의 답을 기다린다 */
  claiming: boolean;
}

const icon = (label: string, hint: string | null = null) => ({ label, text: null, hint });

function floatFace(spot: FloatUse, ctx: FloatContext) {
  switch (spot.kind) {
    case 'portal': {
      const label = PORTAL_LABELS[spot.target];
      return { label, text: label, hint: ctx.chased ? CHASED_PORTAL_HINT : null };
    }
    case 'house': {
      const action = ctx.houseAt(spot.target);
      return action && houseButton(action, ctx);
    }
    case 'minigame': {
      const { name } = MINIGAMES[spot.target];
      return {
        label: `${name} 시작`,
        text: name,
        hint: ctx.chased ? CHASED_ENTRANCE_HINT : null,
      };
    }
    case 'clone':
      return {
        label: '분신 씅질이 들어가기',
        text: '분신 씅질이',
        hint: ctx.chased ? CHASED_ENTRANCE_HINT : null,
      };
    case 'statue':
      return icon('씅코인 받기', ctx.statueReady ? null : '내일 또 받을 수 있어요');
    case 'snowman':
      return icon('눈사람 꾸미기');
    case 'treat':
      return icon(TREAT_LABELS[spot.target]);
    default:
      return icon(THING_LABELS[spot.kind]);
  }
}

/** 씬이 찾은 물건·장소에 붙일 버튼. 할 일이 없으면 null */
export function floatAction(spot: FloatSpot, ctx: FloatContext): FloatAction | null {
  const face = floatFace(spot, ctx);
  return face && { ...spot, ...face, disabled: face.hint !== null };
}

/** 저장소에 바뀔 때만 쓰려고 내용으로 비교한다 */
export function sameFloatActions(a: readonly FloatAction[], b: readonly FloatAction[]): boolean {
  return (
    a.length === b.length &&
    a.every((f, i) => {
      const g = b[i];
      return (
        f.key === g?.key &&
        f.kind === g.kind &&
        f.target === g.target &&
        f.label === g.label &&
        f.hint === g.hint
      );
    })
  );
}

// ---- 행동 키(E) ----

/**
 * E키가 누를 것: 'menu'(열린 씅질이 메뉴 닫기), 'cat', 'treat'(손에 든 간식 먹기) 또는 떠 있는 버튼의 key.
 * 순서는 열린 메뉴 닫기 > 북어·궁디팡팡 > 포털 > 손에 든 간식 > 다른 장소 > 곁의 씅질이 > 가구·소품 > 조금 떨어진 씅질이.
 * 누를 수 없는 버튼은 건너뛴다. 화면의 "E" 표시도 이 답을 따른다
 */
export function actKeyTarget({
  menuOpen,
  catAction,
  pending,
  status,
  floats,
}: {
  menuOpen: boolean;
  catAction: CatAction | null;
  /** 씅질이의 답을 기다리는 중 */
  pending: boolean;
  status: Pick<SceneStatus, 'nearCat' | 'treat'>;
  floats: readonly FloatAction[];
}): string | null {
  if (menuOpen) return 'menu';
  const cat = catAction !== null && !catAction.disabled;
  // 북어를 드리고 답을 기다리는 동안 한 번 더 눌러도 다른 버튼으로 새지 않는다
  if (cat && catAction.kind !== 'menu') return pending ? null : 'cat';
  const [first] = floats.filter((f) => !f.disabled);
  if (status.treat && first?.kind !== 'portal') return 'treat';
  const callable = cat && !pending;
  if (first && !(first.kind in THING_LABELS && callable && status.nearCat)) return first.key;
  return callable ? 'cat' : null;
}

// ---- 마을 장식·반전 ----

/** 새로 생긴 장식 안내. 모르는 id면 null */
export function decorationToast(id: string): string | null {
  const def = VILLAGE_DECORATIONS.find((d) => d.id === id);
  return def ? `마을에 ${def.name}${josaIGa(def.name)} 생겼다!` : null;
}

export interface RevealContext {
  /** live = 접속 중 reveal 메시지, enter = 들어와서 반전된 마을을 봄 */
  trigger: 'live' | 'enter';
  kind: RoomKind;
  map: MapId;
  /** 방의 마을 코드(공개 채널은 빈 값) */
  code: string;
  revealed: boolean;
  /** 진행의 revealSeen(연출을 끝까지 본 마을) */
  revealSeen: readonly string[];
  /** 이번 접속에서 이미 시작한 마을 */
  handled: ReadonlySet<string>;
}

/**
 * 반전 연출을 틀지: 친구 마을의 박승마을 방에서, 아직 본 적 없는 마을이면 한 번.
 * 접속 중 reveal은 상태의 revealed보다 먼저 올 수 있어 따로 본다
 */
export function revealDecision(c: RevealContext): boolean {
  if (c.kind !== 'friend' || c.map !== 'parkseung' || !c.code) return false;
  if (c.handled.has(c.code) || c.revealSeen.includes(c.code)) return false;
  return c.trigger === 'live' || c.revealed;
}

// ---- 서버 메시지 → 내 진행·알림 ----

export type CatMessage =
  | {
      type: 'interactResult';
      interaction: InteractionId;
      ok: boolean;
      reason?: InteractRejectReason;
    }
  | { type: 'affinityGrant'; source: AffinitySource }
  | { type: 'catEvent'; event: CatEventMessage }
  | { type: 'toast'; toast: ToastMessage };

export type CatNotice =
  | { kind: 'toast'; text: string }
  | { kind: 'gain'; amount: number }
  | { kind: 'levelUp'; level: number; name: string; unlocked: string[]; coin: number }
  /** 팡팡 창이 열렸다: 연타 UI를 띄운다 */
  | { kind: 'patMash'; reason: 'pat' | 'bugeo' };

export interface FlowContext {
  nowMs: number;
  selfId: string | null;
  chased: boolean;
  myExclusive: SceneStatus['exclusive'];
  /** 공개 id → 닉네임 */
  nameOf(id: string): string;
}

const REJECT_TEXT: Readonly<Record<InteractRejectReason, ((id: InteractionId) => string) | null>> =
  {
    level: (id) => `${levelName(INTERACTIONS[id].minLevel)}가 되면 할 수 있어요`,
    distance: () => '조금 더 가까이 가 보자',
    chased: () => '쫓기는 중엔 북어만 드릴 수 있어요',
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
      if (!r.levelUp) return { progress: r.progress, notices };
      const level = r.levelUp.level;
      notices.push({
        kind: 'levelUp',
        level,
        name: r.levelUp.name,
        unlocked: Object.values(INTERACTIONS)
          .filter((d) => d.minLevel === level)
          .map((d) => d.label),
        coin: r.bonusCoin,
      });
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
        return {
          progress: { ...p, biteMarks: [...p.biteMarks, e.part], updatedAt: ctx.nowMs },
          notices,
        };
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
        toast(
          `${ctx.nameOf(t.params.rescuer)}님이 ${ctx.nameOf(t.params.rescued)}님을 구해 줬다! (367일째의 기적)`,
        );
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
