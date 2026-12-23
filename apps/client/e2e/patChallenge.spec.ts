import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t20';
mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

const progress = {
  version: 1,
  playerId: 'cd34aaaa-0000-4000-8000-000000000000',
  nickname: '팡팡러',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
  coin: 3,
  bugeo: 3,
  churu: 0,
  affinityPoints: 0,
  affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
  biteMarks: [],
  ownedItems: ['top_basic', 'bottom_basic'],
  villageCodes: ['OLDV22', 'ABC234'],
  revealSeen: [],
  bestScores: {},
  homeLayout: [],
  updatedAt: 1,
};

const rankings = {
  entries: [
    { nickname: '북어장인', playerId: 'ab12', score: 99, rank: 1 },
    { nickname: '팡팡러', playerId: 'cd34', score: 30, rank: 2 },
  ],
  me: { nickname: '팡팡러', playerId: 'cd34', score: 30, rank: 2 },
};

const viewportScale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);
const rendererMemory = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvRendererMemory?: () => unknown };
    return w.__psvRendererMemory?.() ?? null;
  });

/** 카운트다운이 끝날 때까지 기다린 뒤 캔버스 여러 곳을 n번 탭한다(HUD 버튼은 피한다) */
async function playRound(page: Page, canvasTaps: number, buttonTaps: number) {
  const button = page.getByRole('button', { name: '팡팡!' });
  await expect(button).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: /^[123]$/ })).toBeVisible();
  await page.waitForTimeout(3300);
  const spots: [number, number][] = [
    [300, 250],
    [420, 200],
    [520, 300],
    [240, 160],
  ];
  for (let i = 0; i < canvasTaps; i++) {
    const [x, y] = spots[i % spots.length] ?? [400, 200];
    await page.touchscreen.tap(x, y);
  }
  for (let i = 0; i < buttonTaps; i++) await button.tap();
  await expect(page.getByTestId('hud-score')).toHaveText(String(canvasTaps + buttonTaps));
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    if (!localStorage.getItem('psv.progress.v1')) {
      localStorage.setItem('psv.progress.v1', JSON.stringify(p));
    }
  }, progress);
  // 뒤에 건 경로가 먼저 맞으므로 나머지 API는 연결 실패, 점수·랭킹만 가짜 응답
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.route('**/api/rankings/**', (route) => route.fulfill({ json: rankings }));
});

test('궁디팡팡 챌린지: 카운트다운 → 연타 → 결과·랭킹 → 한 판 더 → 마을로', async ({ page }) => {
  // 두 판을 끝까지 하면 기본 제한(30초)에 거의 닿는다
  test.setTimeout(60_000);
  const submitted: unknown[] = [];
  await page.route('**/api/scores', async (route) => {
    submitted.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        accepted: true,
        rankGlobal: 2,
        village: { plays: 4, revealedNow: false, decorationIndex: 3 },
      },
    });
  });

  await page.goto('/?minigame=patChallenge');
  await page.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-left', '47px');
    s.setProperty('--safe-right', '47px');
    s.setProperty('--safe-bottom', '21px');
  });

  await playRound(page, 26, 4);
  await expect(page.getByTestId('hud-meter')).not.toHaveAttribute('style', /scaleX\(0\)/);
  await shot(page, 'pat-playing');

  await expect(page.getByTestId('result-score')).toHaveText('30회', { timeout: 15_000 });
  expect(await viewportScale(page)).toBe(1);
  expect(submitted).toEqual([
    {
      playerId: progress.playerId,
      nickname: '팡팡러',
      game: 'patChallenge',
      score: 30,
      durationMs: 10_000,
      villageCode: 'ABC234',
    },
  ]);
  await expect(page.getByText('신기록!')).toBeVisible();
  // 30회는 첫 기준(150회)에 못 닿는다: 코인 없이 기록만 남는다
  const coinTiers = page.getByRole('list', { name: '씅코인 기준' });
  await expect(page.getByTestId('result-coin')).toHaveText('🪙 +0');
  await expect(coinTiers).toContainText('150회 1개');
  await expect(coinTiers).not.toContainText('✓');
  const me = page.locator('li[data-me]');
  await expect(me).toContainText('팡팡러');
  await expect(me).toContainText('#cd34');
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}'),
  );
  expect(saved).toMatchObject({ coin: 3, bestScores: { patChallenge: 30 } });

  // 결과 화면의 모든 버튼이 노치·홈 막대 밖으로 나가지 않는다
  for (const box of await page
    .locator('main button:visible')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))) {
    expect(box.left).toBeGreaterThanOrEqual(47);
    expect(box.right).toBeLessThanOrEqual(844 - 47);
    expect(box.bottom).toBeLessThanOrEqual(390 - 21);
  }
  await shot(page, 'pat-result');
  const afterFirst = await rendererMemory(page);
  expect(afterFirst).not.toBeNull();

  // 두 번째 판 뒤 GPU 자원 수가 첫 판 뒤와 같아야 해제 누락이 없다
  await page.getByRole('button', { name: '한 판 더' }).tap();
  await playRound(page, 3, 0);
  await expect(page.getByTestId('result-score')).toHaveText('3회', { timeout: 15_000 });
  expect(await rendererMemory(page)).toEqual(afterFirst);
  await expect(page.getByText('신기록!')).toHaveCount(0);

  await page.getByRole('button', { name: '마을로' }).tap();
  await expect(page.getByText('팡팡러님, 어서 와요!')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCSS('visibility', 'hidden');
});

test('도중에 나가면 기록을 보내지 않고 돌아간다', async ({ page }) => {
  let submitted = 0;
  await page.route('**/api/scores', (route) => {
    submitted++;
    return route.abort('connectionrefused');
  });
  await page.goto('/?minigame=patChallenge');
  await expect(page.getByRole('button', { name: '팡팡!' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '나가기' }).tap();
  await expect(page.getByText('팡팡러님, 어서 와요!')).toBeVisible();
  await page.waitForTimeout(500);
  expect(submitted).toBe(0);
});

test('서버에 못 보내도 기록과 씅코인은 기기에 남고 안내한다', async ({ page }) => {
  await page.goto('/?minigame=patChallenge');
  await playRound(page, 5, 0);
  // 10초 안에 150회를 손가락으로 하나씩 채울 수 없어 화면에 pointerdown을 직접 낸다
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    for (let i = 0; i < 150; i++) {
      canvas?.dispatchEvent(
        new PointerEvent('pointerdown', { pointerId: 100 + i, pointerType: 'touch' }),
      );
    }
  });
  await expect(page.getByTestId('result-score')).toHaveText('155회', { timeout: 15_000 });
  await expect(page.getByTestId('result-coin')).toHaveText('🪙 +1');
  await expect(page.getByRole('list', { name: '씅코인 기준' })).toContainText('150회 1개 ✓');
  await expect(page.getByText('기록은 이 기기에만 남았어요')).toBeVisible();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}'),
  );
  expect(saved).toMatchObject({ coin: 4, bestScores: { patChallenge: 155 } });
});

test('로비의 랭킹 버튼: 게임·범위 탭, 내 줄 강조, 씅질이 찾기 오늘/누적', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/rankings/**', (route) => {
    asked.push(new URL(route.request().url()).pathname + new URL(route.request().url()).search);
    return route.fulfill({ json: rankings });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '랭킹' }).tap();
  await expect(page.locator('li[data-me]')).toContainText('#cd34');
  await page.getByRole('tab', { name: '씅질이 찾기' }).tap();
  await page.getByRole('tab', { name: '오늘' }).tap();
  await page.getByRole('tab', { name: '친구' }).tap();
  await expect(page.locator('li[data-me]')).toBeVisible();
  expect(asked).toContain(
    `/api/rankings/findSeungjil?scope=friends&playerId=${progress.playerId}&period=today`,
  );
  await shot(page, 'rankings');
  await page.getByRole('button', { name: '닫기' }).tap();
  await expect(page.getByText('팡팡러님, 어서 와요!')).toBeVisible();
});
