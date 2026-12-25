import type { ServerMessages } from './messages';

// 눈싸움 중에는 이 두 메시지가 모두에게 쉴 새 없이 간다. 이름은 번호로, 내용은 칸 이름 없는 정수 배열로 줄인다
const THROWN = 1;
const HIT = 2;
/** 자리는 1mm, 빠르기는 1mm/s까지 싣는다 */
const UNITS = 1000;

type SnowMessages = Pick<ServerMessages, 'snowThrown' | 'snowHit'>;
export type SnowMessage = {
  [K in keyof SnowMessages]: { type: K; message: SnowMessages[K] };
}[keyof SnowMessages];
type ThrownWire = [number, string, number, number, number, number, number, number];
type HitWire = [number, number, number, number, string?, boolean?];

const pack = (v: number) => Math.round(v * UNITS);
const unpack = (v: number) => v / UNITS;

/** 싣고 나서 받는 쪽이 읽는 값. 서버가 이 값으로 판정하면 화면과 같은 길을 난다 */
export const snowRounded = (v: number): number => unpack(pack(v));

/** 서버가 보낼 메시지 번호와 내용 */
export function packSnow({ type, message: m }: SnowMessage): {
  type: number;
  body: ThrownWire | HitWire;
} {
  if (type === 'snowThrown') {
    const path = [m.x, m.y, m.z, m.vx, m.vy, m.vz].map(pack);
    return { type: THROWN, body: [m.id, m.from, ...path] as ThrownWire };
  }
  const at = [m.id, pack(m.x), pack(m.y), pack(m.z)] as const;
  return { type: HIT, body: m.target === '' ? [...at] : [...at, m.target, m.froze] };
}

/** 클라이언트가 받은 메시지. 눈덩이 번호가 아니면 null */
export function unpackSnow(type: string | number, body: unknown): SnowMessage | null {
  if (type === THROWN) {
    const [id, from, x, y, z, vx, vy, vz] = body as ThrownWire;
    return {
      type: 'snowThrown',
      message: {
        id,
        from,
        x: unpack(x),
        y: unpack(y),
        z: unpack(z),
        vx: unpack(vx),
        vy: unpack(vy),
        vz: unpack(vz),
      },
    };
  }
  if (type === HIT) {
    const [id, x, y, z, target = '', froze = false] = body as HitWire;
    return {
      type: 'snowHit',
      message: { id, x: unpack(x), y: unpack(y), z: unpack(z), target, froze },
    };
  }
  return null;
}
