import { z } from 'zod';
import { AFFINITY_LEVELS } from './affinity';
import { codeInputSchema, homeIdSchema, playerIdSchema } from './api';
import type { AffinitySource } from './affinity';
import { PAT_MAX_TAPS_PER_SEC } from './constants';
import { GENDERS, INTERACTION_IDS, MAP_IDS, ROOM_KINDS } from './ids';
import type { BodyPart, Gender, InteractionId } from './ids';
import { isExclusiveInteraction } from './interactions';
import type { ExclusiveInteractionId } from './interactions';
import { homeLayoutSchema } from './furniture';
import { homeStyleSchema } from './homeStyle';
import { MAPS } from './maps';
import { snowmanLookSchema, type SnowDropRejectReason } from './snow';
import { TREAT_KINDS, type TreatKind } from './treats';
import { EMOTES, PRESET_PHRASES } from './social';
import { OUTFIT_ITEMS } from './wardrobe';
import type { Outfit, OutfitSlot } from './wardrobe';

/** Colyseus 방 이름(공개 채널·친구 마을 모두). */
export const VILLAGE_ROOM = 'village';

/** 자유 채팅 글자 수 상한. 보이는 글자(글자 묶음) 단위로 센다(가족 이모지 하나 = 1자) */
export const CHAT_MAX_LENGTH = 60;
/** 결합 문자를 수백 개 붙인 글자처럼 한 묶음이 끝없이 길어지지 않게 UTF-16 길이로도 막는다 */
export const CHAT_MAX_UNITS = CHAT_MAX_LENGTH * 16;

/**
 * 입장 거절 사유. 클라이언트는 `@colyseus/sdk`가 던지는 `MatchMakeError`의 `message`로 구분한다
 * (`code`는 HTTP 상태와 같은 404·400).
 */
export const ROOM_JOIN_ERRORS = {
  NO_VILLAGE: { code: 404, message: 'NO_VILLAGE' },
  BAD_OPTIONS: { code: 400, message: 'BAD_OPTIONS' },
  /** 친구 마을 101동: 그 마을이 아직 반전 전(공개 채널 101동은 누구나 들어간다) */
  NOT_REVEALED: { code: 403, message: 'NOT_REVEALED' },
  /** 친구 마을 정원(FRIEND_CAPACITY)이 찼다. 같은 마을이 두 방으로 갈라지지 않게 거절한다 */
  VILLAGE_FULL: { code: 409, message: 'VILLAGE_FULL' },
  /** 이벤트 맵: 이벤트가 끝났다 */
  EVENT_ENDED: { code: 403, message: 'EVENT_ENDED' },
  /** 집주인이 그 마을에 자리가 없다(자리 없는 사람의 자기 집도) */
  NO_HOME: { code: 404, message: 'NO_HOME' },
  /** 같은 주소(없으면 같은 playerId)에서 없는 마을 코드를 너무 자주 넣었다(REST와 함께 센다) */
  RATE_LIMITED: { code: 429, message: 'RATE_LIMITED' },
} as const;
export type RoomJoinError = keyof typeof ROOM_JOIN_ERRORS;

/** 같은 플레이어가 다른 연결로 들어와 이전 연결을 끊을 때의 종료 코드(자동 재접속하지 않는다). */
export const ROOM_CLOSE_REPLACED = 4100;
/** 이벤트가 끝나 방을 닫을 때의 종료 코드(자동 재접속하지 않는다). `eventEnded`를 먼저 보내고 잠시 뒤 닫는다 */
export const ROOM_CLOSE_EVENT_ENDED = 4101;

function isItemFor(slot: OutfitSlot, id: string | null): boolean {
  if (id === null) return slot === 'hat';
  return OUTFIT_ITEMS.some((item) => item.id === id && item.slot === slot);
}

const itemId = z.string().max(32);

/** 슬롯마다 OUTFIT_ITEMS에 있는 그 슬롯의 옷인지 확인한다(모자는 없어도 된다). */
export const outfitSchema = z
  .object({ top: itemId, bottom: itemId, hat: itemId.nullable() })
  .refine(
    (o) => isItemFor('top', o.top) && isItemFor('bottom', o.bottom) && isItemFor('hat', o.hat),
  );

/** 성별 전용 옷(체육복 반바지는 남, 분홍 치마는 여)을 다른 성별이 입지 않았는지. */
export function outfitFitsGender(outfit: Outfit, gender: Gender): boolean {
  const worn = [outfit.top, outfit.bottom, outfit.hat];
  return OUTFIT_ITEMS.every(
    (item) => !worn.includes(item.id) || item.gender === 'any' || item.gender === gender,
  );
}

const levelSchema = z.number().int().min(1).max(AFFINITY_LEVELS.length);

/**
 * `joinOrCreate(VILLAGE_ROOM, options)`의 옵션. `exposed`를 보내도 무시한다(서버가 옷으로 계산).
 * 친구 마을은 `code` 필수(소문자·공백·하이픈 허용, 서버가 정규화).
 */
export const joinOptionsSchema = z.object({
  kind: z.enum(ROOM_KINDS),
  map: z.enum(MAP_IDS),
  code: codeInputSchema.optional(),
  /** map이 myroom일 때 들어갈 집(`HouseResident.homeId`). 없으면 내 집 */
  home: homeIdSchema.optional(),
  /** map이 parkseung일 때 방금 나온 집(homeId). 그 집 문 앞에서 시작한다. 틀린 값은 입장을 막지 않고 버린다 */
  fromHome: homeIdSchema.optional().catch(undefined),
  /** 방금 떠나온 맵. 도착한 맵에 그리로 가는 포털이 있으면 그 앞에서 시작한다. 틀린 값은 입장을 막지 않고 버린다 */
  fromMap: z.enum(MAP_IDS).optional().catch(undefined),
  /** 방금 "분신 씅질이"에서 돌아왔다. 박승마을의 게임 아치 앞에서 시작한다. 틀린 값은 입장을 막지 않고 버린다 */
  fromClone: z.boolean().optional().catch(undefined),
  playerId: playerIdSchema,
  nickname: z.string().max(64),
  gender: z.enum(GENDERS),
  outfit: outfitSchema,
  level: levelSchema,
});
export type JoinOptions = z.infer<typeof joinOptionsSchema>;

const noBody = z.object({}).nullish();

/** 궁디팡팡 결과 상한: 한 번에 60탭, 창은 10초까지 */
export const PAT_RESULT_MAX_TAPS = 60;
export const PAT_RESULT_MAX_WINDOW_MS = 10_000;

/** 두 맵 중 가장 긴 변(m). 이동 좌표는 이 안이어야 한다(실제 통행 검사는 서버가 맵별로) */
export const MAP_COORD_MAX = Math.max(
  ...Object.values(MAPS).map((m) => Math.max(m.widthCells, m.depthCells) * m.cellSize),
);
const TAU = Math.PI * 2;
const coord = z.number().min(0).max(MAP_COORD_MAX);

/** 가구나 소품이 아니라 서 있던 바닥에 앉는 자리. 몇 명이든 저마다 제자리에 앉는다 */
export const GROUND_SEAT = 'ground';

/** 클라→서버 메시지. 모양이 틀린 메시지는 서버가 조용히 버린다. */
export const clientMessageSchemas = {
  /** ry는 ±2π 안만 받고 [-π, π]로 접는다(float32 동기화에서 ±Infinity가 되는 값을 막는다) */
  move: z.object({
    x: coord,
    z: coord,
    ry: z
      .number()
      .min(-TAU)
      .max(TAU)
      .transform((ry) => Math.atan2(Math.sin(ry), Math.cos(ry))),
  }),
  emote: z.object({ id: z.string().refine((id) => EMOTES.some((e) => e.id === id)) }),
  phrase: z.object({ id: z.string().refine((id) => PRESET_PHRASES.some((p) => p.id === id)) }),
  // 정리한 뒤 비거나 60자를 넘으면 틀린 메시지로 본다(빈도 제한 횟수도 쓰지 않는다).
  chat: z.object({
    text: z
      .string()
      .max(CHAT_MAX_UNITS)
      .transform((text, ctx) => {
        const cleaned = cleanChatText(text);
        if (cleaned === null) ctx.addIssue({ code: 'custom', message: 'empty or too long' });
        return cleaned ?? '';
      }),
  }),
  /** gender는 성별을 바꿨을 때(설정). 없으면 지금 성별 그대로 */
  profile: z.object({
    outfit: outfitSchema,
    level: levelSchema,
    gender: z.enum(GENDERS).optional(),
  }),
  /** 곁에 없으면 씅질이가 걸어온 뒤에 `interactResult`로 답한다 */
  interact: z.object({ interaction: z.enum(INTERACTION_IDS) }),
  /** 궁디팡팡 연타 결과(추격 해제·요구 달래기) */
  patResult: z
    .object({
      taps: z.number().int().min(0).max(PAT_RESULT_MAX_TAPS),
      windowMs: z.number().int().min(1).max(PAT_RESULT_MAX_WINDOW_MS),
    })
    .refine((m) => m.taps <= (PAT_MAX_TAPS_PER_SEC * m.windowMs) / 1000),
  requestExclusive: z.object({
    kind: z
      .enum(INTERACTION_IDS)
      .refine((id): id is ExclusiveInteractionId => isExclusiveInteraction(id)),
  }),
  endExclusive: noBody,
  /** 요구("북어!")를 무시하기로 함 → 추격 시작 */
  ignoreDemand: noBody,
  /** 마이룸 주인만: 가구 배치 전체와 벽지·바닥·액자. 서버가 배치 규칙으로 거른 뒤 함께 있는 모두에게 보인다 */
  homeLayout: z.object({ layout: homeLayoutSchema, style: homeStyleSchema }),
  /** 앉거나 눕거나 그네를 타는 자리(game-core SeatSpot.key 또는 GROUND_SEAT). null이면 일어난다 */
  seat: z.object({ seat: z.string().max(40).nullable() }),
  /** 마이룸의 누구나: 불·가전 켜고 끄기. id는 switchable 가구 또는 ROOM_LIGHT_ID */
  switchLight: z.object({ id: z.string().max(32), on: z.boolean() }),
  /** 마이룸 주인만(친밀도 마지막 단계): 씅질이를 부르거나(true) 배웅한다 */
  inviteCat: z.object({ here: z.boolean() }),
  /** 친구 마을의 박승마을에서만: 이 집에 문패를 건다(이미 자리가 있으면 이사). 답은 `claimResult` */
  claimHouse: z.object({
    house: z
      .number()
      .int()
      .min(0)
      .max(MAPS.parkseung.houses.length - 1),
  }),
  /** 뛰어올랐다. 높이는 싣지 않고 받는 쪽이 game-core `jumpHeight`로 그린다 */
  jump: noBody,
  /** 이하 눈 놀이 맵(`MapDef.snow`)에서만. ry = 던지는 방향(라디안), lift = 올려(+)·내려(-) 던지는 정도. 빠르기는 고정이라 싣지 않는다 */
  throwSnow: z.object({ ry: z.number().min(-TAU).max(TAU), lift: z.number().min(-1).max(1) }),
  /** 눈덩이를 굴리기 시작한다. 크기는 서버가 걸은 거리로 정한다(`PlayerState.roll`) */
  rollSnow: noBody,
  /**
   * 굴리기를 그만한다: 손 닿는 곳에 덜 쌓인 눈사람이 있으면 그 위에 쌓고, 아니면 앞에 놓는다.
   * discard면 세우기에 작은 덩이는 없앤다. 이 표시와 TOO_SMALL 거절은 표시를 모르는 옛 클라이언트 전용이라, 배포가 끝나면 지우고 늘 없앤다
   */
  dropSnow: z.object({ discard: z.boolean().optional() }).nullish(),
  /** 2단 이상인 곁의 눈사람을 꾸민다(누구나) */
  decorateSnowman: z.object({ id: z.string().max(32), look: snowmanLookSchema }),
  /** 간식이 있는 맵(`MapDef.treats`)에서만: 마시멜로를 불에 대거나 핫초코를 받는다 */
  takeTreat: z.object({ kind: z.enum(TREAT_KINDS) }),
  /** 마시멜로는 먹고, 핫초코는 한 모금 마신다 */
  eatTreat: noBody,
  /** 들고 있는 간식을 치운다. 치우기 버튼이 있는 옛 클라이언트 전용. 배포가 끝나면 지운다 */
  stowTreat: noBody,
  /** 처음 세운 사람만: 곁의 눈사람을 치운다 */
  removeSnowman: z.object({ id: z.string().max(32) }),
} as const;
/** 클라이언트가 보내는 모양. */
export type ClientMessages = {
  [K in keyof typeof clientMessageSchemas]: z.input<(typeof clientMessageSchemas)[K]>;
};

/**
 * 씅질이 이벤트. 정의는 여기 한 곳이고 `@psv/game-core`는 같은 것을 `CatEvent`로 다시 내보낸다.
 * `playerId`는 공개 id다. 서버가 방 전체에 `catEvent`로 그대로 보낸다.
 */
export type CatEventMessage =
  | { type: 'demand'; playerId: string }
  | { type: 'chaseStart'; playerId: string }
  | { type: 'chaseEnd'; playerId: string; reason: 'released' | 'gaveUp' | 'left' }
  | { type: 'bite'; playerId: string; part: BodyPart }
  | { type: 'hiss'; playerId: string }
  | { type: 'exclusiveStart'; playerId: string; interaction: ExclusiveInteractionId }
  | { type: 'exclusiveEnd'; playerId: string; reason: 'timeout' | 'ended' | 'left' }
  | { type: 'meow' };

/** 상호작용이 받아들여지지 않은 까닭 */
export type InteractRejectReason = 'level' | 'distance' | 'chased' | 'busy' | 'bitten' | 'hissed';

/** 서버→클라 토스트 종류 */
export type ToastMessage =
  | { kind: 'rescued'; params: { rescuer: string; rescued: string } }
  | { kind: 'chaseReleased'; params: Record<string, never> }
  | { kind: 'catGaveUp'; params: Record<string, never> };

/** 자리를 못 잡은 까닭. TAKEN: 다른 사람이 살아 자리 규칙(canClaimHouse)에 걸렸다, REJECTED: 그 밖(거리, 공개 채널 등) */
export type ClaimRejectReason = 'TAKEN' | 'REJECTED';

/** 서버→클라 메시지. `from`은 보낸 주민의 공개 id(`PlayerState.id`)다. */
export interface ServerMessages {
  phrase: { from: string; id: string };
  chat: { from: string; text: string };
  toast: ToastMessage;
  catEvent: CatEventMessage;
  /** 그 주민에게만: 클라가 `applyAffinity(progress, source, now)`로 자기 진행에 반영한다 */
  affinityGrant: { source: AffinitySource };
  /**
   * 보낸 주민에게만: interact·requestExclusive 처리 결과. ok면 씅질이가 받아들였다(북어·츄르는 이때 하나 쓴다).
   * 독점(walk·hold)은 추첨이 끝난 틱에 한 번만 온다: 당첨자만 ok, 진 사람은 ok:false·busy.
   */
  interactResult: { interaction: InteractionId; ok: boolean; reason?: InteractRejectReason };
  /** 보낸 주민에게만: claimHouse 처리 결과. 이미 내 자리인 집이면 ok다. 거절돼도 원래 자리는 그대로 */
  claimResult:
    { house: number; ok: true } | { house: number; ok: false; reason: ClaimRejectReason };
  /** 이동이 거부됐을 때 그 주민에게만: 서버가 아는 위치로 되돌린다. */
  position: { x: number; z: number; ry: number };
  /** 그 마을 10판째: 지금 접속 중인 모두가 동시에 반전 연출을 시작한다(마을마다 한 번) */
  reveal: { code: string };
  /** 누가 뛰어올랐다(본인에게는 보내지 않는다) */
  jump: { from: string };
  /** 눈덩이가 손을 떠났다. 길은 game-core `snowballAt`으로 그린다. snowHit과 함께 `packSnow`로 줄여 보낸다 */
  snowThrown: {
    id: number;
    from: string;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
  };
  /**
   * 눈덩이가 사람·눈사람에 맞았거나 손을 떠나지 못했다(땅·벽에 닿은 것은 화면이 길로 안다).
   * target = 맞은 주민의 공개 id(사람이 아니면 ''), froze = 이 한 방으로 눈사람이 됐다
   */
  snowHit: { id: number; x: number; y: number; z: number; target: string; froze: boolean };
  /** 보낸 주민에게만: dropSnow가 덩이를 놓지 못했다. 덩이는 계속 굴린다 */
  dropRejected: { reason: SnowDropRejectReason };
  /** 누가 한 입 먹었다. level = 먹기 직전의 `PlayerState.treatLevel` */
  treatEaten: { from: string; kind: TreatKind; level: number };
  /** 이벤트가 끝났다: 클라이언트는 박승마을로 돌아간다. 남은 연결은 곧 ROOM_CLOSE_EVENT_ENDED로 닫힌다 */
  eventEnded: Record<string, never>;
}

// 제어·서식 문자(줄바꿈, 제로폭 공백, 방향 표시 등). 이모지를 잇는 ZWJ(U+200D)는 남긴다.
const CONTROL_CHARS = /(?!\u200d)[\p{C}\p{Zl}\p{Zp}]/gu;
// Intl.Segmenter가 없을 때 앞 글자에 붙이는 것: 결합 문자(변형 선택자 포함)·피부색·ZWJ·태그 문자
const EXTEND = /\p{M}|\p{Emoji_Modifier}|\u200d|[\u{e0020}-\u{e007f}]/u;

let segmenter: Intl.Segmenter | null = null;

/** 글자 묶음(사람이 한 글자로 보는 단위)으로 나눈다. 클라이언트 입력창과 서버가 같은 기준으로 센다 */
function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter === 'function') {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  const out: string[] = [];
  let joinNext = false;
  for (const ch of text) {
    if (out.length > 0 && (joinNext || EXTEND.test(ch))) out[out.length - 1] += ch;
    else out.push(ch);
    joinNext = ch === '\u200d';
  }
  return out;
}

/** 자유 채팅 정리: 제어 문자를 빼고 앞뒤 공백을 지운다. 비거나 60자(글자 묶음)·UTF-16 상한을 넘으면 null. */
export function cleanChatText(text: string): string | null {
  const cleaned = text.replace(CONTROL_CHARS, '').trim();
  const length = graphemes(cleaned).length;
  return length === 0 || length > CHAT_MAX_LENGTH || cleaned.length > CHAT_MAX_UNITS
    ? null
    : cleaned;
}

/** 입력창용: 60자(글자 묶음)·UTF-16 상한 안에 드는 앞부분만 남긴다. 글자 묶음 중간에서는 자르지 않는다 */
export function clampChatText(text: string): string {
  let kept = '';
  let count = 0;
  for (const g of graphemes(text)) {
    if (count === CHAT_MAX_LENGTH || kept.length + g.length > CHAT_MAX_UNITS) break;
    kept += g;
    count++;
  }
  return kept;
}
