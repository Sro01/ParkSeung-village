import { expect, type Page } from '@playwright/test';
import { PREFS_KEY } from '../src/store/prefs';
import { HINTS } from '../src/ui/hints/hints';

/** 처음 안내 말풍선이 시험을 가리지 않게 모두 본 것으로 둔다(다른 설정은 그대로). page.goto 전에 부른다 */
export const markHintsSeen = (page: Page) =>
  page.addInitScript(
    ({ key, ids }) => {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}') as object;
      localStorage.setItem(key, JSON.stringify({ ...saved, seenHints: ids }));
    },
    { key: PREFS_KEY, ids: HINTS.map((h) => h.id) },
  );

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
  myroom: { px: 'KeyD', nx: 'KeyA', pz: 'KeyS', nz: 'KeyW' },
  xmas: { px: 'KeyD', nx: 'KeyA', pz: 'KeyS', nz: 'KeyW' },
} as const;

interface WalkOptions {
  map?: keyof typeof WALK_KEYS;
  /** 이 거리 안이면 도착 */
  radius?: number;
  /** 약 1초마다 부른다. 쓴 시간은 상한에서 빼 준다(씅질이를 달래는 일 등) */
  onTick?: () => Promise<void>;
  /** 실패 메시지 끝에 붙일 상태 */
  describe?: () => Promise<string>;
}

/**
 * 페이지 안에서 프레임마다 위치를 보며 최대 1초 걷고 도착했는지 돌려준다.
 * 밖에서 키를 누르고 떼면 화면이 느릴 때 왕복이 1초를 넘겨 목표를 몇 m씩 지나쳐 맴돈다
 */
const walkSlice = (
  page: Page,
  target: { x: number; z: number },
  radius: number,
  keys: (typeof WALK_KEYS)[keyof typeof WALK_KEYS],
) =>
  page.evaluate(
    async ({ target, radius, keys }) => {
      const w = window as Window & { __psvSandbox?: () => WalkProbe };
      const held = new Set<string>();
      const setKeys = (want: string[]) => {
        const send = (type: 'keydown' | 'keyup', code: string) =>
          document.body.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
        for (const k of [...held]) {
          if (want.includes(k)) continue;
          held.delete(k);
          send('keyup', k);
        }
        for (const k of want) {
          if (held.has(k)) continue;
          held.add(k);
          send('keydown', k);
        }
      };
      const until = performance.now() + 1000;
      let last: WalkProbe | null = null;
      let lastMovedAt = performance.now();
      try {
        while (performance.now() < until) {
          const p = w.__psvSandbox?.();
          if (!p) throw new Error('샌드박스 씬이 없다');
          const dx = target.x - p.x;
          const dz = target.z - p.z;
          if (Math.hypot(dx, dz) <= radius) return true;
          if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) {
            last = p;
            lastMovedAt = performance.now();
          } else if (performance.now() - lastMovedAt > 500) {
            // 막혔으면 목표 방향의 직교 축으로 잠깐 비켜 선다
            setKeys([Math.abs(dx) > Math.abs(dz) ? keys.nz : keys.px]);
            await new Promise((r) => setTimeout(r, 600));
            return false;
          }
          const want: string[] = [];
          if (Math.abs(dx) > 0.3) want.push(dx > 0 ? keys.px : keys.nx);
          if (Math.abs(dz) > 0.3) want.push(dz > 0 ? keys.pz : keys.nz);
          setKeys(want);
          await new Promise((r) => requestAnimationFrame(r));
        }
        return false;
      } finally {
        setKeys([]);
      }
    },
    { target, radius, keys },
  );

/** 이동 키로 목표 지점까지 걷는다 */
export async function walkTo(page: Page, target: { x: number; z: number }, opts: WalkOptions = {}) {
  const keys = WALK_KEYS[opts.map ?? 'parkseung'];
  let deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (opts.onTick) {
      const t0 = Date.now();
      await opts.onTick();
      deadline += Date.now() - t0;
    }
    if (await walkSlice(page, target, opts.radius ?? 1, keys)) return;
  }
  const at = await probe(page);
  const extra = opts.describe ? `, ${await opts.describe()}` : '';
  throw new Error(
    `(${target.x}, ${target.z})까지 걷지 못했다: 위치 (${at?.x.toFixed(1)}, ${at?.z.toFixed(1)})${extra}`,
  );
}
