import { describe, expect, test } from 'vitest';
import {
  AFFINITY_LEVELS,
  BODY_PARTS,
  CAT_STATE_NAMES,
  CODE_ALPHABET,
  DAILY_AFFINITY_CAP,
  DEFAULT_OUTFIT,
  EMOTES,
  EXCLUSIVE_MAX_MS,
  FURNITURE,
  HOME_STYLES,
  HOUSE_ITEM_ID,
  INTERACTIONS,
  INTERACTION_IDS,
  MINIGAMES,
  OUTFIT_ITEMS,
  PRESET_PHRASES,
  TRANSFER_CODE_LENGTH,
  VILLAGE_CODE_LENGTH,
  VILLAGE_DECORATIONS,
  createProgress,
  exposedParts,
} from './index';
import type { BodyPart, FurnitureDef, InteractionId } from './index';

const hasNoDuplicates = (values: readonly string[]): boolean =>
  new Set(values).size === values.length;

describe('친밀도', () => {
  test('친밀도 단계 이름과 순서', () => {
    expect(AFFINITY_LEVELS.map((l) => l.name)).toEqual([
      '낯선 주민',
      '츄르 셔틀',
      '북어 셔틀',
      '캔따개',
      '등 긁개',
      '정수리 긁개',
      '집사',
    ]);
    expect(AFFINITY_LEVELS.map((l) => l.minPoints)).toEqual([0, 40, 120, 240, 400, 600, 850]);
    expect(AFFINITY_LEVELS.map((l) => l.level)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('상호작용', () => {
  test('독점 상호작용은 산책과 안기뿐', () => {
    expect(
      Object.values(INTERACTIONS)
        .filter((i) => i.exclusive)
        .map((i) => i.id)
        .sort(),
    ).toEqual(['hold', 'walk']);
  });

  test('상호작용 해금 단계는 스펙 표와 일치', () => {
    expect(INTERACTIONS.walk.minLevel).toBe(4);
    expect(INTERACTIONS.hold.minLevel).toBe(5);
    expect(INTERACTIONS.giveChuru.minLevel).toBe(2);
  });

  test('상호작용 12개 전부의 해금 단계', () => {
    const expected: Record<InteractionId, number> = {
      giveBugeo: 1,
      pat: 1,
      giveChuru: 2,
      petHead: 2,
      scratchChin: 3,
      rubLegs: 4,
      walk: 4,
      scratchBack: 5,
      hold: 5,
      scratchCrown: 6,
      lapSit: 6,
      napTogether: 6,
    };
    expect(Object.keys(INTERACTIONS).sort()).toEqual([...INTERACTION_IDS].sort());
    for (const id of INTERACTION_IDS) {
      expect(INTERACTIONS[id].id).toBe(id);
      expect(INTERACTIONS[id].minLevel).toBe(expected[id]);
    }
  });

  test('모든 상호작용의 catReaction이 CAT_STATE_NAMES 안', () => {
    for (const def of Object.values(INTERACTIONS)) {
      expect(CAT_STATE_NAMES).toContain(def.catReaction);
    }
  });

  test('독점 상호작용의 씅질이 반응은 따라 걷기 또는 안기기, 만지는 판정 없음', () => {
    for (const def of Object.values(INTERACTIONS).filter((d) => d.exclusive)) {
      expect(['follow', 'held']).toContain(def.catReaction);
      expect(def.touches).toBe(false);
    }
    expect(INTERACTIONS.walk.catReaction).toBe('follow');
    expect(INTERACTIONS.hold.catReaction).toBe('held');
  });

  test('필요 아이템: 북어 드리기는 북어, 츄르 주기는 츄르, 나머지는 없음', () => {
    expect(INTERACTIONS.giveBugeo.needsItem).toBe('bugeo');
    expect(INTERACTIONS.giveChuru.needsItem).toBe('churu');
    const others = INTERACTION_IDS.filter((id) => id !== 'giveBugeo' && id !== 'giveChuru');
    for (const id of others) expect(INTERACTIONS[id].needsItem).toBeNull();
  });

  test('수치 범위: 양수, 독점은 최대 시간 이하, 한 번 획득량은 하루 상한 이하', () => {
    for (const def of Object.values(INTERACTIONS)) {
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.durationMs).toBeGreaterThan(0);
      expect(def.affinity).toBeGreaterThan(0);
      expect(def.affinity).toBeLessThanOrEqual(DAILY_AFFINITY_CAP);
      expect(def.dailyLimit).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(def.affinity) && Number.isInteger(def.dailyLimit)).toBe(true);
      if (def.exclusive) expect(def.durationMs).toBeLessThanOrEqual(EXCLUSIVE_MAX_MS);
    }
  });
});

describe('문구·이모티콘·미니게임·장식', () => {
  test('장식은 정확히 10개, 문구·이모티콘 id는 중복 없음', () => {
    expect(VILLAGE_DECORATIONS).toHaveLength(10);
    expect(hasNoDuplicates(VILLAGE_DECORATIONS.map((d) => d.id))).toBe(true);
    expect(PRESET_PHRASES.length).toBeGreaterThanOrEqual(12);
    expect(hasNoDuplicates(PRESET_PHRASES.map((p) => p.id))).toBe(true);
    expect(hasNoDuplicates(PRESET_PHRASES.map((p) => p.text))).toBe(true);
    expect(EMOTES.length).toBeGreaterThanOrEqual(8);
    expect(hasNoDuplicates(EMOTES.map((e) => e.id))).toBe(true);
  });

  test('장식 id는 deco_0..deco_9, slot은 0..9', () => {
    expect(VILLAGE_DECORATIONS.map((d) => d.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `deco_${i}`),
    );
    expect(VILLAGE_DECORATIONS.map((d) => d.slot)).toEqual(Array.from({ length: 10 }, (_, i) => i));
  });

  test('필수 문구와 이모티콘 포함', () => {
    const texts = PRESET_PHRASES.map((p) => p.text);
    for (const t of [
      '애옹',
      '북어 있음?',
      '같이 팡팡하자',
      'ㅋㅋㅋ',
      '씅질이 어딨어?',
      '안녕!',
      '고마워',
    ]) {
      expect(texts).toContain(t);
    }
    const glyphs = EMOTES.map((e) => e.glyph);
    for (const g of ['😹', '🐟', '💢', '❤️', '애옹']) expect(glyphs).toContain(g);
    expect(EMOTES.some((e) => e.clip !== undefined)).toBe(true);
  });

  test('미니게임 3종과 점수 방향', () => {
    expect(Object.keys(MINIGAMES).sort()).toEqual(['findSeungjil', 'flee366', 'patChallenge']);
    expect(MINIGAMES.flee366).toMatchObject({ scoreUnit: '일', higherIsBetter: true });
    expect(MINIGAMES.patChallenge).toMatchObject({ scoreUnit: '회', higherIsBetter: true });
    expect(MINIGAMES.findSeungjil).toMatchObject({ scoreUnit: '초', higherIsBetter: false });
  });
});

describe('옷장', () => {
  const item = (id: string) => {
    const found = OUTFIT_ITEMS.find((i) => i.id === id);
    if (!found) throw new Error(`옷 없음: ${id}`);
    return found;
  };

  test('옷 id 중복 없음, 색은 #rrggbb, 모양은 칸에 맞음', () => {
    expect(hasNoDuplicates(OUTFIT_ITEMS.map((i) => i.id))).toBe(true);
    expect(OUTFIT_ITEMS.length).toBeGreaterThanOrEqual(12);
    expect(OUTFIT_ITEMS.length).toBeLessThanOrEqual(18);
    for (const i of OUTFIT_ITEMS) {
      expect(i.color).toMatch(/^#[0-9a-f]{6}$/);
      const allowed = i.slot === 'hat' ? ['cap', 'beanie', 'straw'] : ['long', 'short'];
      expect(allowed).toContain(i.shape);
      expect(i.price).toBeGreaterThanOrEqual(0);
    }
  });

  test('기본 옷은 무료이고 노출 부위 없음, 반팔은 양팔·반바지는 양다리 노출', () => {
    expect(item(DEFAULT_OUTFIT.top)).toMatchObject({ slot: 'top', price: 0, exposes: [] });
    expect(item(DEFAULT_OUTFIT.bottom)).toMatchObject({ slot: 'bottom', price: 0, exposes: [] });
    expect(DEFAULT_OUTFIT.hat).toBeNull();
    for (const i of OUTFIT_ITEMS) {
      if (i.slot === 'top' && i.shape === 'short') {
        expect(i.exposes).toEqual(expect.arrayContaining(['leftArm', 'rightArm']));
      }
      if (i.slot === 'bottom' && i.shape === 'short') {
        expect([...i.exposes].sort()).toEqual(['leftLeg', 'rightLeg']);
      }
      if (i.shape === 'long') expect(i.exposes).not.toContain('leftArm');
    }
  });

  test('exposedParts: 기본 옷 → 빈 배열, 반팔 → 양팔', () => {
    expect(exposedParts(DEFAULT_OUTFIT)).toEqual([]);
    const shortTop = OUTFIT_ITEMS.find(
      (i) => i.slot === 'top' && i.shape === 'short' && !i.exposes.includes('neck'),
    );
    expect(shortTop).toBeDefined();
    expect(exposedParts({ ...DEFAULT_OUTFIT, top: shortTop?.id ?? '' })).toEqual([
      'leftArm',
      'rightArm',
    ]);
  });

  test('exposedParts: 모르는 id는 무시', () => {
    expect(exposedParts({ top: 'nope', bottom: 'nope', hat: 'nope' })).toEqual([]);
  });

  test('5개 부위를 모두 노출시킬 옷 조합이 존재', () => {
    const tops = OUTFIT_ITEMS.filter((i) => i.slot === 'top');
    const bottoms = OUTFIT_ITEMS.filter((i) => i.slot === 'bottom');
    const hats = [null, ...OUTFIT_ITEMS.filter((i) => i.slot === 'hat').map((i) => i.id)];
    const all = new Set<BodyPart>();
    let fullCombo = false;
    for (const t of tops) {
      for (const b of bottoms) {
        for (const h of hats) {
          const parts = exposedParts({ top: t.id, bottom: b.id, hat: h });
          parts.forEach((p) => all.add(p));
          if (parts.length === BODY_PARTS.length) fullCombo = true;
        }
      }
    }
    expect([...all].sort()).toEqual([...BODY_PARTS].sort());
    expect(fullCombo).toBe(true);
  });
});

describe('진행', () => {
  test('createProgress 초기값', () => {
    const p = createProgress('player-1', '주민', 'female', 1_000);
    expect(p).toMatchObject({
      version: 1,
      playerId: 'player-1',
      nickname: '주민',
      gender: 'female',
      outfit: DEFAULT_OUTFIT,
      churu: 0,
      affinityPoints: 0,
      affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
      biteMarks: [],
      villageCodes: [],
      revealSeen: [],
      bestScores: {},
      updatedAt: 1_000,
    });
    expect(p.bugeo).toBeGreaterThanOrEqual(1);
    expect(p.ownedItems.sort()).toEqual([DEFAULT_OUTFIT.top, DEFAULT_OUTFIT.bottom].sort());
  });

  test('createProgress는 호출마다 새 객체', () => {
    const a = createProgress('a', 'n', 'male', 0);
    const b = createProgress('a', 'n', 'male', 0);
    a.ownedItems.push('x');
    a.outfit.top = 'x';
    expect(b.ownedItems).not.toContain('x');
    expect(DEFAULT_OUTFIT.top).not.toBe('x');
  });
});

test('집 id는 ownedItems에 함께 들어가는 옷·가구·벽지와 겹치지 않는다', () => {
  const ids: string[] = [...OUTFIT_ITEMS, ...FURNITURE, ...HOME_STYLES].map((i) => i.id);
  expect(ids).not.toContain(HOUSE_ITEM_ID);
});

describe('코드', () => {
  test('코드 문자표와 길이', () => {
    expect(CODE_ALPHABET).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    expect(VILLAGE_CODE_LENGTH).toBe(6);
    expect(TRANSFER_CODE_LENGTH).toBe(8);
  });
});

describe('가구 설명과 씅질이 자리', () => {
  test.each(FURNITURE.map((f) => [f.id, f as FurnitureDef] as const))('%s', (_id, def) => {
    expect(def.note.length).toBeGreaterThan(0);
    expect(def.note.length).toBeLessThanOrEqual(30);
    const uses = def.catUses ?? [];
    for (const { x, z } of uses) {
      expect(Math.abs(x)).toBeLessThan(def.w / 2);
      expect(Math.abs(z)).toBeLessThan(def.d / 2);
    }
    // 올라앉는 가구와 rest 자리는 늘 함께 있다
    expect(uses.some((u) => u.act === 'rest')).toBe(def.perch !== null);
    // 설명이 규칙과 어긋나지 않게
    if (uses.length === 0) expect(def.note).toMatch(/장식|않아요/);
    else expect(def.note).toContain('씅질이');
    expect(def.note.includes('켜고 끌 수')).toBe(def.switchable === true);
    expect(/앉아요|앉을|앉는|누워요/.test(def.note)).toBe(def.seats !== undefined);
  });
});
