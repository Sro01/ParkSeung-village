import { schema, t, type SchemaType } from '@colyseus/schema';
import type { CloneCatView, CloneMemberView, CloneRoomInfo } from '@psv/shared';
import { coord, snapToState, yaw } from './state';

// 이 상태는 개발자 도구로 누구나 읽는다. 어느 씅질이가 사람인지 짐작할 수 있는 칸을 더하지 않는다.

export const CloneCatState = schema(
  {
    id: t.string().default(''),
    x: coord(),
    z: coord(),
    ry: yaw(),
    action: t.string().default('idle'),
  } satisfies Record<keyof CloneCatView, unknown>,
  'CloneCatState',
);
export type CloneCatState = SchemaType<typeof CloneCatState>;

export const CloneMemberState = schema(
  {
    id: t.string().default(''),
    nickname: t.string().default(''),
    wins: t.uint16().default(0),
    ready: t.boolean().default(false),
    role: t.string().default('waiting'),
  } satisfies Record<keyof CloneMemberView, unknown>,
  'CloneMemberState',
);
export type CloneMemberState = SchemaType<typeof CloneMemberState>;

export const CloneState = schema(
  {
    phase: t.string().default('lobby'),
    matchId: t.string().default(''),
    map: t.string().default(''),
    pick: t.string().default(''),
    tick: t.int32().default(0),
    /** 키 = CloneCatView.id */
    cats: t.map(CloneCatState),
    /** 키 = CloneMemberView.id */
    members: t.map(CloneMemberState),
  } satisfies Record<keyof CloneRoomInfo | 'cats' | 'members', unknown>,
  'CloneState',
);
export type CloneState = SchemaType<typeof CloneState>;

/**
 * 씅질이들을 상태에 옮긴다. 규칙이 준 순서 그대로, 공개하는 칸만 하나씩 쓴다.
 * 붙이는 순서와 고치는 순서가 모두에게 보이므로 사람을 따로 다루면 안 된다
 */
export function showCats(state: CloneState, cats: readonly Readonly<CloneCatView>[]): void {
  const here = new Set(cats.map((c) => c.id));
  for (const id of [...state.cats.keys()]) if (!here.has(id)) state.cats.delete(id);
  for (const cat of cats) {
    const shown = state.cats.get(cat.id) ?? new CloneCatState();
    const { x, z } = snapToState(cat);
    shown.id = cat.id;
    shown.x = x;
    shown.z = z;
    shown.ry = cat.ry;
    shown.action = cat.action;
    if (!state.cats.has(cat.id)) state.cats.set(cat.id, shown);
  }
}
