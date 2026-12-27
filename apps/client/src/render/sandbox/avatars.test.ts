import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTFIT,
  ICE_SPEED_FACTOR,
  OUTFIT_ITEMS,
  PLAYER_RUN_SPEED,
  PLAYER_WALK_SPEED,
} from '@psv/shared';
import {
  animationTier,
  composeHoldWalk,
  composeRun,
  composeSkate,
  emoteClipToPlay,
  exclusiveOf,
  residentClipFor,
  seatedGestureClip,
} from './avatars';
import { outfitLook, visibleParts } from './residentModel';

describe('outfitLook / visibleParts', () => {
  it('기본 옷: 긴소매·긴바지, 모자 없음', () => {
    const look = outfitLook(DEFAULT_OUTFIT);
    const parts = visibleParts(look);
    expect(parts).toContain('SleeveL');
    expect(parts).toContain('PantsR');
    expect(parts).not.toContain('SleeveShortL');
    expect(parts).not.toContain('PantsShortR');
    expect(parts.some((p) => p.startsWith('Hat_'))).toBe(false);
    expect(look.colors.Top).toBe('#e8e4da');
    expect(look.colors.Bottom).toBe('#3b4a6b');
  });

  it('반팔·치마·밀짚모자', () => {
    const look = outfitLook({
      top: 'top_short_yellow',
      bottom: 'bottom_skirt_pink',
      hat: 'hat_straw',
    });
    const parts = visibleParts(look);
    expect(parts).toEqual(
      expect.arrayContaining([
        'SleeveShortL',
        'SleeveShortR',
        'PantsShortL',
        'PantsShortR',
        'Hat_straw',
      ]),
    );
    expect(parts).not.toContain('SleeveL');
    expect(parts).not.toContain('PantsL');
    expect(parts).not.toContain('Hat_cap');
    expect(look.colors.Top).toBe('#f2c94c');
    expect(look.colors.Bottom).toBe('#e89ab0');
    expect(look.colors.Hat).toBe('#e0c27a');
  });

  it('맨팔·맨다리·머리·신발은 항상 보인다', () => {
    for (const top of OUTFIT_ITEMS.filter((i) => i.slot === 'top')) {
      const parts = visibleParts(outfitLook({ ...DEFAULT_OUTFIT, top: top.id }));
      for (const always of [
        'ArmL',
        'ArmR',
        'LegL',
        'LegR',
        'Head',
        'Hair',
        'Face',
        'Torso',
        'Hips',
        'ShoeL',
        'ShoeR',
      ])
        expect(parts).toContain(always);
    }
  });

  it('모르는 옷 id는 기본 옷으로', () => {
    const look = outfitLook({ top: 'nope', bottom: 'nope', hat: 'nope' });
    expect(look.top.shape).toBe('long');
    expect(look.bottom.shape).toBe('long');
    expect(look.hat).toBeNull();
  });
});

describe('residentClipFor', () => {
  it('멈춤 → idle, 걷기 속도 → walk(자연 속도에 맞춘 재생 속도)', () => {
    expect(residentClipFor({ speed: 0, activity: '' }).clip).toBe('idle');
    const walk = residentClipFor({ speed: PLAYER_WALK_SPEED, activity: '' });
    expect(walk.clip).toBe('walk');
    expect(walk.timeScale).toBeCloseTo(PLAYER_WALK_SPEED / 3.9, 2);
  });

  it('추격 중 느린 걸음은 walk를 느리게', () => {
    const r = residentClipFor({ speed: PLAYER_WALK_SPEED * 0.6, activity: '' });
    expect(r.clip).toBe('walk');
    expect(r.timeScale).toBeCloseTo((PLAYER_WALK_SPEED * 0.6) / 3.9, 2);
  });

  it('빠르면 run', () => {
    expect(residentClipFor({ speed: PLAYER_WALK_SPEED + 2, activity: '' }).clip).toBe('run');
  });

  it('달리는 중에는 속도가 조금 흔들려도 걷기로 바뀌지 않는다', () => {
    const at = (speed: number, running: boolean) =>
      residentClipFor({ speed, activity: '', running }).clip;
    expect(at(PLAYER_RUN_SPEED, false)).toBe('run');
    expect(at(PLAYER_RUN_SPEED * 0.9, true)).toBe('run');
    expect(at(PLAYER_RUN_SPEED * 0.9, false)).toBe('walk');
    expect(at(PLAYER_WALK_SPEED, true)).toBe('walk');
  });

  it('독점: 안기는 멈추면 hold, 가면 holdWalk, 산책은 walkWithCat(멈추면 idle)', () => {
    expect(residentClipFor({ speed: 0, activity: 'hold' }).clip).toBe('hold');
    expect(residentClipFor({ speed: 0.2, activity: 'hold' }).clip).toBe('hold');
    expect(residentClipFor({ speed: 3, activity: 'hold' }).clip).toBe('holdWalk');
    const fast = residentClipFor({ speed: PLAYER_WALK_SPEED + 3, activity: 'hold' });
    expect(fast.clip).toBe('holdWalk');
    expect(fast.timeScale).toBe(1.8);
    expect(residentClipFor({ speed: 1.1, activity: 'walk' }).clip).toBe('walkWithCat');
    expect(residentClipFor({ speed: 0, activity: 'walk' }).clip).toBe('idle');
  });

  it('무릎·낮잠: 가만히 있으면 sit·lie, 움직이면 걷기', () => {
    expect(residentClipFor({ speed: 0, activity: 'lapSit' }).clip).toBe('sit');
    expect(residentClipFor({ speed: 0, activity: 'bellyNap' }).clip).toBe('lie');
    expect(residentClipFor({ speed: 3, activity: 'lapSit' }).clip).toBe('walk');
    expect(residentClipFor({ speed: 3, activity: 'bellyNap' }).clip).toBe('walk');
  });

  it('재생 속도는 0.6~1.8 안', () => {
    for (const speed of [0.2, 0.5, 1, 3, 5, 9]) {
      for (const activity of ['', 'walk', 'hold', 'lapSit', 'bellyNap'] as const) {
        const r = residentClipFor({ speed, activity });
        expect(r.timeScale).toBeGreaterThanOrEqual(0.6);
        expect(r.timeScale).toBeLessThanOrEqual(1.8);
      }
    }
  });
});

describe('빙판', () => {
  it('발은 걸을 때보다 느리게 놀고, 멎어 갈수록 거의 서고, 서면 평소 자세다', () => {
    const at = (speed: number, activity: '' | 'hold' = '') =>
      residentClipFor({ speed, activity, ice: true });
    const walking = residentClipFor({ speed: PLAYER_WALK_SPEED, activity: '' });
    expect(at(PLAYER_WALK_SPEED * ICE_SPEED_FACTOR).clip).toBe('skate');
    expect(at(PLAYER_WALK_SPEED * ICE_SPEED_FACTOR).timeScale).toBeLessThan(walking.timeScale / 2);
    expect(at(0.5).timeScale).toBeLessThan(0.05);
    expect(at(0).clip).toBe('idle');
    expect(at(4, 'hold').clip).toBe('holdWalk');
    expect(at(0, 'hold').clip).toBe('hold');
  });

  it('빙판에서 막 나온 속도로는 뛰지 않는다', () => {
    expect(
      residentClipFor({ speed: PLAYER_WALK_SPEED * ICE_SPEED_FACTOR, activity: '' }).clip,
    ).toBe('walk');
  });

  it('다리는 걷기 그대로, 팔은 벌린 채 처음과 끝이 이어진다', () => {
    const leg = new QuaternionKeyframeTrack('B_LegL.quaternion', [0], [0, 0, 0, 1]);
    const arm = new QuaternionKeyframeTrack('B_ArmL.quaternion', [0], [1, 0, 0, 0]);
    const clip = composeSkate(new AnimationClip('walk', 0.5, [leg, arm]));
    const track = (name: string) => clip.tracks.filter((t) => t.name === `${name}.quaternion`);
    expect([...track('B_LegL')[0]!.values]).toEqual([0, 0, 0, 1]);
    for (const name of ['B_ArmL', 'B_ArmR']) {
      expect(track(name)).toHaveLength(1);
      const { values } = track(name)[0]!;
      expect([...values.slice(0, 4)]).toEqual([...values.slice(-4)]);
    }
  });
});

it('달리기 클립은 상체만 앞으로 기울이고 원본과 다리는 그대로 둔다', () => {
  const still = (bone: string) =>
    new QuaternionKeyframeTrack(`${bone}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
  const run = new AnimationClip('run', 1, [still('B_Spine'), still('B_Head'), still('B_LegL')]);
  const [spine, head, leg] = composeRun(run).tracks.map((t) => t.values);
  expect(spine![0]).toBeGreaterThan(0);
  expect(spine![4]).toBeCloseTo(spine![0]!);
  expect(head![0]).toBeLessThan(0);
  expect([...leg!]).toEqual([...run.tracks[2]!.values]);
  expect(run.tracks[0]!.values[0]).toBe(0);
});

describe('composeHoldWalk', () => {
  const walk = new AnimationClip('walk', 0.5, [
    new VectorKeyframeTrack('B_Root.position', [0, 0.5], [0, 0, 0, 0, 0, 0]),
    new VectorKeyframeTrack(
      'B_Hips.position',
      [0, 0.25, 0.5],
      [0, 0.78, 0, 0, 0.77, 0, 0, 0.78, 0],
    ),
    new QuaternionKeyframeTrack(
      'B_LegL.quaternion',
      [0, 0.25, 0.5],
      [0.3, 0, 0, 0.95, -0.3, 0, 0, 0.95, 0.3, 0, 0, 0.95],
    ),
    new QuaternionKeyframeTrack('B_FootR.quaternion', [0, 0.5], [0.1, 0, 0, 0.99, 0.1, 0, 0, 0.99]),
    new QuaternionKeyframeTrack('B_ArmL.quaternion', [0, 0.5], [0.5, 0, 0, 0.86, -0.5, 0, 0, 0.86]),
    new QuaternionKeyframeTrack('B_Spine.quaternion', [0, 0.5], [0.03, 0, 0, 1, 0.03, 0.02, 0, 1]),
  ]);
  const hold = new AnimationClip('hold', 3, [
    new VectorKeyframeTrack('B_Hips.position', [0, 1.5, 3], [0, 0.78, 0, 0, 0.778, 0, 0, 0.78, 0]),
    new QuaternionKeyframeTrack('B_LegL.quaternion', [0, 3], [0, 0, 0, 1, 0, 0, 0, 1]),
    new QuaternionKeyframeTrack(
      'B_ArmL.quaternion',
      [0, 1.5, 3],
      [0.7, 0, 0, 0.71, 0.6, 0, 0, 0.8, 0.7, 0, 0, 0.71],
    ),
    new QuaternionKeyframeTrack(
      'B_Spine.quaternion',
      [0, 1.5, 3],
      [-0.026, 0, 0, 1, -0.025, 0.005, 0, 1, -0.026, 0, 0, 1],
    ),
    new QuaternionKeyframeTrack('B_Head.quaternion', [0, 3], [0, 0.1, 0, 0.99, 0, 0.2, 0, 0.98]),
  ]);
  const clip = composeHoldWalk(walk, hold);
  const track = (name: string) => clip.tracks.find((t) => t.name === name);

  it('이름은 holdWalk, 길이는 walk와 같다', () => {
    expect(clip.name).toBe('holdWalk');
    expect(clip.duration).toBeCloseTo(0.5);
  });

  it('다리·엉덩이·루트 트랙은 walk 값 그대로', () => {
    for (const name of [
      'B_Root.position',
      'B_Hips.position',
      'B_LegL.quaternion',
      'B_FootR.quaternion',
    ]) {
      const src = walk.tracks.find((t) => t.name === name);
      expect(Array.from(track(name)?.values ?? [])).toEqual(Array.from(src?.values ?? []));
      expect(Array.from(track(name)?.times ?? [])).toEqual(Array.from(src?.times ?? []));
    }
  });

  it('팔·척추·머리는 hold 첫 프레임 값으로 굳는다(walk 값이 섞이지 않는다)', () => {
    const arm = track('B_ArmL.quaternion');
    expect(Array.from(arm?.times ?? [])).toEqual([0, 0.5]);
    expect(Array.from(arm?.values ?? [])).toEqual(
      [0.7, 0, 0, 0.71, 0.7, 0, 0, 0.71].map(Math.fround),
    );
    const spine = track('B_Spine.quaternion');
    expect(Array.from(spine?.values ?? [])).toEqual(
      [-0.026, 0, 0, 1, -0.026, 0, 0, 1].map(Math.fround),
    );
    expect(track('B_Head.quaternion')?.getValueSize()).toBe(4);
  });

  it('뼈마다 트랙이 하나씩만 있다', () => {
    const names = clip.tracks.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(7);
  });

  it('원본 클립은 건드리지 않는다', () => {
    expect(hold.tracks.find((t) => t.name === 'B_ArmL.quaternion')?.times).toHaveLength(3);
    expect(walk.duration).toBe(0.5);
  });
});

describe('emoteClipToPlay', () => {
  it('처음 본 주민의 지난 이모트는 재생하지 않는다', () => {
    expect(emoteClipToPlay(null, 'wave', 1000)).toBeNull();
  });
  it('emoteAt이 바뀌고 동작이 있는 이모트면 그 클립', () => {
    expect(emoteClipToPlay(1000, 'wave', 2000)).toBe('wave');
    expect(emoteClipToPlay(1000, 'pangpang', 2000)).toBe('pat');
    expect(emoteClipToPlay(1000, 'heart', 2000)).toBeNull();
    expect(emoteClipToPlay(2000, 'wave', 2000)).toBeNull();
  });
});

describe('animationTier', () => {
  it('화면 밖은 none, 25m 밖은 reduced, 가까우면 full', () => {
    expect(animationTier(5, true)).toBe('full');
    expect(animationTier(24.9, true)).toBe('full');
    expect(animationTier(25.1, true)).toBe('reduced');
    expect(animationTier(5, false)).toBe('none');
  });
});

describe('exclusiveOf', () => {
  it('독점 상호작용만 통과시키고 나머지는 빈 문자열', () => {
    expect(exclusiveOf('walk')).toBe('walk');
    expect(exclusiveOf('hold')).toBe('hold');
    expect(exclusiveOf('pat')).toBe('');
    expect(exclusiveOf('아무말')).toBe('');
    expect(exclusiveOf(undefined)).toBe('');
  });
});

it('앉은 채 하는 동작 클립은 자세와 동작의 짝마다 한 번만 만든다', () => {
  const clip = (name: string) =>
    new AnimationClip(name, 1, [
      new QuaternionKeyframeTrack('B_Head.quaternion', [0], [0, 0, 0, 1]),
    ]);
  const [chair, swing, wave] = [clip('chair'), clip('swing'), clip('wave')];
  const made = seatedGestureClip(chair, wave);
  expect(seatedGestureClip(chair, wave)).toBe(made);
  expect(seatedGestureClip(swing, wave)).not.toBe(made);
});
