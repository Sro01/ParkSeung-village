import { z } from 'zod';
import { AFFINITY_LEVELS } from './affinity';
import type { AffinitySource } from './affinity';
import { PAT_MAX_TAPS_PER_SEC } from './constants';
import { GENDERS, INTERACTION_IDS, MAP_IDS, ROOM_KINDS } from './ids';
import type { BodyPart, Gender, InteractionId } from './ids';
import { isExclusiveInteraction } from './interactions';
import type { ExclusiveInteractionId } from './interactions';
import { EMOTES, PRESET_PHRASES } from './social';
import { OUTFIT_ITEMS } from './wardrobe';
import type { Outfit, OutfitSlot } from './wardrobe';

/** Colyseus 방 이름(공개 채널·친구 마을 모두). */
export const VILLAGE_ROOM = 'village';

export const CHAT_MAX_LENGTH = 60;

/**
 * 입장 거절 사유. 클라이언트는 `@colyseus/sdk`가 던지는 `MatchMakeError`의 `message`로 구분한다
 * (`code`는 HTTP 상태와 같은 404·400).
 */
export const ROOM_JOIN_ERRORS = {
  NO_VILLAGE: { code: 404, message: 'NO_VILLAGE' },
  BAD_OPTIONS: { code: 400, message: 'BAD_OPTIONS' },
} as const;
export type RoomJoinError = keyof typeof ROOM_JOIN_ERRORS;

/** 같은 플레이어가 다른 연결로 들어와 이전 연결을 끊을 때의 종료 코드(자동 재접속하지 않는다). */
export const ROOM_CLOSE_REPLACED = 4100;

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
  code: z.string().max(32).optional(),
  playerId: z.string().min(1).max(64),
  nickname: z.string().max(64),
  gender: z.enum(GENDERS),
  outfit: outfitSchema,
  level: levelSchema,
  /** 북어를 손에 들고 있는지(기기 저장 신고). 3단계 이상이면 씅질이가 먼저 다가온다 */
  holdingBugeo: z.boolean().optional(),
});
export type JoinOptions = z.infer<typeof joinOptionsSchema>;

const finite = z.number().finite();
const noBody = z.object({}).nullish();

/** 궁디팡팡 결과 상한: 한 번에 60탭, 창은 10초까지 */
export const PAT_RESULT_MAX_TAPS = 60;
export const PAT_RESULT_MAX_WINDOW_MS = 10_000;

/** 클라→서버 메시지. 모양이 틀린 메시지는 서버가 조용히 버린다. */
export const clientMessageSchemas = {
  move: z.object({ x: finite, z: finite, ry: finite }),
  emote: z.object({ id: z.string().refine((id) => EMOTES.some((e) => e.id === id)) }),
  phrase: z.object({ id: z.string().refine((id) => PRESET_PHRASES.some((p) => p.id === id)) }),
  // 정리한 뒤 비거나 60자를 넘으면 틀린 메시지로 본다(빈도 제한 횟수도 쓰지 않는다).
  chat: z.object({
    text: z
      .string()
      .max(CHAT_MAX_LENGTH * 4)
      .transform((text, ctx) => {
        const cleaned = cleanChatText(text);
        if (cleaned === null) ctx.addIssue({ code: 'custom', message: 'empty or too long' });
        return cleaned ?? '';
      }),
  }),
  profile: z.object({ outfit: outfitSchema, level: levelSchema }),
  /** 북어를 들었는지 바뀔 때 */
  holding: z.object({ bugeo: z.boolean() }),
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
} as const;
/** 클라이언트가 보내는 모양. */
export type ClientMessages = {
  [K in keyof typeof clientMessageSchemas]: z.input<(typeof clientMessageSchemas)[K]>;
};

/**
 * 씅질이 이벤트(`@psv/game-core`의 `CatEvent`와 같은 모양). `playerId`는 공개 id다.
 * 서버가 방 전체에 `catEvent`로 그대로 보낸다.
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
export type InteractRejectReason =
  'level' | 'distance' | 'chased' | 'daily' | 'busy' | 'bitten' | 'hissed';

/** 서버→클라 토스트 종류 */
export type ToastMessage =
  | { kind: 'rescued'; params: { rescuer: string; rescued: string } }
  | { kind: 'chaseReleased'; params: Record<string, never> }
  | { kind: 'catGaveUp'; params: Record<string, never> };

/** 서버→클라 메시지. `from`은 보낸 주민의 공개 id(`PlayerState.id`)다. */
export interface ServerMessages {
  phrase: { from: string; id: string };
  chat: { from: string; text: string };
  toast: ToastMessage;
  catEvent: CatEventMessage;
  /** 그 주민에게만: 클라가 `applyAffinity(progress, source, now)`로 자기 진행에 반영한다 */
  affinityGrant: { source: AffinitySource };
  /** 보낸 주민에게만: interact 처리 결과. ok면 씅질이가 받아들였다(북어·츄르는 이때 하나 쓴다) */
  interactResult: { interaction: InteractionId; ok: boolean; reason?: InteractRejectReason };
  /** 이동이 거부됐을 때 그 주민에게만: 서버가 아는 위치로 되돌린다. */
  position: { x: number; z: number; ry: number };
}

// 제어·서식 문자(줄바꿈, 제로폭 공백, 방향 표시 등). 이모지를 잇는 ZWJ(U+200D)는 남긴다.
const CONTROL_CHARS = /(?!\u200d)[\p{C}\p{Zl}\p{Zp}]/gu;

/** 자유 채팅 정리: 제어 문자를 빼고 앞뒤 공백을 지운다. 비거나 60자(코드 포인트)를 넘으면 null. */
export function cleanChatText(text: string): string | null {
  const cleaned = text.replace(CONTROL_CHARS, '').trim();
  const length = [...cleaned].length;
  return length === 0 || length > CHAT_MAX_LENGTH ? null : cleaned;
}
