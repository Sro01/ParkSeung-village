import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { markHintsSeen, probe, walkTo } from './helpers';

// 실제 서버(playwright.config의 두 번째 webServer)에 붙어 3D 샌드박스를 두 주민이 함께 쓴다.
// 위치는 화면에 보이는 것(상대 이름표의 화면 좌표)으로만 확인한다.
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t18c';
mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/e2e-${name}-${test.info().project.name}.png` });
}

function progressFor(nickname: string, gender: 'male' | 'female') {
  return {
    version: 1,
    playerId: randomUUID(),
    nickname,
    gender,
    outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
    coin: 3,
    bugeo: 3,
    churu: 0,
    affinityPoints: 0,
    affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
    biteMarks: [],
    ownedItems: ['top_basic', 'bottom_basic'],
    villageCodes: [],
    revealSeen: [],
    bestScores: {},
    homeLayout: [],
    updatedAt: 1,
  };
}

async function resident(browser: Browser, nickname: string, gender: 'male' | 'female', query = '') {
  const { baseURL, viewport, hasTouch, isMobile, userAgent, deviceScaleFactor } =
    test.info().project.use;
  const context = await browser.newContext({
    baseURL,
    viewport,
    hasTouch,
    isMobile,
    userAgent,
    deviceScaleFactor,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(
    (p) => {
      localStorage.setItem('psv.pwaHintSeen', '1');
      if (!localStorage.getItem('psv.progress.v1')) {
        localStorage.setItem('psv.progress.v1', JSON.stringify(p));
      }
    },
    progressFor(nickname, gender),
  );
  await markHintsSeen(page);
  await page.goto(`/?mute=1${query}`);
  await expect(page.getByText(`${nickname}님, 어서 와요!`)).toBeVisible();
  return { page, errors };
}

/** 다른 spec(공개 채널)과 섞이지 않게 친구 마을을 새로 만들어 둘이 들어간다 */
async function enterNewVillage(a: Page, b: Page) {
  await a.getByRole('button', { name: '마을 만들기' }).tap();
  const shown = (await a.getByTestId('village-code').textContent()) ?? '';
  await a.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await b.getByLabel('마을 코드').fill(shown);
  await b.getByRole('button', { name: '코드로 입장' }).tap();
  for (const page of [a, b]) {
    await expect(page.getByTestId('channel-label')).toHaveText(
      `박승마을 · ${shown.replace('-', '')}`,
    );
    await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  }
}

const rendererMemory = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & {
      __psvRendererMemory?: () => { geometries: number; textures: number };
    };
    return w.__psvRendererMemory?.() ?? null;
  });

async function walk(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

/** 그 주민의 머리 위 이름표 */
const nameTag = (page: Page, nickname: string) =>
  page.locator('[data-label-id]', { hasText: nickname });

async function center(page: Page, nickname: string) {
  const box = await nameTag(page, nickname).boundingBox();
  expect(box).not.toBeNull();
  return { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
}

test('샌드박스(친구 마을): 서로의 이름표가 보이고, 이모티콘 말풍선이 뜨고, 걸으면 상대 화면에서 움직이고, 새로고침해도 한 명으로 돌아온다', async ({
  browser,
}, info) => {
  // 3D 두 화면을 함께 돌리는 무거운 시험이라 크로미움에서만 돈다(웹킷은 lobby·patChallenge spec이 본다)
  test.skip(info.project.name !== 'chromium-phone', '3D 두 화면 시험은 크로미움에서만');
  test.setTimeout(120_000);
  const a = await resident(browser, '고양이집사', 'female');
  const b = await resident(browser, '츄르셔틀', 'male');
  await enterNewVillage(a.page, b.page);
  await expect(a.page.getByTestId('player-count')).toHaveText('2명');

  // 스폰 자리가 무작위라 상대가 카메라 뒤일 수 있다: 두 카메라 모두 처음엔 동쪽(도로 앞)을 보므로
  // B가 먼저 앞으로 걸어 A의 시야에 들어간다
  await expect(nameTag(a.page, '고양이집사')).toBeVisible();
  await walk(b.page, 'KeyW', 2000);
  await expect(nameTag(a.page, '츄르셔틀')).toBeVisible();
  await shot(a.page, 'two-residents');

  // 이모티콘: B가 보낸 👋가 A 화면의 B 머리 위에 뜬다
  await b.page.getByRole('button', { name: '이모티콘·채팅' }).tap();
  await b.page.getByRole('button', { name: '이모티콘', exact: true }).tap();
  await b.page.getByRole('button', { name: '이모티콘 👋' }).tap();
  await expect(a.page.locator('[data-label]', { hasText: '츄르셔틀' })).toContainText('👋');
  await shot(a.page, 'emote');
  await b.page.getByRole('button', { name: '채팅 접기' }).tap();

  // A가 B를 지나 앞으로 가면 B 화면에 A 이름표가 보이고, 더 걸으면 그 이름표가 움직인다
  await walk(a.page, 'KeyW', 3500);
  await expect(nameTag(b.page, '고양이집사')).toBeVisible();
  await b.page.waitForTimeout(500);
  const before = await center(b.page, '고양이집사');
  // B의 시선(동쪽)과 직각으로 걸어야 화면에서 크게 움직인다. 시작 자리가 도로 남쪽이라 북쪽이 트여 있다
  await walk(a.page, 'KeyA', 1000);
  await expect
    .poll(async () => {
      const now = await center(b.page, '고양이집사');
      return Math.hypot(now.x - before.x, now.y - before.y);
    })
    .toBeGreaterThan(20);
  await shot(b.page, 'after-walk');

  // Review Focus 2: 새로고침 뒤 20초 안이면 같은 자리로 돌아오고 상대 화면에 이름표가 하나만 있다
  await a.page.reload();
  await expect(a.page.getByTestId('player-count')).toHaveText('2명');
  await expect(a.page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  // 그사이 A가 B를 지나쳐 B는 A 카메라 뒤에 있을 수 있다: 이름표가 하나 있는지만 본다
  await expect(nameTag(a.page, '츄르셔틀')).toHaveCount(1);
  await expect(b.page.getByTestId('player-count')).toHaveText('2명');
  await expect(nameTag(b.page, '고양이집사')).toHaveCount(1);

  // HUD 묶음은 화면(844×390) 안에 있고 서로 겹치지 않는다
  const boxes = await a.page
    .locator('[data-ui]:visible')
    .evaluateAll((els) =>
      els
        .filter((el) => !el.hasAttribute('data-label-id'))
        .map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    );
  for (const r of boxes) {
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(844);
    expect(r.bottom).toBeLessThanOrEqual(390);
  }

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  await a.page.context().close();
  await b.page.context().close();
});

test('미니게임 왕복: 입구 앞 행동 버튼으로 궁디팡팡 챌린지 → 결과 → 마을로 돌아오면 같은 자리, GPU 자원 수도 같다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(150_000);
  // 화질 단계마다 쓰는 텍스처 수가 달라, 도중에 단계가 바뀌면 누수가 아니어도 값이 다르다
  const a = await resident(browser, '팡팡주민', 'female', '&quality=bare');
  await a.page.getByRole('button', { name: '마을 만들기' }).tap();
  await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(a.page.getByTestId('channel-label')).toHaveText(/^박승마을 · /);
  await expect(a.page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => probe(a.page)).not.toBeNull();

  // 스폰 → 도로(z 21.5)를 따라 동쪽 → 광장 남쪽으로 내려가 궁디팡팡 입구(95, 33.5) 북쪽 앞
  const start = await probe(a.page);
  await walkTo(a.page, { x: start?.x ?? 9.5, z: 21.5 });
  await walkTo(a.page, { x: 87, z: 21.5 });
  const action = a.page.getByRole('button', { name: '궁디팡팡 챌린지 시작' });
  await expect(action).toHaveCount(0);
  await walkTo(a.page, { x: 87, z: 28 });
  await walkTo(a.page, { x: 95, z: 32.4 });
  await expect(action).toBeVisible();
  await shot(a.page, 'entrance');

  await a.page.waitForTimeout(500);
  const before = await probe(a.page);
  const memory = await rendererMemory(a.page);
  if (!memory) throw new Error('GPU 자원 수를 읽지 못했다');
  await action.tap();
  const pat = a.page.getByRole('button', { name: '팡팡!' });
  await expect(pat).toBeVisible({ timeout: 20_000 });
  // 미니게임 동안 샌드박스 이름표가 그 화면 위에 남지 않는다
  await expect(a.page.locator('[data-label]:visible')).toHaveCount(0);
  // 카운트다운(3초) 뒤 몇 번 두드려 서버가 받는 점수로 끝낸다
  await a.page.waitForTimeout(3500);
  for (let i = 0; i < 15; i++) {
    await pat.tap();
    await a.page.waitForTimeout(120);
  }
  await a.page.getByRole('button', { name: '마을로' }).tap({ timeout: 30_000 });

  await expect(a.page.getByTestId('channel-label')).toBeVisible();
  await expect(nameTag(a.page, '팡팡주민')).toBeVisible();
  // 이 판으로 마을 발전도가 1이 되어 첫 장식(메시 하나)이 놓인다. 맵 전체의 그림자를 구우므로 화면 밖에 있어도 센다
  await expect
    .poll(() => rendererMemory(a.page))
    .toEqual({ ...memory, geometries: memory.geometries + 1 });
  const after = await probe(a.page);
  expect(after?.x).toBeCloseTo(before?.x ?? NaN, 3);
  expect(after?.z).toBeCloseTo(before?.z ?? NaN, 3);
  // 돌아온 사이 씅질이가 북어를 달라시거나 쫓아오면(확률) 입구 버튼 대신 북어 버튼이 나오는 것이 정상이다
  const catBusy = a.page.getByText(/이장님에게 쫓기는 중…|이장님이 북어를 달라신다/);
  if (!(await catBusy.first().isVisible())) await expect(action).toBeVisible();
  await shot(a.page, 'back-from-minigame');
  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

test('석상에서 씅코인을 받으면 코인이 위쪽 칩으로 날아가고 연출 요소는 지워진다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(120_000);
  const { page, errors } = await resident(browser, '석상지기', 'female');
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(page.getByTestId('channel-label')).toHaveText(/^박승마을 · /);
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  await walkTo(page, { x: 80, z: 20 }, { radius: 1.5 });
  await walkTo(page, { x: 83.5, z: 16.5 }, { radius: 0.7 });
  const claim = page.getByRole('button', { name: '씅코인 받기' });
  await expect(claim).toBeEnabled({ timeout: 30_000 });
  // 연출은 1초 남짓이라 만들어진 요소를 생기는 순간 적어 둔다
  await page.evaluate(() => {
    const w = window as Window & { __coinFx?: string[] };
    w.__coinFx = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.dataset.coinFx) {
            w.__coinFx?.push(node.dataset.coinFx);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await claim.tap();
  await expect(page.getByLabel('씅코인 8개', { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __coinFx?: string[] }).__coinFx))
    .toEqual(['coin', 'coin', 'coin', 'coin', 'coin', 'plus']);
  await expect(page.locator('[data-coin-fx]')).toHaveCount(0, { timeout: 10_000 });
  await shot(page, 'statue-claimed');
  expect(errors).toEqual([]);
});
