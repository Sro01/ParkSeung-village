import {
  afterBite,
  freshTreat,
  ROAST_MAX,
  roastAfter,
  treatInReach,
  type TreatSpots,
} from '@psv/game-core';
import { COCOA_SIPS, type ServerMessages, type TreatKind, type Vec2 } from '@psv/shared';
import type { PlayerState, RoomState } from './state';

export const ROAST_TICK_MS = 300;

export interface TreatRoomPort {
  readonly state: RoomState;
  now(): number;
  /** 주민의 몸이 있는 곳(앉아 있으면 그 자리) */
  bodyOf(player: PlayerState): Vec2;
  broadcast(type: 'treatEaten', message: ServerMessages['treatEaten']): void;
  /** 핫초코 첫 모금(몸에 쌓인 눈이 녹는다) */
  onFirstSip?(publicId: string): void;
}

/** 방 하나의 마시멜로·핫초코. 손에 든 것은 PlayerState의 treat·treatLevel에 쓴다 */
export class TreatController {
  readonly #port: TreatRoomPort;
  readonly #spots: TreatSpots | undefined;
  readonly #slack: number;
  /** 마시멜로를 든 주민(공개 id) → 반올림하지 않은 구워진 정도 */
  readonly #roasts = new Map<string, number>();
  #roastedAt = 0;
  #timer: NodeJS.Timeout | undefined;

  /** spots가 없는 맵에서는 받을 수 없다. slack = 자리에서 닿는 거리에 더해 주는 여유(m) */
  constructor(port: TreatRoomPort, spots: TreatSpots | undefined, slack: number) {
    this.#port = port;
    this.#spots = spots;
    this.#slack = slack;
  }

  get ticking(): boolean {
    return this.#timer !== undefined;
  }

  take(publicId: string, kind: TreatKind): void {
    const player = this.#port.state.players.get(publicId);
    if (!player || !this.#spots || player.treat !== '') return;
    if (player.frozen || player.roll > 0 || player.chased || player.exclusive !== '') return;
    if (!treatInReach(this.#spots, kind, this.#port.bodyOf(player), this.#slack)) return;
    this.roast();
    player.treat = kind;
    player.treatLevel = freshTreat(kind);
    if (kind === 'marshmallow') this.#roasts.set(publicId, player.treatLevel);
    this.updateTicking();
  }

  eat(publicId: string): void {
    const player = this.#port.state.players.get(publicId);
    if (!player || player.treat === '' || player.frozen) return;
    this.roast();
    const kind = player.treat as TreatKind;
    const level = player.treatLevel;
    this.#port.broadcast('treatEaten', { from: publicId, kind, level });
    if (kind === 'cocoa' && level === COCOA_SIPS) this.#port.onFirstSip?.(publicId);
    const left = afterBite(kind, level);
    if (left === null) this.stow(publicId);
    else player.treatLevel = left;
  }

  /** 손에 든 것을 치운다. 빈손이면 아무 일도 하지 않는다. 다른 일(눈싸움·안기·퇴장)이 손을 쓸 때도 부른다 */
  stow(publicId: string): void {
    const player = this.#port.state.players.get(publicId);
    if (player && player.treat !== '') {
      player.treat = '';
      player.treatLevel = 0;
    }
    this.#roasts.delete(publicId);
    this.updateTicking();
  }

  /** 지난번부터 지금까지 불 곁에 있던 만큼 굽는다 */
  roast(): void {
    const now = this.#port.now();
    const elapsed = now - this.#roastedAt;
    this.#roastedAt = now;
    if (!this.#spots) return;
    for (const [publicId, level] of this.#roasts) {
      const player = this.#port.state.players.get(publicId);
      if (!player || level >= ROAST_MAX) continue;
      if (!treatInReach(this.#spots, 'marshmallow', this.#port.bodyOf(player), this.#slack))
        continue;
      const next = roastAfter(level, elapsed);
      this.#roasts.set(publicId, next);
      player.treatLevel = Math.floor(next);
    }
    this.updateTicking();
  }

  dispose(): void {
    this.#roasts.clear();
    this.updateTicking();
  }

  /** 더 구울 마시멜로를 든 사람이 있을 때만 돈다 */
  private updateTicking(): void {
    const wanted = [...this.#roasts.values()].some((level) => level < ROAST_MAX);
    if (wanted && this.#timer === undefined) {
      this.#timer = setInterval(() => this.roast(), ROAST_TICK_MS);
    } else if (!wanted && this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }
}
