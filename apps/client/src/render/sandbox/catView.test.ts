import { describe, expect, it } from 'vitest';
import { CAT_STATE_NAMES } from '@psv/shared';
import { CAT_TUNING } from '@psv/game-core';
import { CAT_CLIPS, CAT_STATE_CLIPS, CAT_VIEW_SCALE, catClipFor, smoothAngle } from './catView';

describe('CAT_STATE_CLIPS', () => {
  it('모든 상태가 씅질이 glb의 26개 클립 중 하나에 대응한다', () => {
    expect(CAT_CLIPS).toHaveLength(26);
    for (const state of CAT_STATE_NAMES) {
      const entry = CAT_STATE_CLIPS[state];
      expect(entry, state).toBeDefined();
      expect(CAT_CLIPS).toContain(entry.clip);
    }
  });

  it('서버 상태별 기본 클립 대응표대로', () => {
    expect(CAT_STATE_CLIPS.idle.clip).toBe('idle');
    for (const s of ['wander', 'goHome', 'approach'] as const)
      expect(CAT_STATE_CLIPS[s].clip).toBe('walk');
    expect(CAT_STATE_CLIPS.demand.clip).toBe('meow');
    expect(CAT_STATE_CLIPS.reactPat).toEqual({ clip: 'patReact', loop: false });
    expect(CAT_STATE_CLIPS.reactPet).toEqual({ clip: 'petReact', loop: false });
    expect(CAT_STATE_CLIPS.rub.loop).toBe(false);
    expect(CAT_STATE_CLIPS.chase.clip).toBe('wailFollow');
    expect(CAT_STATE_CLIPS.follow.clip).toBe('followWalk');
    expect(CAT_STATE_CLIPS.held.clip).toBe('held');
    expect(CAT_STATE_CLIPS.lapSit.clip).toBe('lapSit');
    expect(CAT_STATE_CLIPS.hiss.loop).toBe(false);
    expect(CAT_STATE_CLIPS.bite.loop).toBe(false);
    expect(CAT_STATE_CLIPS.lickNose).toEqual({ clip: 'lickNose', loop: false });
    expect(CAT_STATE_CLIPS.scratch).toEqual({ clip: 'scratch', loop: true });
    expect(CAT_STATE_CLIPS.bellyUp).toEqual({ clip: 'bellyUp', loop: true });
  });
});

describe('catClipFor', () => {
  it('걷기 계열: 느리면 walk(키운 보폭에 맞춘 재생), 빠르면 run', () => {
    const slow = catClipFor('wander', 0.9);
    expect(slow.clip).toBe('walk');
    expect(slow.timeScale).toBeCloseTo(0.9 / (0.52 * CAT_VIEW_SCALE), 2);
    expect(catClipFor('wander', 6).clip).toBe('run');
    expect(catClipFor('goHome', 6).timeScale).toBeLessThanOrEqual(2.4);
  });

  it('추격: 기본 추격 속도는 울며 따라오기, 우다다면 run, 멈추면 제자리에서 애옹', () => {
    expect(catClipFor('chase', CAT_TUNING.chaseSpeed).clip).toBe('wailFollow');
    expect(catClipFor('chase', CAT_TUNING.runSpeed).clip).toBe('run');
    expect(catClipFor('chase', 0)).toMatchObject({ clip: 'meow', loop: true });
  });

  it('따라 걷기: 멈추면 idle', () => {
    expect(catClipFor('follow', 0).clip).toBe('idle');
    expect(catClipFor('follow', 1).clip).toBe('followWalk');
    expect(catClipFor('follow', CAT_TUNING.followSpeed).clip).toBe('run');
  });

  it('요구: 멈춰 있으면 애옹 반복, 움직이면 walk', () => {
    expect(catClipFor('demand', 0)).toMatchObject({ clip: 'meow', loop: true });
    expect(catClipFor('demand', 1).clip).toBe('walk');
  });

  it('속도 추정이 ±30% 흔들려도 걷는 속도·추격 속도에서는 클립이 바뀌지 않는다', () => {
    const steady = (state: 'wander' | 'chase' | 'follow', base: number) => {
      let clip = catClipFor(state, base).clip;
      const seen = new Set([clip]);
      for (let i = 0; i < 200; i++) {
        const noisy = base * (1 + 0.3 * Math.sin(i * 1.7));
        clip = catClipFor(state, noisy, clip).clip;
        seen.add(clip);
      }
      return [...seen];
    };
    expect(steady('wander', CAT_TUNING.walkSpeed)).toEqual(['walk']);
    expect(steady('chase', CAT_TUNING.chaseSpeed)).toEqual(['wailFollow']);
    expect(steady('chase', CAT_TUNING.runSpeed)).toEqual(['run']);
    expect(steady('follow', CAT_TUNING.followSpeed)).toEqual(['run']);
  });

  it('기준 근처에서는 지금 걸음을 유지한다', () => {
    const edge = (CAT_TUNING.walkSpeed + CAT_TUNING.runSpeed) / 2;
    expect(catClipFor('wander', edge * 1.05, 'walk').clip).toBe('walk');
    expect(catClipFor('wander', edge * 0.95, 'run').clip).toBe('run');
    expect(catClipFor('wander', edge * 1.3, 'walk').clip).toBe('run');
    expect(catClipFor('chase', 0.14, 'wailFollow').clip).toBe('wailFollow');
    expect(catClipFor('chase', 0.16, 'meow').clip).toBe('meow');
  });

  it('제자리 상태는 속도와 무관', () => {
    expect(catClipFor('nap', 3).clip).toBe('nap');
    expect(catClipFor('bite', 0)).toMatchObject({ clip: 'bite', loop: false, timeScale: 1 });
  });
});

describe('smoothAngle', () => {
  it('짧은 쪽으로 돈다(π 경계)', () => {
    const a = smoothAngle(Math.PI - 0.1, -Math.PI + 0.1, 1);
    expect(Math.cos(a)).toBeCloseTo(Math.cos(Math.PI + 0.1));
    const half = smoothAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.cos(half)).toBeCloseTo(-1, 3);
  });
});
