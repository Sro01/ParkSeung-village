import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t21';
mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

const progress = {
  version: 1,
  playerId: 'ef56aaaa-0000-4000-8000-000000000000',
  nickname: '도망러',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
  coin: 3,
  bugeo: 3,
  churu: 0,
  affinityPoints: 0,
  affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
  biteMarks: [],
  ownedItems: ['top_basic', 'bottom_basic'],
  villageCodes: ['ABC234'],
  revealSeen: [],
  bestScores: {},
  homeLayout: [],
  updatedAt: 1,
};

const rankings = {
  entries: [
    { nickname: '367일러', playerId: 'ab12', score: 400, rank: 1 },
    { nickname: '도망러', playerId: 'ef56', score: 90, rank: 2 },
  ],
  me: { nickname: '도망러', playerId: 'ef56', score: 90, rank: 2 },
};

const viewportScale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);
const rendererMemory = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvRendererMemory?: () => unknown };
    return w.__psvRendererMemory?.() ?? null;
  });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    if (!localStorage.getItem('psv.progress.v1')) {
      localStorage.setItem('psv.progress.v1', JSON.stringify(p));
    }
    // 코스 시드가 Math.random에서 나오므로 판마다 같은 코스가 되게 고정 난수열로 바꾼다
    let s = 12345;
    Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  }, progress);
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.route('**/api/rankings/**', (route) => route.fulfill({ json: rankings }));
});

/** 캔버스 가운데에서 손가락 하나로 민다. 터치 스와이프 API가 없어 포인터 이벤트를 직접 낸다 */
async function swipe(page: Page, dx: number, dy: number) {
  await page.evaluate(
    ([x, y]) => {
      const canvas = document.querySelector('canvas');
      const fire = (type: string, clientX: number, clientY: number) =>
        canvas?.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 91,
            pointerType: 'touch',
            isPrimary: true,
            clientX,
            clientY,
            bubbles: true,
          }),
        );
      fire('pointerdown', 420, 200);
      fire('pointermove', 420 + x, 200 + y);
      fire('pointerup', 420 + x, 200 + y);
    },
    [dx, dy] as const,
  );
}

/** 카운트다운이 끝난 뒤 스와이프·탭·키를 써 보고, 가만히 두어 붙잡힐 때까지 기다린다 */
async function playRound(page: Page, shotPrefix?: string) {
  await expect(page.getByRole('status').filter({ hasText: /^[123]$/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('밀어서 피하기 · 위로 점프 · 아래로 슬라이드')).toBeVisible();
  if (shotPrefix) await shot(page, `${shotPrefix}-countdown`);
  await expect(page.getByRole('status')).toHaveText('시작!', { timeout: 6000 });
  // 던질 북어가 없으면 버튼도 없다
  await expect(page.getByRole('button', { name: '북어 던지기' })).toHaveCount(0);

  await swipe(page, 0, -60);
  await page.waitForTimeout(250);
  if (shotPrefix) await shot(page, `${shotPrefix}-jump`);
  await page.waitForTimeout(450);
  await swipe(page, 0, 60);
  await page.waitForTimeout(250);
  if (shotPrefix) await shot(page, `${shotPrefix}-slide`);
  await swipe(page, -60, 0);
  await page.touchscreen.tap(700, 250);
  await page.keyboard.press('KeyA');
  await page.keyboard.press('KeyD');
  expect(Number((await page.getByTestId('hud-score').textContent()) ?? '0')).toBeGreaterThan(0);
  await page.waitForTimeout(1200);
  if (shotPrefix) await shot(page, `${shotPrefix}-run`);
}

test('366일 도망: 카운트다운 → 달리기 → 붙잡힘 → 결과·랭킹 → 한 판 더 → 마을로', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const submitted: { score: number; durationMs: number }[] = [];
  await page.route('**/api/scores', async (route) => {
    submitted.push(route.request().postDataJSON() as { score: number; durationMs: number });
    await route.fulfill({
      json: {
        accepted: true,
        rankGlobal: 2,
        village: { plays: 4, revealedNow: false, decorationIndex: 3 },
      },
    });
  });

  await page.goto('/?minigame=flee366');
  await page.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-left', '47px');
    s.setProperty('--safe-right', '47px');
    s.setProperty('--safe-bottom', '21px');
  });

  await playRound(page, 'flee');
  await expect(page.getByText(/이장님께 붙잡혔다… \d+일째/)).toBeVisible({ timeout: 90_000 });
  await shot(page, 'flee-caught');
  await expect(page.getByTestId('result-score')).toHaveText(/^\d+일$/, { timeout: 15_000 });
  expect(await viewportScale(page)).toBe(1);

  const first = submitted[0];
  expect(first).toBeDefined();
  expect(first?.score).toBe(Math.floor(((first?.durationMs ?? 0) / 1000) * 6));
  await expect(page.getByTestId('result-score')).toHaveText(`${first?.score}일`);
  // 가만히 두면 첫 기준(200일)에 못 닿는다
  expect(first?.score).toBeLessThan(200);
  await expect(page.getByTestId('result-coin')).toHaveText('🪙 +0');
  await expect(page.getByRole('list', { name: '씅코인 기준' })).toContainText('200일 2개');
  const me = page.locator('li[data-me]');
  await expect(me).toContainText('도망러');
  for (const box of await page
    .locator('main button:visible')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))) {
    expect(box.left).toBeGreaterThanOrEqual(47);
    expect(box.right).toBeLessThanOrEqual(844 - 47);
    expect(box.bottom).toBeLessThanOrEqual(390 - 21);
  }
  await shot(page, 'flee-result');
  const afterFirst = await rendererMemory(page);
  expect(afterFirst).not.toBeNull();

  // 두 번째 판 뒤 GPU 자원 수가 첫 판 뒤와 같아야 해제 누락이 없다
  await page.getByRole('button', { name: '한 판 더' }).tap();
  await playRound(page);
  await expect(page.getByTestId('result-score')).toHaveText(/^\d+일$/, { timeout: 90_000 });
  expect(await rendererMemory(page)).toEqual(afterFirst);

  await page.getByRole('button', { name: '마을로' }).tap();
  await expect(page.getByText('도망러님, 어서 와요!')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCSS('visibility', 'hidden');
  expect(submitted).toHaveLength(2);
});

test('도중에 나가면 기록을 보내지 않고 돌아간다', async ({ page }) => {
  let submitted = 0;
  await page.route('**/api/scores', (route) => {
    submitted++;
    return route.abort('connectionrefused');
  });
  await page.goto('/?minigame=flee366');
  await expect(page.getByRole('status').filter({ hasText: /^[123]$/ })).toBeVisible({
    timeout: 15_000,
  });
  await page.waitForTimeout(3500);
  await page.getByRole('button', { name: '나가기' }).tap();
  await expect(page.getByText('도망러님, 어서 와요!')).toBeVisible();
  await page.waitForTimeout(500);
  expect(submitted).toBe(0);
});
