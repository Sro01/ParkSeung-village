/** 주민이 머무는 방(마을·마이룸·분신 씅질이) */
export interface ResidentRoom {
  /** 그 사람의 자리를 바로 정리하고 연결을 끊는다 */
  evict(playerId: string): void;
  /** 이 방에 있는 그 사람의 닉네임 */
  nicknameOf(playerId: string): string | undefined;
}

// 같은 프로세스 안에서 playerId가 지금 머무는 방. 한 사람은 한 방에만 있다.
const activeRooms = new Map<string, ResidentRoom>();

export const roomOf = (playerId: string): ResidentRoom | undefined => activeRooms.get(playerId);

/** 다른 연결로 머물던 자리를 정리하고 이 방에 머문다고 적는다. 같은 방의 옛 자리도 정리되므로 새 자리를 만들기 전에 부른다 */
export function enterRoom(playerId: string, room: ResidentRoom): void {
  activeRooms.get(playerId)?.evict(playerId);
  activeRooms.set(playerId, room);
}

/** 그사이 다른 방에 들어갔으면 그대로 둔다 */
export function exitRoom(playerId: string, room: ResidentRoom): void {
  if (activeRooms.get(playerId) === room) activeRooms.delete(playerId);
}
