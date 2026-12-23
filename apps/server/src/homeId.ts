import { createHash } from 'node:crypto';

/** 집 주인의 공개 id. 원본 playerId는 비밀이라 되돌릴 수 없는 값만 밖으로 내보낸다 */
export function homeIdOf(playerId: string): string {
  return createHash('sha256').update(`psv-home:${playerId}`).digest('hex').slice(0, 16);
}
