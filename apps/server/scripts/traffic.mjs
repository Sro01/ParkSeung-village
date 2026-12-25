/* global Buffer, TextDecoder, performance */
// load.mjs의 봇 하나가 받은 바이트를 항목별로 나눈다.
import { Protocol } from '@colyseus/core';

const TYPE_BYTES = { boolean: 1, uint8: 1, uint16: 2, float32: 4, float64: 8 };
const ITEMS = {
  PlayerState: { x: '주민 위치', z: '주민 위치', ry: '주민 방향', roll: '굴리는 덩이' },
  CatState: { x: '씅질이 위치', z: '씅질이 위치', ry: '씅질이 방향' },
};
const OTHER_STATE = '그 밖의 상태';

const refIdBytes = (n) => (n < 128 ? 1 : n < 256 ? 2 : 3);

function valueBytes(type, value) {
  if (type?.quantized) return type.quantized.bits / 8;
  if (type !== 'string') return TYPE_BYTES[type] ?? 0;
  const length = Buffer.byteLength(value ?? '');
  return length + (length < 32 ? 1 : 2);
}

/** 웹소켓 프레임 머리는 넣고 TCP/IP·TLS는 뺀다. 첫 상태를 받은 뒤에 부른다 */
export function meterTraffic(room) {
  const bytes = new Map();
  let frames = 0;
  let startedAt = performance.now();
  // 이 프레임에서 아직 항목을 못 찾은 바이트
  let rest = 0;
  const count = (item, n) => {
    bytes.set(item, (bytes.get(item) ?? 0) + n);
    rest -= n;
  };

  const { state, serializer, connection } = room;
  const names = new Map([
    [state.cat.constructor, 'CatState'],
    [state.players.get(room.sessionId).constructor, 'PlayerState'],
  ]);
  serializer.decoder.triggerChanges = (changes) => {
    const owners = new Set();
    for (const { ref, refId, field, value } of changes) {
      const name = names.get(ref.constructor);
      if (!name) continue;
      const item = ITEMS[name]?.[field] ?? `${name}.${field}`;
      const metadata = ref.constructor[Symbol.metadata];
      count(item, 1 + valueBytes(metadata[metadata[field]].type, value));
      if (owners.has(refId)) continue;
      owners.add(refId);
      count('누구의 값인지', 1 + refIdBytes(refId));
    }
  };
  const receive = connection.events.onmessage;
  connection.events.onmessage = (event) => {
    const data = new Uint8Array(event.data);
    frames++;
    rest = data.byteLength + (data.byteLength < 126 ? 2 : 4);
    count('프레임 머리', rest - data.byteLength + 1);
    if (data[0] === Protocol.ROOM_DATA) {
      const named = data[1] >= 0xa0;
      const name = named
        ? new TextDecoder().decode(data.subarray(2, 2 + (data[1] & 0x1f)))
        : `${data[1]}번`;
      count(`메시지 ${name}`, rest);
    }
    receive(event);
    if (rest > 0) count(OTHER_STATE, rest);
  };

  return {
    reset() {
      bytes.clear();
      frames = 0;
      startedAt = performance.now();
    },
    /** 초당 값 */
    report() {
      const seconds = (performance.now() - startedAt) / 1000;
      const items = [...bytes].sort((a, b) => b[1] - a[1]).map(([item, n]) => [item, n / seconds]);
      return {
        total: items.reduce((sum, [, n]) => sum + n, 0),
        frames: frames / seconds,
        items: Object.fromEntries(items),
      };
    },
  };
}
