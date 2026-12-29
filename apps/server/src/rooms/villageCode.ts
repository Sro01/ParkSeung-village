import { ServerError, type AuthContext } from '@colyseus/core';
import {
  isNicknameAllowed,
  normalizeCode,
  outfitFitsGender,
  ROOM_JOIN_ERRORS,
  VILLAGE_CODE_LENGTH,
  type JoinOptions,
  type RoomJoinError,
} from '@psv/shared';
import type { Db } from '../db/database';
import { getVillage, type Village } from '../db/villages';
import { clientAddress, PEER_ADDRESS_HEADER, type KeyedLimiter } from '../rateLimit';

// 마을 방과 게임 방의 onAuth가 함께 쓰는 입장 검사

export function joinError(kind: RoomJoinError): ServerError {
  const e = ROOM_JOIN_ERRORS[kind];
  return new ServerError(e.code, e.message);
}

/** 방 입장과 REST가 함께 쓰는 마을 코드 대입 막기 */
export interface CodeGuard {
  codeGuesses: KeyedLimiter;
  trustProxy: boolean;
}

/** 다듬은 닉네임. 닉네임이나 옷이 틀리면 거절한다 */
export function checkResident({
  nickname: raw,
  gender,
  outfit,
}: Pick<JoinOptions, 'nickname' | 'gender' | 'outfit'>): string {
  const nickname = raw.trim();
  if (!isNicknameAllowed(nickname) || !outfitFitsGender(outfit, gender))
    throw joinError('BAD_OPTIONS');
  return nickname;
}

/** 있는 마을의 정규화된 코드와 그 마을. 없는 코드를 넣은 횟수를 주소마다 센다 */
export function checkVillageCode(
  db: Db,
  guard: CodeGuard,
  context: AuthContext,
  { code: raw = '', playerId }: Pick<JoinOptions, 'code' | 'playerId'>,
): { code: string; village: Village } {
  const { headers } = context;
  const peer = headers.get(PEER_ADDRESS_HEADER) || undefined;
  const address = clientAddress((name) => headers.get(name), peer, guard.trustProxy);
  // 주소를 모르면(index.ts를 거치지 않은 연결) playerId로라도 센다
  const key = address ?? `player:${playerId}`;
  const now = Date.now();
  if (guard.codeGuesses.blocked(key, now)) throw joinError('RATE_LIMITED');
  const code = normalizeCode(raw, VILLAGE_CODE_LENGTH);
  const village = code === null ? null : getVillage(db, code);
  // 없는 코드로 새 마을을 몰래 만들지 않는다. 형식이 틀린 코드도 같은 "없는 마을"이다.
  if (code === null || !village) {
    guard.codeGuesses.take(key, now);
    throw joinError('NO_VILLAGE');
  }
  return { code, village };
}
