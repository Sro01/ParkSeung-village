import { describe, expect, test } from 'vitest';
import { afterEach, vi } from 'vitest';
import {
  CHAT_MAX_LENGTH,
  clampChatText,
  cleanChatText,
  clientMessageSchemas,
  joinOptionsSchema,
  MAP_COORD_MAX,
  outfitFitsGender,
  outfitSchema,
  ROOM_JOIN_ERRORS,
} from './messages';
import { DEFAULT_OUTFIT } from './wardrobe';

describe('outfitSchema', () => {
  test('슬롯에 맞는 옷 id만', () => {
    expect(outfitSchema.safeParse(DEFAULT_OUTFIT).success).toBe(true);
    expect(
      outfitSchema.safeParse({ top: 'top_short_white', bottom: 'bottom_basic', hat: 'hat_straw' })
        .success,
    ).toBe(true);
    expect(outfitSchema.safeParse({ ...DEFAULT_OUTFIT, top: 'top_gold' }).success).toBe(false);
    expect(outfitSchema.safeParse({ ...DEFAULT_OUTFIT, top: 'bottom_basic' }).success).toBe(false);
    expect(outfitSchema.safeParse({ ...DEFAULT_OUTFIT, hat: 'top_basic' }).success).toBe(false);
  });

  test('성별 전용 옷', () => {
    const skirt = { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' };
    expect(outfitFitsGender(skirt, 'female')).toBe(true);
    expect(outfitFitsGender(skirt, 'male')).toBe(false);
    expect(outfitFitsGender(DEFAULT_OUTFIT, 'male')).toBe(true);
  });
});

describe('joinOptionsSchema', () => {
  const base = {
    kind: 'public',
    map: 'parkseung',
    playerId: 'p1',
    nickname: '주민',
    gender: 'male',
    outfit: DEFAULT_OUTFIT,
    level: 1,
  };

  test('정상 옵션, 보낸 exposed는 버린다', () => {
    const parsed = joinOptionsSchema.parse({ ...base, exposed: ['neck'] });
    expect(parsed).not.toHaveProperty('exposed');
  });

  test('단계는 1~7 정수', () => {
    expect(joinOptionsSchema.safeParse({ ...base, level: 0 }).success).toBe(false);
    expect(joinOptionsSchema.safeParse({ ...base, level: 8 }).success).toBe(false);
    expect(joinOptionsSchema.safeParse({ ...base, level: 2.5 }).success).toBe(false);
    expect(joinOptionsSchema.safeParse({ ...base, level: 7 }).success).toBe(true);
  });
});

test('fromHome은 homeId 모양만, fromMap은 있는 맵만 남기고 틀린 값은 버린다', () => {
  const join = (extra: object) =>
    joinOptionsSchema.safeParse({
      kind: 'friend',
      map: 'parkseung',
      code: 'ABC234',
      playerId: 'p1',
      nickname: '주민',
      gender: 'male',
      outfit: DEFAULT_OUTFIT,
      level: 1,
      ...extra,
    });
  expect(join({}).success).toBe(true);
  expect(join({ fromHome: '0123456789abcdef' }).data?.fromHome).toBe('0123456789abcdef');
  for (const fromHome of ['', 'p1', '0123456789ABCDEF', 3, null]) {
    expect(join({ fromHome }).data).toEqual(join({}).data);
  }
  expect(join({ fromMap: 'xmas' }).data?.fromMap).toBe('xmas');
  for (const fromMap of ['', 'nowhere', 3, null, { x: 1, z: 1 }]) {
    expect(join({ fromMap }).data).toEqual(join({}).data);
  }
});

test('claimHouse는 있는 집 번호(0~11)만', () => {
  const claim = (house: unknown) => clientMessageSchemas.claimHouse.safeParse({ house }).success;
  expect(claim(0)).toBe(true);
  expect(claim(11)).toBe(true);
  for (const house of [-1, 12, 1.5, Number.NaN, '3', null, undefined]) {
    expect(claim(house)).toBe(false);
  }
});

describe('클라 메시지', () => {
  test('이동은 유한한 숫자만', () => {
    expect(clientMessageSchemas.move.safeParse({ x: 1, z: 2, ry: 0 }).success).toBe(true);
    expect(clientMessageSchemas.move.safeParse({ x: Number.NaN, z: 2, ry: 0 }).success).toBe(false);
    expect(clientMessageSchemas.move.safeParse({ x: '1', z: 2, ry: 0 }).success).toBe(false);
  });

  test('move: 좌표는 맵 크기 안, ry는 ±2π 안만 받고 [-π, π]로 접는다', () => {
    const move = (m: unknown) => clientMessageSchemas.move.safeParse(m);
    expect(MAP_COORD_MAX).toBe(100);
    for (const ry of [1e308, -1e300, 3.5e38, Infinity, Number.NaN, 7]) {
      expect(move({ x: 1, z: 1, ry }).success).toBe(false);
    }
    for (const [x, z] of [
      [-1, 1],
      [1, -0.01],
      [101, 1],
      [1, 1e9],
    ]) {
      expect(move({ x, z, ry: 0 }).success).toBe(false);
    }
    const wrapped = move({ x: 0, z: 100, ry: 1.5 * Math.PI });
    expect(wrapped.success && wrapped.data.ry).toBeCloseTo(-0.5 * Math.PI);
    const neg = move({ x: 50, z: 20, ry: -1.5 * Math.PI });
    expect(neg.success && neg.data.ry).toBeCloseTo(0.5 * Math.PI);
    const same = move({ x: 50, z: 20, ry: 1 });
    expect(same.success && same.data.ry).toBeCloseTo(1);
  });

  test('문구·이모티콘은 정의된 id만', () => {
    expect(clientMessageSchemas.phrase.safeParse({ id: 'meow' }).success).toBe(true);
    expect(clientMessageSchemas.phrase.safeParse({ id: '아무말' }).success).toBe(false);
    expect(clientMessageSchemas.emote.safeParse({ id: 'heart' }).success).toBe(true);
    expect(clientMessageSchemas.emote.safeParse({ id: 'bomb' }).success).toBe(false);
  });
});

test('채팅은 정리한 글을 돌려주고, 비거나 긴 글은 틀린 메시지', () => {
  expect(clientMessageSchemas.chat.parse({ text: ' 안녕\n' })).toEqual({ text: '안녕' });
  expect(clientMessageSchemas.chat.safeParse({ text: '  ' }).success).toBe(false);
  expect(clientMessageSchemas.chat.safeParse({ text: '가'.repeat(61) }).success).toBe(false);
});

describe('cleanChatText', () => {
  test('앞뒤 공백·제어 문자 제거', () => {
    expect(cleanChatText('  안녕​하세요\n ')).toBe('안녕하세요');
  });

  test('비거나 60자를 넘으면 null', () => {
    expect(cleanChatText('   ')).toBe(null);
    expect(cleanChatText('​')).toBe(null);
    expect(cleanChatText('가'.repeat(60))).toBe('가'.repeat(60));
    expect(cleanChatText('가'.repeat(61))).toBe(null);
    expect(cleanChatText('😹'.repeat(60))).toBe('😹'.repeat(60));
  });

  test('글자 수는 보이는 글자(글자 묶음) 단위로 센다', () => {
    expect(cleanChatText(FAMILY.repeat(60))).toBe(FAMILY.repeat(60));
    expect(cleanChatText(FAMILY.repeat(61))).toBe(null);
    expect(cleanChatText(`${THUMB}${KR}`.repeat(30))).toBe(`${THUMB}${KR}`.repeat(30));
    expect(clientMessageSchemas.chat.safeParse({ text: FAMILY.repeat(60) }).success).toBe(true);
  });

  test('결합 문자를 잔뜩 붙인 글은 UTF-16 길이 상한으로 막는다', () => {
    const zalgo = `가${'\u0301'.repeat(40)}`;
    expect(cleanChatText(zalgo.repeat(10))).toBe(zalgo.repeat(10));
    expect(cleanChatText(zalgo.repeat(60))).toBe(null);
  });
});

const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
const THUMB = '\u{1F44D}\u{1F3FD}';
const KR = '\u{1F1F0}\u{1F1F7}';

describe('clampChatText(입력창)', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('60자 넘게 치면 글자 묶음 경계에서 자른다(가족 이모지를 반쪽으로 남기지 않는다)', () => {
    const typed = `${'가'.repeat(CHAT_MAX_LENGTH - 1)}${FAMILY}${FAMILY}`;
    expect(clampChatText(typed)).toBe(`${'가'.repeat(CHAT_MAX_LENGTH - 1)}${FAMILY}`);
    expect(cleanChatText(clampChatText(typed))).not.toBe(null);
    expect(clampChatText('안녕')).toBe('안녕');
  });

  test('자른 글은 언제나 서버 검사를 통과한다', () => {
    const zalgo = `가${'\u0301'.repeat(40)}`;
    for (const typed of [zalgo.repeat(60), FAMILY.repeat(80), `${THUMB}${KR}가`.repeat(40)]) {
      const kept = clampChatText(typed);
      expect(typed.startsWith(kept)).toBe(true);
      expect(cleanChatText(kept)).not.toBe(null);
    }
  });

  test('Intl.Segmenter가 없는 브라우저에서도 ZWJ·피부색·변형 선택자 중간에서 자르지 않는다', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    const typed = `${'가'.repeat(CHAT_MAX_LENGTH - 2)}${THUMB}${FAMILY}❤\uFE0F`;
    expect(clampChatText(typed)).toBe(`${'가'.repeat(CHAT_MAX_LENGTH - 2)}${THUMB}${FAMILY}`);
    expect(cleanChatText(FAMILY.repeat(60))).toBe(FAMILY.repeat(60));
  });
});

test('profile은 성별을 선택으로 받는다(기존 모양도 그대로)', () => {
  const base = { outfit: DEFAULT_OUTFIT, level: 2 };
  expect(clientMessageSchemas.profile.safeParse(base).success).toBe(true);
  expect(clientMessageSchemas.profile.parse({ ...base, gender: 'male' }).gender).toBe('male');
  expect(clientMessageSchemas.profile.safeParse({ ...base, gender: 'cat' }).success).toBe(false);
});

describe('씅질이 메시지', () => {
  test('interact는 정의된 상호작용만', () => {
    expect(clientMessageSchemas.interact.safeParse({ interaction: 'pat' }).success).toBe(true);
    expect(clientMessageSchemas.interact.safeParse({ interaction: 'kick' }).success).toBe(false);
  });

  test('독점 요청은 독점 상호작용만', () => {
    expect(clientMessageSchemas.requestExclusive.safeParse({ kind: 'walk' }).success).toBe(true);
    expect(clientMessageSchemas.requestExclusive.safeParse({ kind: 'hold' }).success).toBe(true);
    expect(clientMessageSchemas.requestExclusive.safeParse({ kind: 'pat' }).success).toBe(false);
  });

  test('팡팡 결과는 범위 안이고 초당 20회 이하', () => {
    const ok = (taps: number, windowMs: number) =>
      clientMessageSchemas.patResult.safeParse({ taps, windowMs }).success;
    expect(ok(10, 3000)).toBe(true);
    expect(ok(0, 3000)).toBe(true);
    expect(ok(60, 3000)).toBe(true);
    expect(ok(61, 10_000)).toBe(false);
    expect(ok(61, 3000)).toBe(false);
    expect(ok(10, 400)).toBe(false);
    expect(ok(10, 0)).toBe(false);
    expect(ok(10, 10_001)).toBe(false);
    expect(ok(1.5, 3000)).toBe(false);
  });

  test('본문 없는 메시지는 비어 있거나 빈 객체', () => {
    expect(clientMessageSchemas.endExclusive.safeParse(undefined).success).toBe(true);
    expect(clientMessageSchemas.endExclusive.safeParse({}).success).toBe(true);
    expect(clientMessageSchemas.ignoreDemand.safeParse(null).success).toBe(true);
    expect(clientMessageSchemas.ignoreDemand.safeParse('x').success).toBe(false);
  });
});

describe('반전·101동', () => {
  const base = {
    kind: 'public',
    map: 'dong101',
    playerId: 'p1',
    nickname: '주민',
    gender: 'male',
    outfit: DEFAULT_OUTFIT,
    level: 1,
  };

  test('옛 클라이언트가 보내는 revealSeen은 거절하지 않고 버린다', () => {
    const parsed = joinOptionsSchema.safeParse({ ...base, revealSeen: ['ABC234'] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && 'revealSeen' in parsed.data).toBe(false);
  });

  test('새 입장 오류', () => {
    expect(ROOM_JOIN_ERRORS.NOT_REVEALED.message).toBe('NOT_REVEALED');
    expect(ROOM_JOIN_ERRORS.VILLAGE_FULL.message).toBe('VILLAGE_FULL');
    expect(ROOM_JOIN_ERRORS.RATE_LIMITED).toEqual({ code: 429, message: 'RATE_LIMITED' });
  });
});
