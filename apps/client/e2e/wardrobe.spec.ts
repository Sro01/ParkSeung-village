import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { markHintsSeen, pressMenuItem } from './helpers';

const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t24';
mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

const progress = {
  version: 1,
  nickname: '옷쟁이',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
  coin: 20,
  bugeo: 20,
  churu: 0,
  affinityPoints: 0,
  affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
  biteMarks: ['leftArm', 'neck'],
  ownedItems: ['top_basic', 'bottom_basic'],
  villageCodes: [],
  revealSeen: [],
  bestScores: {},
  homeLayout: [],
  updatedAt: 1,
};

const saved = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('psv.progress.v1') ?? 'null'));

const memory = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & {
      __psvRendererMemory?: () => { geometries: number; textures: number };
    };
    return w.__psvRendererMemory?.() ?? null;
  });

const canvasShown = (page: Page) =>
  page.evaluate(() => document.querySelector('canvas')?.style.visibility === 'visible');

test.beforeEach(async ({ page }) => {
  // 서버는 프로젝트·재시도가 같이 쓴다. 같은 playerId면 앞 실행에서 산 옷과 쓴 씅코인이 백업 병합으로 따라온다
  await page.addInitScript(
    (p) => {
      localStorage.setItem('psv.pwaHintSeen', '1');
      if (!localStorage.getItem('psv.progress.v1')) {
        localStorage.setItem('psv.progress.v1', JSON.stringify(p));
      }
    },
    { ...progress, playerId: randomUUID() },
  );
  await markHintsSeen(page);
  await page.goto('/?mute=1');
});

test('옷장: 구매 → 착용 → 새로고침 뒤에도 유지, 도감 스위치, 미리보기 해제', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  // 노치가 있는 폰처럼 안전 영역을 준다
  await page.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-left', '47px');
    s.setProperty('--safe-right', '47px');
    s.setProperty('--safe-bottom', '21px');
  });

  await expect(page.getByRole('button', { name: '옷장' })).toBeVisible();
  await shot(page, '0-lobby');

  // 한 번 열고 닫아 공용 자원(주민 재질 등)을 올려 둔 뒤 기준값을 잰다
  await page.getByRole('button', { name: '옷장' }).tap();
  await expect.poll(() => canvasShown(page)).toBe(true);
  await page.getByRole('button', { name: '닫기' }).tap();
  await expect.poll(() => canvasShown(page)).toBe(false);
  const before = await memory(page);
  expect(before).not.toBeNull();

  await page.getByRole('button', { name: '옷장' }).tap();
  await expect.poll(() => canvasShown(page)).toBe(true);
  await page.waitForTimeout(800);
  await shot(page, '1-wardrobe-top');

  // 패널이 안전 영역 안에 있다
  const panel = await page.locator('[data-ui]').filter({ hasText: '북어' }).first().boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(844 - 47 + 1);
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(390 - 21 + 1);

  // 목록은 안에서만 스크롤된다(세로 터치 스크롤 허용)
  const list = page.locator('[role="tabpanel"]').first();
  expect(await list.evaluate((el) => getComputedStyle(el).touchAction)).toBe('pan-y');
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  // 입어 보기만으로는 진행이 안 바뀐다
  await page
    .getByRole('button', { name: /흰 반팔/ })
    .first()
    .tap();
  expect((await saved(page)).outfit.top).toBe('top_basic');

  const row = page.getByRole('listitem', { name: '흰 반팔' });
  await row.getByRole('button', { name: /사기/ }).tap();
  await expect.poll(async () => (await saved(page)).coin).toBe(14);
  await row.getByRole('button', { name: '입기' }).tap();
  await expect.poll(async () => (await saved(page)).outfit.top).toBe('top_short_white');
  await page.waitForTimeout(300);
  await shot(page, '2-wardrobe-worn');

  await page.getByRole('tab', { name: '모자' }).tap();
  await page
    .getByRole('button', { name: /밀짚모자/ })
    .first()
    .tap();
  await page.waitForTimeout(300);
  await shot(page, '3-wardrobe-hat-tryon');

  await page.getByRole('tab', { name: '간식' }).tap();
  await shot(page, '4-wardrobe-snack');
  await page.getByRole('button', { name: '츄르 사기' }).tap();
  await expect.poll(async () => (await saved(page)).churu).toBe(1);
  expect((await saved(page)).coin).toBe(11);

  await page.getByRole('button', { name: '닫기' }).tap();
  await expect.poll(() => canvasShown(page)).toBe(false);
  await page.waitForTimeout(300);
  expect(await memory(page)).toEqual(before);

  // 새로고침 뒤에도 유지
  await page.reload();
  expect((await saved(page)).outfit.top).toBe('top_short_white');
  await page.getByRole('button', { name: '옷장' }).tap();
  await expect(
    page.getByRole('listitem', { name: '흰 반팔' }).getByRole('button', { name: '착용 중' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: '닫기' }).tap();

  // 도감
  await page.getByRole('button', { name: '도감' }).tap();
  await expect(page.getByText('2/5')).toBeVisible();
  await shot(page, '5-collection');
  const toggle = page.getByRole('switch', { name: '내 캐릭터에 자국 보이기' });
  await toggle.tap();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('psv.prefs.v1') ?? '{}').showBiteMarks,
    ),
  ).toBe(false);
  await shot(page, '6-collection-off');
  await page.getByRole('button', { name: '닫기' }).tap();
  await expect(page.getByRole('button', { name: '옷장' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('샌드박스 위에서 옷장을 열면 미리보기가 덮이고, 닫으면 같은 자리·같은 GPU 자원으로 돌아온다', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.getByRole('button', { name: '마을 만들기' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(page.getByTestId('channel-label')).toBeVisible();
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  await page.waitForTimeout(500);

  const probe = () =>
    page.evaluate(() => {
      const w = window as Window & { __psvSandbox?: () => { x: number; z: number; ry: number } };
      const me = w.__psvSandbox?.();
      // 씅질이는 서버가 계속 움직이므로 내 자리만 본다
      return me ? { x: me.x, z: me.z, ry: me.ry } : null;
    });
  const spot = await probe();
  expect(spot).not.toBeNull();
  await shot(page, '7-sandbox-hud');

  const openClose = async (look: boolean) => {
    await pressMenuItem(page, '옷장');
    await expect(page.getByRole('tablist', { name: '옷 종류' })).toBeVisible();
    await page.waitForTimeout(look ? 900 : 300);
    if (look) await shot(page, '8-wardrobe-over-sandbox');
    await page.getByRole('button', { name: '닫기' }).tap();
    await expect(page.getByTestId('channel-label')).toBeVisible();
  };
  await openClose(false);
  const before = await memory(page);
  await openClose(true);
  await page.waitForTimeout(300);
  expect(await memory(page)).toEqual(before);
  expect(await probe()).toEqual(spot);
  await shot(page, '9-sandbox-after');

  await pressMenuItem(page, '도감');
  await expect(page.getByRole('switch', { name: '내 캐릭터에 자국 보이기' })).toBeVisible();
  await page.getByRole('button', { name: '닫기' }).tap();
  await expect(page.getByTestId('channel-label')).toBeVisible();
  expect(errors).toEqual([]);
});
