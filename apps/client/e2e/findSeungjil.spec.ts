import { mkdirSync } from 'node:fs';
import { coinReward } from '@psv/game-core';
import { MAPS, PLAYER_WALK_SPEED } from '@psv/shared';
import { FIND_START } from '../src/minigames/findSeungjil/rules';
import { PREFS_KEY } from '../src/store/prefs';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t23';
mkdirSync(SHOTS, { recursive: true });

/** 개발 서버의 찾기 게임이 열어 둔 이번 판 숨는 자리 */
const findHide = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvFind?: () => { hide: { x: number; z: number } } };
    return w.__psvFind?.().hide ?? null;
  });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

const progress = {
  version: 1,
  playerId: 'fd01aaaa-0000-4000-8000-000000000000',
  nickname: '탐정',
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
    { nickname: '번개', playerId: 'ab12', score: 18.5, rank: 1 },
    { nickname: '탐정', playerId: 'fd01', score: 24.2, rank: 2 },
  ],
  me: { nickname: '탐정', playerId: 'fd01', score: 24.2, rank: 2 },
};

/** 도로 남쪽 길가 숨는 곳. 걸어서 닿기 쉬워 e2e가 발견까지 간다. 판마다 무작위라 최근 자리 기록으로 이곳만 남긴다 */
const ROADSIDE = { x: 73.5, z: 27.5 };
const ROADSIDE_INDEX = MAPS.parkseung.hideSpots.findIndex(
  (s) => s.x === ROADSIDE.x && s.z === ROADSIDE.z,
);
const OTHER_SPOTS = MAPS.parkseung.hideSpots.map((_, i) => i).filter((i) => i !== ROADSIDE_INDEX);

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
  }, progress);
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.route('**/api/rankings/**', (route) => route.fulfill({ json: rankings }));
});

async function holdFor(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

test('씅질이 찾기: 카운트다운 → 걷기 → 힌트 → 도착하면 "찾았다!" → 결과·제출', async ({ page }) => {
  test.setTimeout(120_000);
  const submitted: { score: number; durationMs: number; game: string }[] = [];
  await page.route('**/api/scores', async (route) => {
    submitted.push(route.request().postDataJSON() as (typeof submitted)[number]);
    await route.fulfill({
      json: {
        accepted: true,
        rankGlobal: 2,
        village: { plays: 4, revealedNow: false, decorationIndex: 3 },
      },
    });
  });
  // 최근 자리가 아닌 곳이 ROADSIDE뿐이라 첫 판은 늘 거기에 숨는다
  await page.addInitScript(
    ({ key, recent }) => {
      localStorage.setItem(key, JSON.stringify({ recentHideSpots: recent }));
    },
    { key: PREFS_KEY, recent: OTHER_SPOTS },
  );
  await page.goto('/?minigame=findSeungjil');
  await page.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-left', '47px');
    s.setProperty('--safe-right', '47px');
    s.setProperty('--safe-bottom', '21px');
  });

  await expect(page.getByRole('status').filter({ hasText: /^[123]$/ })).toBeVisible({
    timeout: 20_000,
  });
  await shot(page, 'find-countdown');
  expect(await findHide(page)).toEqual(ROADSIDE);
  const hide = ROADSIDE;
  await expect(page.getByRole('status')).toHaveText('시작!', { timeout: 6000 });
  await page.waitForTimeout(500);
  await shot(page, 'find-start');
  // 3m 밖에서는 "찾았다!" 버튼이 없다
  await expect(page.getByRole('button', { name: '찾았다!' })).toHaveCount(0);

  // 카메라가 동쪽을 보므로 W = 동쪽으로 걷는다. 도로를 따라 화단을 지난 곳(x≈77.5)까지 간 뒤 남쪽(z≈27.5)으로, 거기서 서쪽으로 다가간다.
  // 걸음은 게임 시간(경과 초) 기준이라 컴퓨터가 느려도 같은 거리를 걷는다(걷기 속도로 시간을 계산)
  const elapsed = () =>
    page.evaluate(() =>
      Number(document.querySelector('[data-testid="hud-score"]')?.textContent ?? '0'),
    );
  // 목표 경과 초에 정확히 멈추려고 프레임마다 확인한다(폴링 간격이 길면 몇 m를 넘어간다)
  const waitElapsed = (seconds: number) =>
    page.waitForFunction(
      (t) => Number(document.querySelector('[data-testid="hud-score"]')?.textContent ?? '0') >= t,
      seconds,
      { polling: 'raf', timeout: 60_000 },
    );
  await page.keyboard.down('KeyW');
  const eastFrom = await elapsed();
  await expect(page.getByText(/^애옹…/)).toBeVisible({ timeout: 6000 });
  await shot(page, 'find-hint');
  await waitElapsed(eastFrom + 8);
  await shot(page, 'find-walk');
  await waitElapsed(eastFrom + (hide.x + 4 - FIND_START.x) / PLAYER_WALK_SPEED);
  await page.keyboard.up('KeyW');
  const southFrom = await elapsed();
  await page.keyboard.down('KeyD');
  await waitElapsed(southFrom + (hide.z - FIND_START.z) / PLAYER_WALK_SPEED);
  await page.keyboard.up('KeyD');

  const found = page.getByRole('button', { name: '찾았다!' });
  for (let i = 0; i < 40 && (await found.count()) === 0; i++) {
    await holdFor(page, 'KeyS', 120);
    await page.waitForTimeout(150);
  }
  await expect(found).toBeVisible();
  await shot(page, 'find-near');
  await found.tap();
  await expect(page.getByText(/^찾았다! \d+\.\d\d초$/)).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, 'find-found');

  await expect(page.getByTestId('result-score')).toHaveText(/^\d+\.\d\d초$/, { timeout: 15_000 });
  const first = submitted[0];
  expect(first).toBeDefined();
  expect(first?.game).toBe('findSeungjil');
  expect(first?.score).toBeGreaterThanOrEqual(2);
  expect((first?.score ?? 0) * 1000).toBeLessThanOrEqual((first?.durationMs ?? 0) + 1000);
  await expect(page.locator('li[data-me]')).toContainText('탐정');
  // 걸어서 바로 찾는 판은 첫 기준(90초 이내)을 넘겨 코인을 받는다
  const reward = coinReward('findSeungjil', first?.score ?? Infinity);
  expect(reward).toBeGreaterThan(0);
  await expect(page.getByTestId('result-coin')).toHaveText(`🪙 +${reward}`);
  await expect(page.getByRole('list', { name: '씅코인 기준' })).toContainText(`${reward}개 ✓`);
  await shot(page, 'find-result');

  // 찾기 성공은 친밀도에 반영돼 기기에 저장된다
  const saved = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as {
      coin: number;
      affinityPoints: number;
      bestScores: Record<string, number>;
    };
    return { coin: p.coin, points: p.affinityPoints, best: p.bestScores.findSeungjil };
  });
  expect(saved.coin).toBe(progress.coin + reward);
  expect(saved.points).toBeGreaterThan(0);
  expect(saved.best).toBe(first?.score);

  // 한 판 더 → 도중에 나가기: 해제가 맞으면 GPU 자원 수가 첫 판 뒤와 같다
  const afterFirst = await rendererMemory(page);
  expect(afterFirst).not.toBeNull();
  await page.getByRole('button', { name: '한 판 더' }).tap();
  await expect(page.getByRole('status')).toHaveText('시작!', { timeout: 20_000 });
  // 방금 숨은 자리(ROADSIDE)는 최근 자리라 다음 판에는 다른 곳에 숨는다
  const nextHide = await findHide(page);
  expect(nextHide).not.toBeNull();
  expect(nextHide).not.toEqual(ROADSIDE);
  await page.getByRole('button', { name: '나가기' }).tap();
  await expect(page.getByText('탐정님, 어서 와요!')).toBeVisible();
  expect(await rendererMemory(page)).toEqual(afterFirst);
  expect(submitted).toHaveLength(1);
});

test('도중에 나가면 기록을 보내지 않고 마을로 돌아간다', async ({ page }) => {
  test.setTimeout(60_000);
  let submitted = 0;
  await page.route('**/api/scores', (route) => {
    submitted++;
    return route.abort('connectionrefused');
  });
  await page.goto('/?minigame=findSeungjil');
  await expect(page.getByRole('status')).toHaveText('시작!', { timeout: 20_000 });
  await page.waitForTimeout(300);
  await shot(page, 'quit-start');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1200);
  await shot(page, 'quit-walk');
  await expect(page.getByText(/^애옹…/)).toBeVisible({ timeout: 6000 });
  await shot(page, 'quit-hint');
  await page.keyboard.up('KeyW');
  await page.getByRole('button', { name: '나가기' }).tap();
  await expect(page.getByText('탐정님, 어서 와요!')).toBeVisible();
  await page.waitForTimeout(500);
  expect(submitted).toBe(0);
});
