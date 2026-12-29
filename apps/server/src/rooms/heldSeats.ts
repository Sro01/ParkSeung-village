import type { Client, ClientPrivate, Deferred, Room } from '@colyseus/core';

interface HeldSeat {
  /** 첫 끊김부터 센 유예가 끝나는 때(performance.now) */
  endsAt: number;
  /** 돌아오기를 기다리는 중. 돌아왔으면 null */
  waiting: Deferred<Client> | null;
}

/**
 * 연결이 끊긴 자리를 유예 동안 지킨다. Colyseus는 다시 붙다가 입장 확인 전에 또 끊긴 자리를 바로 버리므로,
 * 완전히 돌아올 때까지는 첫 끊김부터 센 유예를 이어 쓴다
 */
export class HeldSeats {
  readonly #room: Room;
  /** 키 = 세션 id */
  readonly #seats = new Map<string, HeldSeat & { token: string }>();

  constructor(room: Room) {
    this.#room = room;
  }

  /** onDrop에서. 돌아오지 않은 채 유예가 끝나거나 한 번도 완전히 들어온 적이 없으면 expired를 부른다 */
  hold(client: Client, graceSec: number, expired: () => void): void {
    const { sessionId, reconnectionToken: token } = client;
    const inner = client as Client & ClientPrivate;
    const before = this.#seats.get(sessionId);
    // 입장 확인을 마치면 Colyseus가 비우는 칸이다
    const joined = inner._enqueuedMessages === undefined;
    const now = performance.now();
    const endsAt = before && !joined ? before.endsAt : now + graceSec * 1000;
    // 전에 들어왔던 사람이면 allowReconnection이 거절하지 않게 한다
    if (before) (inner as { _enqueuedMessages?: unknown })._enqueuedMessages = undefined;
    const waiting = this.#room.allowReconnection(client, Math.max(0, endsAt - now) / 1000);
    waiting.catch(expired);
    // 거절될 때는 reject가 없는 보통 Promise가 온다
    this.#seats.set(sessionId, { token, endsAt, waiting: 'reject' in waiting ? waiting : null });
  }

  /** onReconnect에서. 새 토큰을 받기 전에 또 끊겨도 돌아올 수 있게 처음 토큰을 계속 쓴다 */
  resume(client: Client): void {
    const seat = this.#seats.get(client.sessionId);
    if (!seat) return;
    seat.waiting = null;
    client.reconnectionToken = seat.token;
  }

  /** 자리를 비울 때. 기다리던 재접속은 거절된다 */
  release(sessionId: string): void {
    this.#seats.get(sessionId)?.waiting?.reject(new Error('released'));
    this.#seats.delete(sessionId);
  }

  /** 재접속을 기다리는 자리 수 */
  get waiting(): number {
    return [...this.#seats.values()].filter((s) => s.waiting).length;
  }
}
