import type { SeatSpot } from '@psv/game-core';
import type { SwingSeatPose } from './mapBuilder';

/** 앉거나 누운 모습: 방석(다리를 뻗음)·의자(무릎을 굽힘)·침대·그네(줄을 잡음) */
export type SeatActivity = 'floorSeat' | 'chairSeat' | 'bedSeat' | 'swingSeat';

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Placing extends Point {
  ry: number;
  /** 그네가 흔들린 각도(MapView.swingSeat의 tilt). 그네가 아니면 0 */
  tilt: number;
}

/** 자리에 앉은 주민을 그릴 곳. 서버의 x·z는 앉기 전 자리 그대로다 */
export interface SeatPlace extends Placing {
  activity: SeatActivity;
  /** 이름표 높이(y 기준) */
  labelHeight: number;
  /** 흔들리지 않은 자리. 카메라는 그네를 따라 흔들리지 않게 이곳을 본다 */
  still: Readonly<Point>;
}

// 이보다 낮으면 무릎을 굽힐 때 발이 바닥을 뚫는다
const CHAIR_MIN_HEIGHT = 0.4;

// 모델 원점은 엉덩이 아래다. forward = 가구 앞쪽으로 당기는 거리, sink = 몸이 윗면에 닿게 내리는 높이(m).
// 의자는 등받이에 박히지 않고 무릎이 앞 모서리를 넘게 당기고, 침대는 머리가 베개에 오게 민다
const PLACING: Readonly<
  Record<SeatActivity, { forward: number; sink: number; labelHeight: number }>
> = {
  floorSeat: { forward: 0, sink: 0.04, labelHeight: 1.6 },
  chairSeat: { forward: 0.16, sink: 0.04, labelHeight: 1.6 },
  bedSeat: { forward: -0.27, sink: 0, labelHeight: 0.95 },
  swingSeat: { forward: 0, sink: 0.04, labelHeight: 1.6 },
};

function activityOf({ pose, y }: SeatSpot): SeatActivity {
  if (pose === 'lie') return 'bedSeat';
  if (pose === 'swing') return 'swingSeat';
  return y >= CHAIR_MIN_HEIGHT ? 'chairSeat' : 'floorSeat';
}

export function seatPlace(spot: SeatSpot): SeatPlace {
  const activity = activityOf(spot);
  const { forward, sink, labelHeight } = PLACING[activity];
  const still = {
    x: spot.x + Math.sin(spot.ry) * forward,
    y: spot.y - sink,
    z: spot.z + Math.cos(spot.ry) * forward,
  };
  return { ...still, ry: spot.ry, tilt: 0, activity, labelHeight, still };
}

/** 그네에 탄 몸을 지금 흔들린 앉는 면에 붙인다 */
export function followSwing(place: SeatPlace, seat: Readonly<SwingSeatPose>): void {
  const { forward, sink } = PLACING[place.activity];
  const c = Math.cos(seat.tilt);
  const s = Math.sin(seat.tilt);
  const ahead = forward * c - sink * s;
  place.x = seat.x + Math.sin(place.ry) * ahead;
  place.y = seat.y - sink * c - forward * s;
  place.z = seat.z + Math.cos(place.ry) * ahead;
  place.tilt = seat.tilt;
}

const GLIDE_MS = 320;

export interface SeatMotion {
  /** 지금 그릴 곳(매 프레임 같은 객체를 고쳐 쓴다) */
  readonly at: Readonly<Placing>;
  /** 그네의 흔들림을 뺀 자리 */
  readonly focus: Readonly<Point>;
  /** 둥근 그림자를 깔 높이. 의자·벤치·그네는 앉는 면이 그림자보다 작아 바닥에 깐다 */
  readonly shadowY: number;
  /** 머리 위 이름표 자리(그네의 기울기 포함) */
  labelAt(standing: number, out: Point): void;
  /** place = 앉은 자리(서 있으면 null), stand = 서 있는 자리 */
  update(place: SeatPlace | null, stand: Placing, dtMs: number): void;
}

/** 서 있던 자리와 앉은 자리 사이를 미끄러지듯 잇는다. 이미 앉아 있던 주민은 처음부터 자리에 있다 */
export function createSeatMotion(): SeatMotion {
  const at: Placing = { x: 0, y: 0, z: 0, ry: 0, tilt: 0 };
  const focus: Point = { x: 0, y: 0, z: 0 };
  let shadowY = 0;
  let last: SeatPlace | null = null;
  let t: number | null = null;
  let k = 0;
  const labelHeight = (standing: number) =>
    last ? standing + (last.labelHeight - standing) * k : standing;
  return {
    at,
    focus,
    get shadowY() {
      return shadowY;
    },
    labelAt(standing, out) {
      const up = labelHeight(standing);
      const ahead = Math.sin(at.tilt) * up;
      out.x = at.x + Math.sin(at.ry) * ahead;
      out.y = at.y + Math.cos(at.tilt) * up;
      out.z = at.z + Math.cos(at.ry) * ahead;
    },
    update(place, stand, dtMs) {
      if (place) last = place;
      const step = ((place ? 1 : -1) * dtMs) / GLIDE_MS;
      t = t === null ? (place ? 1 : 0) : Math.min(1, Math.max(0, t + step));
      k = t * t * (3 - 2 * t);
      const to = last ?? stand;
      const turn = Math.atan2(Math.sin(to.ry - stand.ry), Math.cos(to.ry - stand.ry));
      at.x = stand.x + (to.x - stand.x) * k;
      at.y = stand.y + (to.y - stand.y) * k;
      at.z = stand.z + (to.z - stand.z) * k;
      at.ry = stand.ry + turn * k;
      at.tilt = stand.tilt + (to.tilt - stand.tilt) * k;
      const still = last?.still ?? stand;
      focus.x = stand.x + (still.x - stand.x) * k;
      focus.y = stand.y + (still.y - stand.y) * k;
      focus.z = stand.z + (still.z - stand.z) * k;
      const onFloor = last?.activity === 'chairSeat' || last?.activity === 'swingSeat';
      shadowY = onFloor ? stand.y : at.y;
    },
  };
}
