import { describe, expect, test } from 'vitest';
import {
  cleanChatText,
  clientMessageSchemas,
  joinOptionsSchema,
  outfitFitsGender,
  outfitSchema,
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

describe('클라 메시지', () => {
  test('이동은 유한한 숫자만', () => {
    expect(clientMessageSchemas.move.safeParse({ x: 1, z: 2, ry: 0 }).success).toBe(true);
    expect(clientMessageSchemas.move.safeParse({ x: Number.NaN, z: 2, ry: 0 }).success).toBe(false);
    expect(clientMessageSchemas.move.safeParse({ x: '1', z: 2, ry: 0 }).success).toBe(false);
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
});
