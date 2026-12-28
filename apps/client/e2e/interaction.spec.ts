import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { findPath } from '@psv/game-core';
import { MAPS } from '@psv/shared';
import { markHintsSeen } from './helpers';

// 실제 서버에 붙어 씅질이에게 걸어가 메뉴 → 북어 드리기 → 궁디팡팡 연타까지 화면 조작으로 한다.
// 씅질이가 돌아다니므로 개발 서버의 탐침(window.__psvSandbox)으로 위치를 읽어 키보드로 따라간다.
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t19';
// sandboxRules의 CALL_KEEP
const CAT_BUTTON_RANGE = 4;
mkdirSync(SHOTS, { recursive: true });
// 다른 3D spec과 함께 돌면 프레임이 느려 따라가기가 오래 걸린다
test.describe.configure({ timeout: 240_000 });

interface Probe {
  x: number;
  z: number;
  ry: number;
  cat: { x: number; z: number; state: string } | null;
  seat: string | null;
}

const probe = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => Probe };
    return w.__psvSandbox?.() ?? null;
  });

async function resident(browser: Browser, nickname: string) {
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
    {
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
    },
  );
  await markHintsSeen(page);
  await page.goto('/?mute=1');
  await expect(page.getByText(`${nickname}님, 어서 와요!`)).toBeVisible();
  return { page, errors };
}

/**
 * 씅질이 곁(옆 1.5m)으로 키보드로 따라간다. 카메라를 돌리지 않으면 박승마을에서 W = 동쪽, D = 남쪽.
 * 집·화단은 길을 찾아 돌아가고, 그래도 막히면 잠깐 옆으로 비켜 선다. `until`이 참이 되면 멈춘다
 */
async function followCat(page: Page, until: () => Promise<boolean>, timeoutMs = 60_000) {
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
  let last: Probe | null = null;
  let lastMovedAt = Date.now();
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (await until()) return;
      const p = await probe(page);
      if (!p?.cat) throw new Error('씅질이 위치를 모른다');
      const me = { x: p.x, z: p.z };
      const beside = { x: p.cat.x - 1.5, z: p.cat.z };
      const path = findPath(MAPS.parkseung, me, beside) ?? findPath(MAPS.parkseung, me, p.cat);
      const next = path?.find((c) => Math.hypot(c.x - p.x, c.z - p.z) > 0.4);
      const dx = (next ?? beside).x - p.x;
      const dz = (next ?? beside).z - p.z;
      if (Math.hypot(beside.x - p.x, beside.z - p.z) < 0.5) {
        await setKeys(new Set());
        await page.waitForTimeout(150);
        continue;
      }
      if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) {
        last = p;
        lastMovedAt = Date.now();
      } else if (Date.now() - lastMovedAt > 1200) {
        await setKeys(new Set([Math.abs(dx) > Math.abs(dz) ? 'KeyA' : 'KeyW']));
        await page.waitForTimeout(600);
        last = null;
        continue;
      }
      const want = new Set<string>();
      if (Math.abs(dx) > 0.2) want.add(dx > 0 ? 'KeyW' : 'KeyS');
      if (Math.abs(dz) > 0.2) want.add(dz > 0 ? 'KeyD' : 'KeyA');
      await setKeys(want);
      await page.waitForTimeout(50);
    }
    throw new Error('씅질이에게 닿지 못했다');
  } finally {
    await setKeys(new Set());
  }
}

const bugeoCount = async (page: Page) =>
  Number((await page.getByLabel(/^북어 \d+개$/).getAttribute('aria-label'))?.match(/\d+/)?.[0]);

test('채팅으로 앉고 점프로 일어나기 → 씅질이 버튼으로 메뉴 → 1단계 상호작용만 열림 → 북어 드리기 → +4·북어 -1 → 궁디팡팡 10번 성공', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  const { page, errors } = await resident(browser, '북어집사');
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(page.getByTestId('channel-label')).toHaveText(/^박승마을 · /);
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => probe(page).then((p) => p?.cat ?? null)).not.toBeNull();
  // 씅질이가 멀면 버튼이 없다(그날 자리가 스폰 곁이면 건너뛴다)
  const catButton = page.getByRole('button', { name: '씅질이', exact: true });
  const first = await probe(page);
  const gap = first?.cat ? Math.hypot(first.cat.x - first.x, first.cat.z - first.z) : 0;
  if (gap > CAT_BUTTON_RANGE + 2) await expect(catButton).toHaveCount(0);

  // 채팅창의 🪑로 아무 데서나 앉고, 이모티콘을 보내도 앉아 있다가, 점프로 일어난다
  const mySeat = () => probe(page).then((p) => p?.seat ?? null);
  await page.getByRole('button', { name: '이모티콘·채팅' }).tap();
  await page.getByRole('button', { name: '이모티콘', exact: true }).tap();
  const chair = page.getByRole('button', { name: '바닥에 앉기' });
  await chair.tap();
  await expect.poll(mySeat).toBe('ground');
  await expect(chair).toBeDisabled();
  await page.getByRole('button', { name: '이모티콘 👋' }).tap();
  await page.waitForTimeout(600);
  expect(await mySeat()).toBe('ground');
  await shot(page, 'sit-ground');
  await page.getByRole('button', { name: '점프' }).tap();
  await expect.poll(mySeat).toBeNull();
  await page.getByRole('button', { name: '채팅 접기' }).tap();

  const demandButton = page.getByRole('button', { name: '북어 드리기', exact: true });
  const menu = page.getByRole('dialog', { name: '씅질이 메뉴' });
  let gave = false;
  const quick = { timeout: 2500 };
  for (let attempt = 0; attempt < 4 && !gave; attempt++) {
    await followCat(
      page,
      async () => (await catButton.isVisible()) || (await demandButton.isVisible()),
    );
    // 오늘 첫 인사(+5) 단계 상승 카드가 뜨면 닫는다
    const ok = page.getByRole('button', { name: '좋아요' });
    if (await ok.isVisible()) await ok.tap(quick).catch(() => undefined);
    if (await catButton.isVisible()) {
      await shot(page, 'cat-button');
      await catButton.tap(quick).catch(() => undefined);
      if (!(await menu.isVisible())) continue;
      // 다른 곳을 누르면 닫힌다
      await page.touchscreen.tap(420, 120);
      await expect(menu).toBeHidden();
      await catButton.tap(quick).catch(() => undefined);
      if (!(await menu.isVisible())) continue;
      // 씅질이가 걸어가도 메뉴는 열려 있다
      await page.waitForTimeout(3000);
      await expect(menu).toBeVisible();
      await shot(page, 'menu');
      // 1단계: 북어 드리기·궁디팡팡만 누를 수 있고, 잠긴 것은 누르면 까닭을 알린다
      await expect(menu.locator('li button[aria-disabled=false]')).toHaveCount(2);
      // Playwright는 aria-disabled 버튼을 누를 수 없다고 보고 기다리므로 force로 누른다
      await menu.getByRole('button', { name: '같이 산책하기 (캔따개부터)' }).tap({ force: true });
      await expect(menu.getByRole('status')).toContainText('4단계 캔따개부터');
      await shot(page, 'menu-locked');
      await menu.getByRole('button', { name: '북어 드리기' }).tap();
      await expect(menu).toBeHidden();
      await shot(page, 'cat-coming');
    } else {
      // 마침 쫓기고 있으면 같은 자리의 북어 버튼으로 드린다
      await demandButton.tap(quick).catch(() => undefined);
    }
    // 가만히 있으면 씅질이가 와서 받는다
    gave = await expect
      .poll(() => bugeoCount(page), { timeout: 25_000 })
      .toBe(2)
      .then(
        () => true,
        () => false,
      );
    // 상태는 바로 오고 위치는 보간돼 조금 늦게 닿는다
    const catGap = () =>
      probe(page).then((p) => (p?.cat ? Math.hypot(p.cat.x - p.x, p.cat.z - p.z) : Infinity));
    if (gave) await expect.poll(catGap, { timeout: 1500, intervals: [50] }).toBeLessThan(1.6);
  }
  expect(gave).toBe(true);
  // 북어를 달라신 뒤 12초를 넘기면 쫓긴다. 그때 드린 북어는 친밀도 대신 추격을 푼다
  const chased = await page.getByText('이장님에게 쫓기는 중').isVisible();
  if (!chased) await expect(page.getByText('친밀도 +4 💗')).toBeAttached();

  // 북어를 드린 뒤 곧바로 궁디팡팡 연타 UI(서버 팡팡 창 8초 안)
  const mash = page.getByTestId('pat-mash');
  await expect(mash).toBeVisible();
  if (!chased) await expect(mash).toContainText('이제 궁디팡팡!');
  await shot(page, 'pat-mash');
  // 손가락 10번을 페이지 안에서 곧바로 보낸다: 다른 3D spec과 함께 돌면 Playwright tap 한 번이 2초 넘게 걸려
  // 3초 창을 넘긴다(실패하면 연타 UI가 닫히는 것까지가 정상 동작)
  await mash.evaluate(async (el) => {
    for (let i = 0; i < 10; i++) {
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 100 + i,
          pointerType: 'touch',
        }),
      );
      await new Promise((r) => setTimeout(r, 60));
    }
  });
  await expect(mash).toBeHidden();
  await expect(
    page.getByText(chased ? '이장님이 만족하셨다' : '이장님이 기분 좋아 보인다'),
  ).toBeVisible();
  expect(await bugeoCount(page)).toBe(2);
  await shot(page, 'after-pat');
  expect(errors).toEqual([]);
  await page.context().close();
});

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/e2e-${name}-${test.info().project.name}.png` });
}
