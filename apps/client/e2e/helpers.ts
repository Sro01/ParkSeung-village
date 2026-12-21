import { expect, type Page } from '@playwright/test';
import { PLAYER_WALK_SPEED } from '@psv/shared';

/**
 * 보조 기능(옷장·도감·랭킹·설정·나가기)을 누른다. 샌드박스 HUD에서는 이것들이 "메뉴" 서랍 안에 접혀 있으므로
 * 버튼이 바로 보이지 않으면 메뉴를 연 뒤 누른다(로비처럼 바로 보이는 화면에서는 그대로 누른다).
 */
export async function pressMenuItem(page: Page, name: string, how: 'tap' | 'click' = 'tap') {
  const item = page.getByRole('button', { name, exact: true });
  const menu = page.getByRole('button', { name: '메뉴', exact: true });
  await expect(item.or(menu).first()).toBeVisible();
  if (!(await item.isVisible())) {
    await menu[how]();
    await expect(page.getByRole('dialog', { name: '메뉴' })).toBeVisible();
  }
  await item[how]();
}

export interface WalkProbe {
  x: number;
  z: number;
  ry: number;
}

/** 개발 서버의 샌드박스 씬이 열어 둔 내 위치·바라보는 방향 */
export const probe = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => WalkProbe };
    return w.__psvSandbox?.() ?? null;
  });

/** 카메라를 돌리지 않았을 때 맵마다 이동 키가 가리키는 월드 방향 */
export const WALK_KEYS = {
  parkseung: { px: 'KeyW', nx: 'KeyS', pz: 'KeyD', nz: 'KeyA' },
  dong101: { px: 'KeyD', nx: 'KeyA', pz: 'KeyS', nz: 'KeyW' },
} as const;

// 이만큼 남으면 키를 떼고 짧게 눌러 가며 맞춘다(탐침 한 번에 걷기 속도의 0.1~0.2초만큼 가므로 계속 누르면 목표를 지나친다)
const PULSE_FROM = 1.5;

interface WalkOptions {
  map?: keyof typeof WALK_KEYS;
  /** 이 거리 안이면 도착. 느린 프레임에서는 짧게 눌러도 1m 남짓 가므로 1m보다 좁게 잡으면 지나쳐 맴돈다 */
  radius?: number;
  /** 약 1초마다 부른다. 쓴 시간은 상한에서 빼 준다(씅질이를 달래는 일 등) */
  onTick?: () => Promise<void>;
  /** 실패 메시지 끝에 붙일 상태 */
  describe?: () => Promise<string>;
}

/**
 * 키보드로 목표 지점까지 걷는다. 멀 때는 키를 누른 채 가고, 가까워지면 한 축씩 짧게 눌러 맞춘다.
 * 막혀 움직이지 못하면 목표 방향의 직교 축으로 잠깐 비켜 선다
 */
export async function walkTo(page: Page, target: { x: number; z: number }, opts: WalkOptions = {}) {
  const km = WALK_KEYS[opts.map ?? 'parkseung'];
  const radius = opts.radius ?? 1;
  const held = new Set<string>();
  const setKeys = async (want: Set<string>) => {
    for (const k of [...held]) {
      if (want.has(k)) continue;
      held.delete(k);
      await page.keyboard.up(k);
    }
    for (const k of want) {
      if (held.has(k)) continue;
      held.add(k);
      await page.keyboard.down(k);
    }
  };
  let last: WalkProbe | null = null;
  let lastMovedAt = Date.now();
  let deadline = Date.now() + 60_000;
  let tickedAt = 0;
  let pulseStuck = 0;
  try {
    while (Date.now() < deadline) {
      if (opts.onTick && Date.now() - tickedAt > 1000) {
        await setKeys(new Set());
        const t0 = Date.now();
        await opts.onTick();
        tickedAt = Date.now();
        deadline += tickedAt - t0;
        last = null;
        lastMovedAt = tickedAt;
      }
      const p = await probe(page);
      if (!p) throw new Error('샌드박스 씬이 없다');
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= radius) return p;
      if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) {
        last = p;
        lastMovedAt = Date.now();
      } else if (Date.now() - lastMovedAt > 1200) {
        await setKeys(new Set([Math.abs(dx) > Math.abs(dz) ? km.nz : km.px]));
        await page.waitForTimeout(600);
        await setKeys(new Set());
        last = null;
        continue;
      }
      const need: { key: string; m: number }[] = [];
      if (Math.abs(dx) > 0.15) need.push({ key: dx > 0 ? km.px : km.nx, m: Math.abs(dx) });
      if (Math.abs(dz) > 0.15) need.push({ key: dz > 0 ? km.pz : km.nz, m: Math.abs(dz) });
      if (dist > PULSE_FROM) {
        await setKeys(new Set(need.map((n) => n.key)));
        await page.waitForTimeout(50);
        continue;
      }
      // 먼 축부터 그 거리만큼의 시간만 누른다
      need.sort((a, b) => b.m - a.m);
      const first = need[0];
      if (!first) return p;
      await setKeys(new Set([first.key]));
      await page.waitForTimeout(
        Math.max(40, Math.min(400, (first.m / PLAYER_WALK_SPEED) * 1000 * 0.85)),
      );
      await setKeys(new Set());
      await page.waitForTimeout(120);
      // 짧게 눌렀는데 세 번 연속 거의 못 움직였으면 막힌 것이다
      const after = await probe(page);
      pulseStuck = after && Math.hypot(after.x - p.x, after.z - p.z) < 0.05 ? pulseStuck + 1 : 0;
      if (pulseStuck >= 3) {
        pulseStuck = 0;
        await setKeys(new Set([Math.abs(dx) > Math.abs(dz) ? km.nz : km.px]));
        await page.waitForTimeout(600);
        await setKeys(new Set());
      }
      last = null;
      lastMovedAt = Date.now();
    }
    const at = await probe(page);
    const extra = opts.describe ? `, ${await opts.describe()}` : '';
    throw new Error(
      `(${target.x}, ${target.z})까지 걷지 못했다: 위치 (${at?.x.toFixed(1)}, ${at?.z.toFixed(1)})${extra}`,
    );
  } finally {
    await setKeys(new Set());
  }
}
