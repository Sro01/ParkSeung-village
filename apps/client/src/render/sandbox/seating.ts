import type { SeatSpot } from '@psv/game-core';
import type { SwingSeatPose } from './mapBuilder';

/** 앉거나 누운 모습: 방석(다리를 뻗음)·의자(무릎을 굽힘)·침대에 누움·침대에서 일어나 앉음·그네(줄을 잡음) */
export type SeatActivity = 'floorSeat' | 'chairSeat' | 'bedSeat' | 'bedSitUp' | 'swingSeat';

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
  /** 흔들리지 않은 자리. 카메라는 그네를 따라 흔들리지 않게 이곳을 본다 */
  readonly still: Point;
}

// 이보다 낮으면 무릎을 굽힐 때 발이 바닥을 뚫는다
const CHAIR_MIN_HEIGHT = 0.4;

// 모델 원점은 엉덩이 아래다. forward = 가구 앞쪽으로 당기는 거리, sink = 몸이 윗면에 닿게 내리는 높이(m).
// 의자는 등받이에 박히지 않고 무릎이 앞 모서리를 넘게 당기고, 침대는 머리가 베개에 오게 민다
const PLACING: Readonly<Record<SeatActivity, { forward: number; sink: number }>> = {
  floorSeat: { forward: 0, sink: 0.04 },
  chairSeat: { forward: 0.16, sink: 0.04 },
  bedSeat: { forward: -0.27, sink: 0 },
  // 누워 있던 엉덩이 자리에서 상체만 세운다
  bedSitUp: { forward: -0.2, sink: 0.04 },
  swingSeat: { forward: 0, sink: 0.04 },
};
const SEATED_LABEL_HEIGHT = 1.6;
// 누운 몸의 정수리 바깥과 가슴께(모델 원점에서 뒤로 가는 거리)와 그 높이(m). 누운 자세(avatars의 LIE)에 맞춘 값이다
const LYING_LABEL = { head: 1.1, chest: 0.4, y: 0.3 } as const;

function activityOf({ pose, y }: SeatSpot): SeatActivity {
  if (pose === 'lie') return 'bedSeat';
  if (pose === 'swing') return 'swingSeat';
  return y >= CHAIR_MIN_HEIGHT ? 'chairSeat' : 'floorSeat';
}

/** sitUp이면 눕는 자리에서 상체를 세워 앉는다(씅질이를 무릎에 올렸을 때) */
export function seatPlace(spot: SeatSpot, sitUp = false): SeatPlace {
  const lying = activityOf(spot);
  const activity = sitUp && lying === 'bedSeat' ? 'bedSitUp' : lying;
  const { forward, sink } = PLACING[activity];
  const still = {
    x: spot.x + Math.sin(spot.ry) * forward,
    y: spot.y - sink,
    z: spot.z + Math.cos(spot.ry) * forward,
  };
  return { ...still, ry: spot.ry, tilt: 0, activity, still };
}

/** 서 있는 바닥에 그대로 앉는다. 주민마다 하나를 두고 고쳐 쓴다 */
export function sitOnGround(place: SeatPlace | undefined, at: Placing): SeatPlace {
  const y = at.y - PLACING.floorSeat.sink;
  if (!place) return { ...at, y, tilt: 0, activity: 'floorSeat', still: { x: at.x, y, z: at.z } };
  const { still } = place;
  still.x = place.x = at.x;
  still.y = place.y = y;
  still.z = place.z = at.z;
  place.ry = at.ry;
  return place;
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

/** 누운 주민의 이름표가 머리 바깥쪽으로 붙게 하는 값 */
export interface LabelLie {
  /** 0 = 서거나 앉음, 1 = 누움 */
  amount: number;
  /** 가슴께. 여기서 이름표 자리로 가는 쪽이 머리 쪽이다 */
  readonly from: Point;
}

export interface SeatMotion {
  /** 지금 그릴 곳(매 프레임 같은 객체를 고쳐 쓴다) */
  readonly at: Readonly<Placing>;
  /** 그네의 흔들림을 뺀 자리 */
  readonly focus: Readonly<Point>;
  /** 둥근 그림자를 깔 높이. 의자·벤치·그네는 앉는 면이 그림자보다 작아 바닥에 깐다 */
  readonly shadowY: number;
  /** 머리 위 이름표 자리(그네의 기울기 포함). 누웠으면 정수리 바깥이고, 머리 쪽 방향을 lie에 넣는다 */
  labelAt(standing: number, out: Point, lie: LabelLie): void;
  /** place = 앉은 자리(서 있으면 null), stand = 서 있는 자리, lying = 누운 자세(바닥에서 함께 낮잠 포함) */
  update(place: SeatPlace | null, stand: Placing, dtMs: number, lying: boolean): void;
}

/** 서 있던 자리와 앉은 자리 사이를 미끄러지듯 잇는다. 이미 앉아 있던 주민은 처음부터 자리에 있다 */
export function createSeatMotion(): SeatMotion {
  const at: Placing = { x: 0, y: 0, z: 0, ry: 0, tilt: 0 };
  const focus: Point = { x: 0, y: 0, z: 0 };
  let shadowY = 0;
  let last: SeatPlace | null = null;
  let t: number | null = null;
  let k = 0;
  let lie: number | null = null;
  const labelHeight = (standing: number) =>
    last ? standing + (SEATED_LABEL_HEIGHT - standing) * k : standing;
  const smooth = (v: number) => v * v * (3 - 2 * v);
  return {
    at,
    focus,
    get shadowY() {
      return shadowY;
    },
    labelAt(standing, out, lying) {
      const up = labelHeight(standing);
      const ahead = Math.sin(at.tilt) * up;
      out.x = at.x + Math.sin(at.ry) * ahead;
      out.y = at.y + Math.cos(at.tilt) * up;
      out.z = at.z + Math.cos(at.ry) * ahead;
      lying.amount = smooth(lie ?? 0);
      if (lying.amount === 0) return;
      const { head, chest, y } = LYING_LABEL;
      const sin = Math.sin(at.ry);
      const cos = Math.cos(at.ry);
      lying.from.x = at.x - sin * chest;
      lying.from.y = at.y + y;
      lying.from.z = at.z - cos * chest;
      out.x += (at.x - sin * head - out.x) * lying.amount;
      out.y += (at.y + y - out.y) * lying.amount;
      out.z += (at.z - cos * head - out.z) * lying.amount;
    },
    update(place, stand, dtMs, lying) {
      const lieStep = ((lying ? 1 : -1) * dtMs) / GLIDE_MS;
      lie = lie === null ? (lying ? 1 : 0) : Math.min(1, Math.max(0, lie + lieStep));
      if (place) last = place;
      const step = ((place ? 1 : -1) * dtMs) / GLIDE_MS;
      t = t === null ? (place ? 1 : 0) : Math.min(1, Math.max(0, t + step));
      k = smooth(t);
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
