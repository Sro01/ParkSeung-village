import { schema, t, type SchemaType } from '@colyseus/schema';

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
    x: t.float32().default(0),
    z: t.float32().default(0),
    ry: t.float32().default(0),
    chased: t.boolean().default(false),
    exclusive: t.string().default(''),
    emote: t.string().default(''),
    emoteAt: t.float64().default(0),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const CatState = schema(
  {
    x: t.float32().default(0),
    z: t.float32().default(0),
    ry: t.float32().default(0),
    state: t.string().default('idle'),
    targetId: t.string().default(''),
    mood: t.string().default('normal'),
  },
  'CatState',
);
export type CatState = SchemaType<typeof CatState>;

export const RoomState = schema(
  {
    players: t.map(PlayerState),
    cat: t.ref(CatState).default(() => new CatState()),
    decorations: t.array('string'),
    revealed: t.boolean().default(false),
    channelLabel: t.string().default(''),
    /** 친구 마을의 정규화된 코드(공개 채널은 ''). 반전 연출·revealSeen 진행 기록에 쓴다 */
    code: t.string().default(''),
  },
  'RoomState',
);
export type RoomState = SchemaType<typeof RoomState>;
