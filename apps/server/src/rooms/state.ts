import { schema, t, type SchemaType } from '@colyseus/schema';
import type { HouseResident, Snowman, Vec2 } from '@psv/shared';

// 걷는 동안 패치마다 가는 값은 2바이트로 싣는다. 형식은 입장할 때 서버가 알려 주므로 옛 클라이언트도 그대로 읽는다.
// 자리는 1/512m 칸이라 .5·.25 같은 맵 좌표가 어긋나지 않는다(clamp는 65535로 나눠 어긋난다). 방향은 0.006도 칸이다
export const COORD_LIMIT = 128;
export const coord = () => t.quantized({ min: 0, max: COORD_LIMIT, mode: 'wrap' }).default(0);
export const yaw = () => t.quantized({ min: -Math.PI, max: Math.PI, mode: 'wrap' }).default(0);

/**
 * 상태에 실리는 칸으로 내린 자리. 그냥 쓰면 반올림돼, 벽에 바짝 붙은 사람이 막힌 맵 칸에 선 것이 된다.
 * 내리면 늘 제 맵 칸에 남는다
 */
export const snapToState = ({ x, z }: Vec2): Vec2 => ({ x: snapDown(x), z: snapDown(z) });
const snapDown = (v: number) => Math.floor((v * 65_536) / COORD_LIMIT) / (65_536 / COORD_LIMIT);

// 원본 playerId는 비밀(이전 코드 발급 권한)이라 상태에 넣지 않는다. id는 방 안 공개 id(세션 id)다.
export const PlayerState = schema(
  {
    id: t.string().default(''),
    nickname: t.string().default(''),
    gender: t.string().default('male'),
    outfitTop: t.string().default(''),
    outfitBottom: t.string().default(''),
    outfitHat: t.string().default(''),
    level: t.uint8().default(1),
    x: coord(),
    z: coord(),
    ry: yaw(),
    chased: t.boolean().default(false),
    exclusive: t.string().default(''),
    emote: t.string().default(''),
    emoteAt: t.float64().default(0),
    /** 앉거나 누운 자리(game-core SeatSpot.key). x·z는 앉기 전 서 있던 자리 그대로 */
    seat: t.string().default(''),
    /** 친구 마을에서만 채우는 내 homeId(공개 채널은 ''). 클라이언트는 이것으로 내 집을 안다 */
    homeId: t.string().default(''),
    /** 굴리는 중인 눈덩이 반지름(m). 0이면 굴리지 않는다 */
    roll: t.float32().default(0),
    /** 몸에 쌓인 눈(0~SNOW_HITS_TO_FREEZE). 시간이 지나거나 따뜻한 곳에 가면 0 */
    snowed: t.uint8().default(0),
    /** 눈사람이 되어 못 움직이는 중 */
    frozen: t.boolean().default(false),
    /** 이번 방문에서 눈덩이로 사람을 맞힌 횟수 */
    snowHits: t.uint16().default(0),
    /** 손에 든 간식(TreatKind). 없으면 '' */
    treat: t.string().default(''),
    /** 마시멜로는 구워진 정도(0~100), 핫초코는 남은 모금 수 */
    treatLevel: t.uint8().default(0),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const CatState = schema(
  {
    x: coord(),
    z: coord(),
    ry: yaw(),
    state: t.string().default('idle'),
    targetId: t.string().default(''),
    mood: t.string().default('normal'),
    /** 자리를 잡은 가구 자리(game-core GuestSpot.key). 가구를 쓰는 중이 아니면 '' */
    spot: t.string().default(''),
  },
  'CatState',
);
export type CatState = SchemaType<typeof CatState>;

/** 집에 자리를 잡은 주민. 클라이언트는 `HouseResident`로 읽는다 */
export const HouseResidentState = schema(
  {
    homeId: t.string().default(''),
    house: t.uint8().default(0),
    nickname: t.string().default(''),
    visitors: t.uint8().default(0),
  } satisfies Record<keyof HouseResident, unknown>,
  'HouseResidentState',
);
export type HouseResidentState = SchemaType<typeof HouseResidentState>;

/** 놓인 눈사람. 클라이언트는 `Snowman`으로 읽는다 */
export const SnowmanState = schema(
  {
    id: t.string().default(''),
    x: t.float32().default(0),
    z: t.float32().default(0),
    ry: t.float32().default(0),
    balls: t.array('float32'),
    face: t.string().default(''),
    hat: t.string().default(''),
    scarf: t.string().default(''),
    arms: t.string().default(''),
    builders: t.array('string'),
    owners: t.array('string'),
  } satisfies Record<keyof Snowman, unknown>,
  'SnowmanState',
);
export type SnowmanState = SchemaType<typeof SnowmanState>;

export const RoomState = schema(
  {
    players: t.map(PlayerState),
    cat: t.ref(CatState).default(() => new CatState()),
    decorations: t.array('string'),
    revealed: t.boolean().default(false),
    channelLabel: t.string().default(''),
    /** 친구 마을의 정규화된 코드(공개 채널은 ''). 반전 연출·revealSeen 진행 기록에 쓴다 */
    code: t.string().default(''),
    /** 친구 마을의 박승마을에서만: 집에 자리를 잡은 주민. 키는 homeId */
    residents: t.map(HouseResidentState),
    /** 마이룸이면 그 집의 homeId(아니면 ''). 새로고침한 뒤에도 나온 집을 안다 */
    homeId: t.string().default(''),
    /** 마이룸 주인이 지금 방에 있으면 그 공개 id */
    homeOwner: t.string().default(''),
    /** 마이룸 주인 닉네임(마이룸이 아니면 '') */
    homeOwnerName: t.string().default(''),
    /** 가구 배치 JSON(PlacedFurniture[]) */
    homeLayout: t.string().default('[]'),
    homeWall: t.string().default(''),
    homeFloor: t.string().default(''),
    homeFrame: t.string().default(''),
    /** 마이룸에서 꺼 둔 불·가전 id(ROOM_LIGHT_ID 또는 가구 id) */
    lightsOff: t.array('string'),
    /** 마이룸은 초대 전 false: 씅질이가 없다 */
    catHere: t.boolean().default(true),
    /** 눈 놀이 맵의 눈사람. 키는 Snowman.id */
    snowmen: t.map(SnowmanState),
  },
  'RoomState',
);
export type RoomState = SchemaType<typeof RoomState>;
