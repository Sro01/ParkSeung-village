import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { markHintsSeen, pressMenuItem } from './helpers';

// 실제 서버(playwright.config의 두 번째 webServer)에 붙는다. 주민마다 다른 playerId를 쓴다.
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t18b';
mkdirSync(SHOTS, { recursive: true });
// 방에 들어가면 3D 마을을 두 화면에서 그린다: 다른 3D spec과 함께 돌면 탭 하나가 2초 넘게 걸려 기본 30초가 모자라다
test.describe.configure({ timeout: 60_000 });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

function progressFor(nickname: string) {
  return {
    version: 1,
    playerId: randomUUID(),
    nickname,
    gender: 'female',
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

/** 진행을 넣은 새 컨텍스트에서 로비를 연다 */
async function resident(browser: Browser, nickname: string): Promise<Page> {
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
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    if (!localStorage.getItem('psv.progress.v1')) {
      localStorage.setItem('psv.progress.v1', JSON.stringify(p));
    }
  }, progressFor(nickname));
  await markHintsSeen(page);
  await page.goto('/?mute=1');
  await expect(page.getByText(`${nickname}님, 어서 와요!`)).toBeVisible();
  return page;
}

async function openChat(page: Page) {
  if (!(await page.getByRole('log').isVisible())) {
    await page.getByRole('button', { name: '이모티콘·채팅' }).tap();
  }
  await expect(page.getByRole('log')).toBeVisible();
}

async function expectInsideViewport(page: Page, selector: string) {
  const boxes = await page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.top).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(844);
    expect(b.bottom).toBeLessThanOrEqual(390);
  }
}

test('공개 채널: 두 주민이 서로 2명을 보고, 문구가 상대 로그에 뜨고, 새로고침해도 같은 자리로 돌아온다', async ({
  browser,
}, info) => {
  // 공개 채널은 같은 서버의 다른 프로젝트 실행과 섞이므로 한 브라우저에서만 돈다
  test.skip(info.project.name !== 'chromium-phone', '공개 채널 인원 수는 한 실행에서만 센다');
  test.setTimeout(120_000);
  const a = await resident(browser, '고양이집사');
  const b = await resident(browser, '츄르셔틀');
  await shot(a, 'lobby');
  await expectInsideViewport(a, 'main button:visible, main input:visible');

  await a.getByRole('button', { name: '공개 채널 입장' }).tap();
  await expect(a.getByTestId('channel-label')).toHaveText(/박승마을 \d+채널/);
  // 공개 채널은 발전도 칩 대신 친구 마을 안내
  await expect(
    a.getByRole('button', { name: '친구 마을을 만들면 처음부터 직접 꾸밀 수 있어요' }),
  ).toBeVisible();
  await b.getByRole('button', { name: '공개 채널 입장' }).tap();
  await expect(a.getByTestId('player-count')).toHaveText('2명');
  await expect(b.getByTestId('player-count')).toHaveText('2명');
  await expect(b.getByTestId('channel-label')).toHaveText(
    (await a.getByTestId('channel-label').textContent()) ?? '',
  );

  await openChat(a);
  await openChat(b);
  // 공개 채널에는 자유 입력창이 없다
  await expect(a.getByRole('textbox')).toHaveCount(0);
  await a.getByRole('button', { name: '안녕!', exact: true }).tap();
  await expect(b.getByRole('log')).toContainText('고양이집사 안녕!');
  await expect(a.getByRole('log')).toContainText('고양이집사 안녕!');
  await a.getByRole('button', { name: '미니맵 크게 보기' }).tap();
  await a.waitForTimeout(300);
  await shot(a, 'sandbox-public');
  // 문구 줄은 가로로 넘겨 보는 목록이라 HUD 묶음 상자만 본다
  await expectInsideViewport(a, '[data-ui]:visible');

  // Review Focus 2: 새로고침(폰 잠금 뒤 페이지가 다시 뜬 경우) 20초 안이면 같은 주민으로 돌아오고 겹치지 않는다
  const seat = a.locator('[data-session-id]');
  const before = await seat.getAttribute('data-session-id');
  expect(before).toBeTruthy();
  await a.reload();
  await expect(a.getByTestId('player-count')).toHaveText('2명');
  await expect(seat).toHaveAttribute('data-session-id', before ?? '');
  await expect(b.getByTestId('player-count')).toHaveText('2명');

  await pressMenuItem(a, '나가기');
  await expect(a.getByText('고양이집사님, 어서 와요!')).toBeVisible();
  await expect(b.getByTestId('player-count')).toHaveText('1명');
  await a.context().close();
  await b.context().close();
});

test('친구 마을: 만들기 → 코드 표시 → 다른 주민이 소문자 코드로 입장 → 자유 채팅이 보인다', async ({
  browser,
}) => {
  const a = await resident(browser, '마을이장');
  const b = await resident(browser, '옆집주민');

  await a.getByRole('button', { name: '마을 만들기' }).tap();
  const dialog = a.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '마을을 만들었어요' })).toBeVisible();
  await expect(dialog).toContainText('친구에게 코드를 알려 주세요');
  const shown = (await a.getByTestId('village-code').textContent()) ?? '';
  expect(shown).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  const code = shown.replace('-', '');
  await shot(a, 'village-code');
  await dialog.getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(a.getByTestId('channel-label')).toHaveText(`박승마을 · ${code}`);

  await b.getByLabel('마을 코드').fill(` ${shown.toLowerCase()} `);
  await b.getByRole('button', { name: '코드로 입장' }).tap();
  await expect(b.getByTestId('channel-label')).toHaveText(`박승마을 · ${code}`);
  await expect(a.getByTestId('player-count')).toHaveText('2명');
  await expect(b.getByTestId('player-count')).toHaveText('2명');
  const codes = await b.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as { villageCodes?: string[] })
        .villageCodes,
  );
  expect(codes).toEqual([code]);

  await openChat(a);
  await openChat(b);
  const input = a.getByRole('textbox', { name: '채팅 입력' });
  await input.fill('같이 팡팡하러 가자');
  await a.getByRole('button', { name: '보내기' }).tap();
  await expect(b.getByRole('log')).toContainText('마을이장 같이 팡팡하러 가자');
  await shot(b, 'sandbox-friend');
  await expectInsideViewport(b, '[data-ui]:visible, [data-ui] input:visible');

  // 나갔다가 로비의 "내 마을" 목록에서 바로 다시 들어간다
  await pressMenuItem(b, '나가기');
  await expect(b.getByRole('button', { name: `마을 ${code}로 입장` })).toBeVisible();
  await shot(b, 'lobby-recent');
  await b.getByRole('button', { name: `마을 ${code}로 입장` }).tap();
  await expect(b.getByTestId('channel-label')).toHaveText(`박승마을 · ${code}`);
  await a.context().close();
  await b.context().close();
});

test('없는 마을 코드는 "없는 마을이에요"를 보여 주고 마을을 만들지 않는다', async ({ browser }) => {
  const a = await resident(browser, '길잃은주민');
  const input = a.getByLabel('마을 코드');
  await input.fill('abc0de');
  await expect(a.getByRole('alert')).toContainText('0, 1, O, I, L');
  await expect(a.getByRole('button', { name: '코드로 입장' })).toBeDisabled();

  // 서버에 없는 정상 형식 코드(혼동 문자 없음)
  await input.fill('zz-zz22');
  await a.getByRole('button', { name: '코드로 입장' }).tap();
  await expect(a.getByRole('alert')).toContainText('없는 마을이에요');
  await expect(a.getByText('길잃은주민님, 어서 와요!')).toBeVisible();
  await shot(a, 'lobby-no-village');
  const server = `http://localhost:${process.env.E2E_SERVER_PORT ?? 2571}`;
  const res = await a.request.get(`${server}/api/villages/ZZZZ22`);
  expect(res.status()).toBe(404);
  await a.context().close();
});

test('다른 기기에서 꾸민 집: 최신 기록을 다 받기 전에는 시작하지 않고, 화면을 가렸다 와도 덮지 않는다', async ({
  browser,
  page,
}) => {
  const old = { ...progressFor('두기기'), updatedAt: 1_000 };
  const homeLayout = [{ id: 'furn_plant', x: 2, z: 2, rot: 0 }];
  const phone = await browser.newPage();
  await phone.addInitScript((p) => localStorage.setItem('psv.progress.v1', JSON.stringify(p)), {
    ...old,
    coin: 50,
    ownedItems: [...old.ownedItems, 'furn_plant'],
    homeLayout,
    updatedAt: 2_000,
  });
  const stored = phone.waitForResponse((r) => r.url().endsWith('/api/players') && r.ok());
  await phone.goto(`${test.info().project.use.baseURL ?? ''}/?mute=1`);
  await stored;
  await phone.close();

  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/players', async (route) => {
    await held;
    await route.continue();
  });
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    localStorage.setItem('psv.progress.v1', JSON.stringify(p));
  }, old);
  await page.goto('/?mute=1');
  await expect(page.getByText('최신 기록을 불러오는 중…')).toBeVisible();
  await expect(page.getByText('두기기님, 어서 와요!')).toBeHidden();
  await shot(page, 'first-sync');
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  release();
  await expect(page.getByText('두기기님, 어서 와요!')).toBeVisible();
  const mine = await page.evaluate(
    () => JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as unknown,
  );
  expect(mine).toMatchObject({ coin: 50, homeLayout });
});
