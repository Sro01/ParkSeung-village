import { isXmasOpen } from '@psv/shared';

const CHECK_MS = 1_000;
/** 끝났다고 알린 뒤 남은 연결을 끊기까지. 그동안 클라이언트가 스스로 박승마을로 돌아간다 */
export const EVENT_CLOSE_MS = 10_000;

interface EventRoomPort {
  now(): number;
  /** 이벤트가 끝난 순간 한 번 */
  ended(): void;
  /** 남은 연결을 끊을 때 */
  close(): void;
}

/** 이벤트 방의 끝을 지켜본다. 몇 주짜리 타이머는 32비트를 넘고 시계 보정을 놓치므로 매초 시각을 본다 */
export class EventClock {
  readonly #timer: NodeJS.Timeout;
  readonly #port: EventRoomPort;
  readonly #endsAt: number;
  #endedAt: number | null = null;

  constructor(endsAt: number, port: EventRoomPort) {
    this.#endsAt = endsAt;
    this.#port = port;
    this.#timer = setInterval(() => this.check(), CHECK_MS);
  }

  /** 끝났다고 알렸는지 */
  get over(): boolean {
    return this.#endedAt !== null;
  }

  check(): void {
    const now = this.#port.now();
    if (this.#endedAt === null) {
      if (isXmasOpen(now, this.#endsAt)) return;
      this.#endedAt = now;
      this.#port.ended();
    } else if (now - this.#endedAt >= EVENT_CLOSE_MS) {
      this.#port.close();
    }
  }

  dispose(): void {
    clearInterval(this.#timer);
  }
}
