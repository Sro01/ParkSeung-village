import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import { findPath } from '@psv/game-core';
import {
  furnitureCenter,
  furnitureDef,
  MAPS,
  ROOM_LIGHT_ID,
  type HomeStyle,
  type PlacedFurniture,
  type Vec2,
} from '@psv/shared';
import { PerspectiveCamera, Vector3 } from 'three';
import type * as netRoom from '../src/net/room';
import { editCameraPose } from '../src/render/sandbox/homeEditor';
import { markHintsSeen, pressMenuItem, walkTo } from './helpers';

// 실제 서버: 9판 + 1판으로 101동을 연 친구 마을에서, 집주인이 마이룸을 꾸미고 이웃이 놀러 온다.
const SHOTS = '/tmp/myroom/e2e';
mkdirSync(SHOTS, { recursive: true });
const SERVER = `http://localhost:${process.env.E2E_SERVER_PORT ?? '2571'}`;

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function resident(browser: Browser, nickname: string, patch: object = {}) {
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
  const playerId = randomUUID();
  await page.addInitScript(
    (p) => {
      localStorage.setItem('psv.pwaHintSeen', '1');
      // 새로고침 뒤에도 그동안의 진행이 남게 처음 한 번만 심는다
      if (!localStorage.getItem('psv.progress.v1')) {
        localStorage.setItem('psv.progress.v1', JSON.stringify(p));
      }
    },
    {
      version: 1,
      playerId,
      nickname,
      gender: 'female',
      outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
      coin: 3,
      bugeo: 10,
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
      ...patch,
    },
  );
  await markHintsSeen(page);
  await page.goto('/?mute=1');
  await expect(page.getByText(`${nickname}님, 어서 와요!`)).toBeVisible();
  return { page, errors, playerId };
}

/** 가짜 주민을 잠깐 들였다 내보내 10판을 채운다(한 playerId는 10초에 3판까지라 넷이 나눠 낸다) */
async function revealVillage(page: Page, request: APIRequestContext, code: string) {
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await page.evaluate(
    async ({ code, ids }) => {
      const url = '/src/net/room.ts';
      const net = (await import(/* @vite-ignore */ url)) as typeof netRoom;
      for (const playerId of ids) {
        const h = await net.joinVillage({
          kind: 'friend',
          map: 'parkseung',
          code,
          playerId,
          nickname: '도우미',
          gender: 'male',
          outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
          level: 1,
        });
        await h.leave();
      }
    },
    { code, ids },
  );
  let plays = 0;
  for (let i = 0; i < 10; i++) {
    const res = await request.post(`${SERVER}/api/scores`, {
      data: {
        playerId: ids[Math.floor(i / 3)],
        nickname: '도우미',
        game: 'patChallenge',
        score: 30,
        durationMs: 10_000,
        villageCode: code,
      },
    });
    const body = (await res.json()) as { village?: { plays: number } };
    plays = body.village?.plays ?? plays;
  }
  expect(plays).toBe(10);
}

const catBanner = (page: Page) => page.getByText(/이장님에게 쫓기는 중…|이장님이 북어를 달라신다/);

/** 마을의 씅질이가 북어를 달라시거나 쫓아오면(확률) 플레이어처럼 북어를 드리고 궁디팡팡으로 달랜다 */
async function settleCat(page: Page) {
  const banner = catBanner(page).first();
  for (let i = 0; i < 6 && (await banner.isVisible()); i++) {
    const give = page.getByRole('button', { name: '북어 드리기', exact: true });
    const again = page.getByRole('button', { name: '궁디팡팡!', exact: true });
    if (await give.isVisible()) await give.tap({ timeout: 2500 }).catch(() => undefined);
    else if (await again.isVisible()) await again.tap({ timeout: 2500 }).catch(() => undefined);
    const mash = page.getByTestId('pat-mash');
    if (await mash.isVisible({ timeout: 3000 }).catch(() => false)) {
      await mash.evaluate(async (el) => {
        for (let n = 0; n < 12; n++) {
          el.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              pointerId: 300 + n,
              pointerType: 'touch',
            }),
          );
          await new Promise((r) => setTimeout(r, 60));
        }
      });
    }
    await page.waitForTimeout(1500);
  }
}

interface Probe {
  x: number;
  z: number;
  cat: (Vec2 & { spot: string }) | null;
  /** 서버가 아는 내 자리(SeatSpot.key). 모든 맵 */
  seat: string | null;
  floats: { key: string; kind: string; target: string }[];
  home: { layout: PlacedFurniture[]; catHere: boolean } | null;
}

const probe = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => Probe };
    return w.__psvSandbox?.() ?? null;
  });

const layoutOf = async (page: Page) =>
  [...((await probe(page))?.home?.layout ?? [])].sort((a, b) => a.id.localeCompare(b.id));

const piece = async (page: Page, id: string) => {
  const found = (await layoutOf(page)).find((f) => f.id === id);
  if (!found) throw new Error(`${id}: 배치에 없다`);
  return found;
};

const savedProgress = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as {
        coin: number;
        ownedItems: string[];
      },
  );

async function loaded(page: Page) {
  await expect(page.getByText(/마을을 불러오는 중|가는 중/)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => probe(page), { timeout: 30_000 }).not.toBeNull();
}

const label = (page: Page) => page.getByTestId('channel-label');

const mySeat = async (page: Page) => (await probe(page))?.seat;

/** 움직여서 일어난다. 앉아 있을 때 누를 버튼은 없다 */
async function standUp(page: Page, key: string) {
  await page.keyboard.down(key);
  try {
    await expect.poll(() => mySeat(page)).toBeNull();
  } finally {
    await page.keyboard.up(key);
  }
}

const shopNote = (shop: Locator, id: string) => {
  const def = furnitureDef(id);
  if (!def) throw new Error(`${id}: 가구가 아니다`);
  return shop.getByRole('listitem', { name: def.name }).getByText(def.note);
};

async function walkPath(
  page: Page,
  map: 'parkseung' | 'dong101',
  path: (Vec2 & { radius?: number })[],
) {
  for (const { radius, ...target } of path) {
    await walkTo(page, target, {
      map,
      ...(radius === undefined ? {} : { radius }),
      onTick: async () => {
        if (await catBanner(page).first().isVisible()) await settleCat(page);
      },
    });
  }
}

/** 박승마을 스폰 곁의 포털로 101동 앞마당에 간다 */
async function goDong101(page: Page, channel: RegExp) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkPath(page, 'parkseung', [{ x: 2.5, z: 20 }]);
    await settleCat(page);
    const go = page.getByRole('button', { name: '101동 앞마당으로', exact: true });
    await go.tap({ timeout: 3000 }).catch(() => undefined);
    const ok = await expect(label(page))
      .toHaveText(channel, { timeout: 20_000 })
      .then(
        () => true,
        () => false,
      );
    if (ok) return loaded(page);
  }
  throw new Error('101동으로 가지 못했다');
}

const doorButton = (page: Page) => page.getByRole('button', { name: '마이룸', exact: true });

/** 101동 어디서든 마이룸 현관 앞까지 걷는다(연석 화분 사이 x 32~33 틈으로 올라간다) */
async function walkToDoor(page: Page) {
  const at = await probe(page);
  if (at && at.z > 57) {
    await walkPath(page, 'dong101', [
      { x: 24.5, z: 58.5 },
      { x: 32.75, z: 58.5, radius: 0.5 },
      { x: 32.6, z: 55, radius: 0.5 },
    ]);
  }
  await walkPath(page, 'dong101', [{ x: 31.5, z: 47.8 }]);
  await settleCat(page);
  await expect(doorButton(page)).toBeVisible();
}

async function openDoorSheet(page: Page) {
  const sheet = page.getByRole('dialog', { name: '마이룸' });
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkToDoor(page);
    await doorButton(page)
      .tap({ timeout: 3000 })
      .catch(() => undefined);
    if (
      await sheet
        .waitFor({ timeout: 5000 })
        .then(() => true)
        .catch(() => false)
    )
      return sheet;
    await settleCat(page);
  }
  throw new Error('집 목록이 열리지 않았다');
}

/** 꾸미기 고정 시점에서 방바닥 자리가 화면 어디인지 */
async function floorOnScreen(page: Page, at: Vec2) {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('캔버스가 없다');
  const camera = new PerspectiveCamera(50, box.width / box.height, 0.1, 300);
  const pose = { eye: new Vector3(), look: new Vector3() };
  editCameraPose(camera.aspect, camera.fov, pose);
  camera.position.copy(pose.eye);
  camera.lookAt(pose.look);
  camera.updateMatrixWorld();
  const v = new Vector3(at.x, 0, at.z).project(camera);
  const point = {
    x: box.x + ((v.x + 1) / 2) * box.width,
    y: box.y + ((1 - v.y) / 2) * box.height,
  };
  // 꾸미기 화면이 덮은 자리면 끌기가 캔버스에 닿지 않는다
  const tag = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.tagName ?? null,
    point,
  );
  expect(tag).toBe('CANVAS');
  return point;
}

/** 실제 터치 이벤트로 끈다(touch-action이 막지 않으면 pointercancel로 끊긴다) */
async function touchDrag(page: Page, from: Vec2, to: Vec2) {
  const a = await floorOnScreen(page, from);
  const b = await floorOnScreen(page, to);
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', a);
  for (let i = 1; i <= 8; i++) {
    await send('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 });
    await page.waitForTimeout(40);
  }
  await send('touchEnd');
  await cdp.detach();
}

test('마이룸: 집주인이 사고 꾸미고 씅질이를 부르면 이웃도 같은 방을 본다. 낮은 친밀도는 초대가 잠긴다', async ({
  browser,
  request,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 여러 화면 시험은 크로미움에서만');
  test.setTimeout(420_000);
  const a = await resident(browser, '집주인', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    coin: 60,
    ownedItems: ['top_basic', 'bottom_basic', 'furn_bed', 'furn_sofa', 'furn_chair'],
  });
  const b = await resident(browser, '놀러온이');

  await a.page.getByRole('button', { name: '마을 만들기' }).tap();
  const shown = (await a.page.getByTestId('village-code').textContent()) ?? '';
  const code = shown.replace('-', '');
  await revealVillage(a.page, request, code);
  await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await b.page.getByLabel('마을 코드').fill(shown);
  await b.page.getByRole('button', { name: '코드로 입장' }).tap();
  // 두 화면의 연출이 동시에 나와 차례로 기다리면 뒤 사람의 연출을 놓친다. 연출 동안 HUD는 숨는다
  await Promise.all(
    [a, b].map(async (r) => {
      await expect(r.page.getByText('사실 마을도 아님.')).toBeVisible({ timeout: 40_000 });
      await expect(r.page.getByTestId('reveal-overlay')).toHaveCount(0, { timeout: 20_000 });
      await expect(label(r.page)).toHaveText(`박승마을 · ${code}`);
    }),
  );
  const dong = new RegExp(`^101동 · ${code}$`);
  await goDong101(a.page, dong);
  await goDong101(b.page, dong);
  await walkToDoor(b.page);

  // 집주인: 현관 → 내 집
  const door = await openDoorSheet(a.page);
  await door.getByRole('button', { name: '내 집 들어가기' }).tap();
  await expect(label(a.page)).toHaveText('집주인네 집', { timeout: 30_000 });
  await loaded(a.page);
  await expect
    .poll(() => probe(a.page).then((p) => p?.home))
    .toMatchObject({
      layout: [],
      catHere: false,
    });
  await shot(a.page, 'empty-home');

  // 가구점에서 화분 하나
  const homeBar = a.page.getByRole('group', { name: '내 집' });
  await homeBar.getByRole('button', { name: '가구점' }).tap();
  const shop = a.page.getByRole('dialog', { name: '가구점' });
  await shop.getByRole('tab', { name: '꾸밈' }).tap();
  await expect(shopNote(shop, 'furn_plant')).toBeVisible();
  await shot(a.page, 'shop');
  await shop.getByRole('tab', { name: '씅질이' }).tap();
  await expect(shopNote(shop, 'furn_scratcher')).toBeVisible();
  await expect(shopNote(shop, 'furn_cat_house')).toBeVisible();
  await shot(a.page, 'shop-cat');
  await shop.getByRole('tab', { name: '꾸밈' }).tap();
  await shop
    .getByRole('listitem', { name: '초록 화분' })
    .getByRole('button', { name: /사기/ })
    .tap();
  await expect(a.page.getByText(/초록 화분 구매 완료/)).toBeVisible();
  await expect(shop.getByRole('group', { name: '씅코인 55개' })).toBeVisible();
  const bought = await savedProgress(a.page);
  expect(bought.coin).toBe(55);
  expect(bought.ownedItems).toContain('furn_plant');
  await shop.getByRole('button', { name: '닫기' }).tap();

  // 꾸미기: 꺼내기 → 돌리기 → 끌기 → 완료
  await homeBar.getByRole('button', { name: '꾸미기' }).tap();
  const bar = a.page.getByRole('region', { name: '꾸미기' });
  const tile = (name: string) =>
    bar.getByRole('list', { name: '가진 가구' }).getByRole('button', { name: new RegExp(name) });
  for (const name of ['포근한 침대', '긴 소파', '초록 화분']) await tile(name).tap();
  await expect
    .poll(async () => (await layoutOf(a.page)).map((f) => f.id))
    .toEqual(['furn_bed', 'furn_plant', 'furn_sofa']);
  await tile('긴 소파').tap();
  const flat = await piece(a.page, 'furn_sofa');
  await bar.getByRole('button', { name: '돌리기' }).tap();
  await expect.poll(async () => (await piece(a.page, 'furn_sofa')).rot).toBe((flat.rot + 1) % 4);
  // 꾸미기 시점으로 넘어가는 시간(0.45초)이 지난 뒤에 화면 좌표를 잰다
  await a.page.waitForTimeout(1000);
  await shot(a.page, 'edit-selected');
  const turned = await piece(a.page, 'furn_sofa');
  await touchDrag(a.page, furnitureCenter(turned), { x: 8.5, z: 4.5 });
  await expect.poll(() => piece(a.page, 'furn_sofa')).toEqual({ ...turned, x: 8, z: 3 });
  await bar.getByRole('button', { name: '완료' }).tap();
  await expect(homeBar).toBeVisible();
  const layout = await layoutOf(a.page);

  // 이웃: 집 목록에서 "집주인네 집"
  const bDoor = await openDoorSheet(b.page);
  const neighbour = bDoor.getByRole('button', { name: /집주인네 집/ });
  await expect(neighbour).toBeVisible();
  await shot(b.page, 'door-sheet');
  await neighbour.tap();
  await expect(label(b.page)).toHaveText('집주인네 집', { timeout: 30_000 });
  await loaded(b.page);
  await expect(b.page.getByText('집주인네 집에 놀러 왔어요')).toBeVisible();
  await expect(b.page.getByRole('button', { name: '꾸미기' })).toHaveCount(0);
  for (const r of [a, b]) await expect(r.page.getByTestId('player-count')).toHaveText('2명');
  await expect.poll(() => layoutOf(b.page)).toEqual(layout);

  // 씅질이 초대·배웅은 둘 다에게
  await homeBar.getByRole('button', { name: '씅질이 초대' }).tap();
  for (const r of [a, b]) {
    await expect.poll(() => probe(r.page).then((p) => p?.home?.catHere)).toBe(true);
    await expect.poll(() => probe(r.page).then((p) => p?.cat ?? null)).not.toBeNull();
  }
  // 문으로 들어와 자리를 잡을 시간
  await a.page.waitForTimeout(5000);
  await shot(a.page, 'furnished-with-cat');
  await shot(b.page, 'visitor-view');
  await homeBar.getByRole('button', { name: '씅질이 배웅' }).tap();
  for (const r of [a, b]) {
    await expect.poll(() => probe(r.page).then((p) => p?.home?.catHere)).toBe(false);
  }

  // 새로고침해도 같은 집, 같은 배치
  await a.page.reload();
  await expect(label(a.page)).toHaveText('집주인네 집', { timeout: 30_000 });
  await loaded(a.page);
  await expect(homeBar).toBeVisible();
  await expect.poll(() => layoutOf(a.page)).toEqual(layout);
  await expect(b.page.getByTestId('player-count')).toHaveText('2명');

  // 이웃은 메뉴로 나간다
  await pressMenuItem(b.page, '101동으로 나가기');
  await expect(label(b.page)).toHaveText(dong, { timeout: 30_000 });
  await loaded(b.page);
  await expect(a.page.getByTestId('player-count')).toHaveText('1명');

  // 친밀도가 낮은 주인: 자기 집의 초대 버튼은 잠겨 있다
  const own = await openDoorSheet(b.page);
  await own.getByRole('button', { name: '내 집 들어가기' }).tap();
  await expect(label(b.page)).toHaveText('놀러온이네 집', { timeout: 30_000 });
  await loaded(b.page);
  await b.page.getByRole('button', { name: /씅질이 초대/ }).tap();
  await expect(b.page.getByText(/집사\(7단계\)가 되면 초대할 수 있어요/)).toBeVisible();
  expect((await probe(b.page))?.home?.catHere).toBe(false);

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  for (const r of [a, b]) await r.page.context().close();
});

test('공개 채널의 101동에서는 마이룸 버튼이 막히고 이유를 알려 준다', async ({ browser }, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(180_000);
  const a = await resident(browser, '공개주민');
  await a.page.getByRole('button', { name: '공개 채널 입장' }).tap();
  await expect(label(a.page)).toHaveText(/^박승마을 \d+채널$/);
  await loaded(a.page);
  await goDong101(a.page, /^101동 \d+채널$/);
  await walkToDoor(a.page);
  await expect(doorButton(a.page)).toBeDisabled();
  await expect(a.page.getByText('101동이 열린 친구 마을에서 들어갈 수 있어요')).toBeVisible();
  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

const SHOTS_V2 = '/tmp/myroom/v2';

async function shotV2(page: Page, name: string) {
  mkdirSync(SHOTS_V2, { recursive: true });
  // 자세·조명이 바뀐 화면이 그려질 시간
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS_V2}/${name}.png` });
}

/** 2차에서 탐침에 더해진 값. */
type HomeExtra = { style: HomeStyle; lightsOff: string[]; catHere: boolean };

const homeOf = async (page: Page) => (await probe(page))?.home as HomeExtra | null | undefined;
const wallOf = async (page: Page) => (await homeOf(page))?.style.wall;
const lightsOffOf = async (page: Page) => (await homeOf(page))?.lightsOff ?? [];

/** 가구·소품 위에 떠 있는 버튼 */
const floatButton = (page: Page, name: '앉기' | '눕기' | '그네 타기' | '켜기' | '끄기') =>
  page.getByRole('button', { name, exact: true });

/** 마이룸 안의 한 자리까지 걷는다 */
const walkHome = (page: Page, target: Vec2) => walkTo(page, target, { map: 'myroom', radius: 0.4 });

test('마이룸 2차: 벽지 사기, 앉기·눕기, 불 끄기, 씅질이 다시 부르기를 이웃도 같이 본다', async ({
  browser,
  request,
}) => {
  test.setTimeout(420_000);
  const a = await resident(browser, '꾸민이', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    coin: 40,
    ownedItems: ['top_basic', 'bottom_basic', 'furn_sofa', 'furn_bed', 'furn_lamp'],
    homeLayout: [
      { id: 'furn_bed', x: 1, z: 1, rot: 0 },
      { id: 'furn_sofa', x: 7, z: 3, rot: 0 },
      { id: 'furn_lamp', x: 4, z: 1, rot: 0 },
    ],
  });
  const b = await resident(browser, '마실온이');

  await a.page.getByRole('button', { name: '마을 만들기' }).tap();
  const shown = (await a.page.getByTestId('village-code').textContent()) ?? '';
  const code = shown.replace('-', '');
  await revealVillage(a.page, request, code);
  await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await b.page.getByLabel('마을 코드').fill(shown);
  await b.page.getByRole('button', { name: '코드로 입장' }).tap();
  await Promise.all(
    [a, b].map(async (r) => {
      await expect(r.page.getByText('사실 마을도 아님.')).toBeVisible({ timeout: 40_000 });
      await expect(r.page.getByTestId('reveal-overlay')).toHaveCount(0, { timeout: 20_000 });
      await expect(label(r.page)).toHaveText(`박승마을 · ${code}`);
    }),
  );
  const dong = new RegExp(`^101동 · ${code}$`);
  await goDong101(a.page, dong);
  await goDong101(b.page, dong);
  await walkToDoor(b.page);

  const door = await openDoorSheet(a.page);
  await door.getByRole('button', { name: '내 집 들어가기' }).tap();
  await expect(label(a.page)).toHaveText('꾸민이네 집', { timeout: 30_000 });
  await loaded(a.page);
  await expect.poll(async () => (await layoutOf(a.page)).length).toBe(3);

  // 가구점의 벽지·바닥 탭에서 사면 바로 발린다
  const homeBar = a.page.getByRole('group', { name: '내 집' });
  await homeBar.getByRole('button', { name: '가구점' }).tap();
  const shop = a.page.getByRole('dialog', { name: '가구점' });
  await shop.getByRole('tab', { name: '벽지·바닥' }).tap();
  const paw = shop.getByRole('listitem', { name: '발바닥 벽지' });
  await paw.getByRole('button', { name: /사기/ }).tap();
  await expect(paw.getByRole('button', { name: '사용 중' })).toBeVisible();
  await expect(shop.getByRole('group', { name: '씅코인 28개' })).toBeVisible();
  expect((await savedProgress(a.page)).coin).toBe(28);
  await shotV2(a.page, 'shop-style');
  await shop.getByRole('button', { name: '닫기' }).tap();
  await expect.poll(() => wallOf(a.page)).toBe('wall_paw');

  const bDoor = await openDoorSheet(b.page);
  await bDoor.getByRole('button', { name: /꾸민이네 집/ }).tap();
  await expect(label(b.page)).toHaveText('꾸민이네 집', { timeout: 30_000 });
  await loaded(b.page);
  await expect.poll(() => wallOf(b.page)).toBe('wall_paw');

  // 소파에 앉기. 이웃 화면에서 앉은 모습은 탐침에 없어 스크린샷으로 본다
  await walkHome(a.page, { x: 8.5, z: 4.6 });
  await floatButton(a.page, '앉기').tap();
  await expect.poll(() => mySeat(a.page)).toMatch(/^furn_sofa:/);
  expect(await mySeat(b.page)).toBeNull();
  await expect(floatButton(a.page, '앉기')).toHaveCount(0);
  await shotV2(a.page, 'sit');
  await shotV2(b.page, 'sit-visitor');
  await standUp(a.page, 'KeyS');

  // 침대에 눕기
  await walkHome(a.page, { x: 3.6, z: 3.7 });
  await floatButton(a.page, '눕기').tap();
  await expect.poll(() => mySeat(a.page)).toMatch(/^furn_bed:/);
  await shotV2(a.page, 'lie');
  await shotV2(b.page, 'lie-visitor');

  // 방 불은 손님도 끈다
  await b.page.getByRole('button', { name: '불 끄기', exact: true }).tap();
  for (const r of [a, b]) {
    await expect.poll(() => lightsOffOf(r.page)).toContain(ROOM_LIGHT_ID);
    await expect(r.page.getByRole('button', { name: '불 켜기', exact: true })).toBeVisible();
  }
  await shotV2(a.page, 'dark');
  await shotV2(b.page, 'dark-visitor');

  // 스탠드 끄기
  await standUp(a.page, 'KeyD');
  await walkHome(a.page, { x: 4.8, z: 2.6 });
  await floatButton(a.page, '끄기').tap();
  for (const r of [a, b]) await expect.poll(() => lightsOffOf(r.page)).toContain('furn_lamp');
  await expect(floatButton(a.page, '켜기')).toBeVisible();
  await shotV2(a.page, 'dark-lamp-off');

  // 씅질이 초대 → 배웅 → 다시 초대
  for (const [button, here] of [
    ['씅질이 초대', true],
    ['씅질이 배웅', false],
    ['씅질이 초대', true],
  ] as const) {
    await homeBar.getByRole('button', { name: button }).tap();
    for (const r of [a, b]) {
      await expect.poll(async () => (await homeOf(r.page))?.catHere).toBe(here);
      await expect.poll(async () => Boolean((await probe(r.page))?.cat)).toBe(here);
    }
  }

  // 새로고침해도 벽지는 그대로
  await a.page.reload();
  await expect(label(a.page)).toHaveText('꾸민이네 집', { timeout: 30_000 });
  await loaded(a.page);
  await expect.poll(() => wallOf(a.page)).toBe('wall_paw');
  await expect.poll(() => wallOf(b.page)).toBe('wall_paw');

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  for (const r of [a, b]) await r.page.context().close();
});

/** 혼자 친구 마을을 만들어 101동이 열린 앞마당까지 간다 */
async function openOwnDong(a: Awaited<ReturnType<typeof resident>>, request: APIRequestContext) {
  await a.page.getByRole('button', { name: '마을 만들기' }).tap();
  const shown = (await a.page.getByTestId('village-code').textContent()) ?? '';
  const code = shown.replace('-', '');
  await revealVillage(a.page, request, code);
  await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(a.page.getByText('사실 마을도 아님.')).toBeVisible({ timeout: 40_000 });
  await expect(a.page.getByTestId('reveal-overlay')).toHaveCount(0, { timeout: 20_000 });
  await goDong101(a.page, new RegExp(`^101동 · ${code}$`));
}

test('마이룸 3차: 씅질이가 침대 한쪽에 있어도 같은 침대의 다른 쪽에 눕는다', async ({
  browser,
  request,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(420_000);
  // 씅질이가 갈 가구가 침대뿐이라 기다리면 반드시 침대 위에 온다. 눕힌 침대라 두 자리가 남북으로 놓인다
  const a = await resident(browser, '같이눕자', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    ownedItems: ['top_basic', 'bottom_basic', 'furn_bed'],
    homeLayout: [{ id: 'furn_bed', x: 4, z: 2, rot: 1 }],
  });
  await openOwnDong(a, request);
  const door = await openDoorSheet(a.page);
  await door.getByRole('button', { name: '내 집 들어가기' }).tap();
  await expect(label(a.page)).toHaveText('같이눕자네 집', { timeout: 30_000 });
  await loaded(a.page);
  await a.page.getByRole('button', { name: '씅질이 초대' }).tap();

  const catSide = async () => /^furn_bed:([01])$/.exec((await probe(a.page))?.cat?.spot ?? '')?.[1];
  let lain = false;
  for (let attempt = 0; attempt < 4 && !lain; attempt++) {
    await expect.poll(catSide, { timeout: 180_000 }).toBeDefined();
    const side = Number(await catSide());
    // 씅질이가 있는 쪽 옆에 선다(0은 남쪽, 1은 북쪽). 그 자리가 더 가까워도 버튼은 반대쪽이어야 한다
    // 침대에서 조금 떨어진 길로 돌아간 뒤, 이동 키를 누르고 있어 침대에 바짝 붙는다
    const [lane, toBed] = side === 0 ? [4.8, 'KeyW'] : [1.35, 'KeyS'];
    const at = await probe(a.page);
    if (!at) throw new Error('샌드박스 씬이 없다');
    for (const target of [
      { x: 8.5, z: at.z },
      { x: 8.5, z: lane },
      { x: 5.5, z: lane },
    ]) {
      await walkTo(a.page, target, { map: 'myroom', radius: 0.43 });
    }
    await a.page.keyboard.down(toBed);
    await a.page.waitForTimeout(800);
    await a.page.keyboard.up(toBed);
    // 걷는 사이에 씅질이가 자리를 떴으면 다시 기다린다
    if ((await catSide()) !== String(side)) continue;
    const other = `furn_bed:${1 - side}`;
    await expect
      .poll(() => probe(a.page).then((p) => p?.floats.map((f) => f.target)))
      .toContain(other);
    await floatButton(a.page, '눕기').tap();
    await expect.poll(() => mySeat(a.page)).toBe(other);
    expect((await probe(a.page))?.cat?.spot).toBe(`furn_bed:${side}`);
    lain = true;
  }
  expect(lain).toBe(true);
  await shotV2(a.page, 'lie-with-cat');

  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

/** 101동의 먼 곳까지: 벽을 돌아가는 길을 찾아 짧게 끊어 걷는다 */
async function walkDong(page: Page, to: Vec2) {
  const from = await probe(page);
  if (!from) throw new Error('샌드박스 씬이 없다');
  let prev: Vec2 = from;
  for (const corner of findPath(MAPS.dong101, from, to) ?? [to]) {
    const steps = Math.max(1, Math.ceil(Math.hypot(corner.x - prev.x, corner.z - prev.z) / 3));
    for (let i = 1; i <= steps; i++) {
      const point = {
        x: prev.x + ((corner.x - prev.x) * i) / steps,
        z: prev.z + ((corner.z - prev.z) * i) / steps,
      };
      await walkPath(page, 'dong101', [{ ...point, radius: 0.5 }]);
    }
    prev = corner;
  }
}

/** 자리 곁까지 걸어가 떠 있는 버튼으로 앉는다. 씅질이가 쫓아오면 달래고 다시 한다 */
async function sitAt(page: Page, stand: Vec2, name: '앉기' | '그네 타기') {
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkDong(page, stand);
    await settleCat(page);
    await floatButton(page, name)
      .tap({ timeout: 3000 })
      .catch(() => undefined);
    const ok = await expect
      .poll(() => mySeat(page), { timeout: 5000 })
      .toMatch(/^prop:\d+:\d$/)
      .then(
        () => true,
        () => false,
      );
    if (ok) return;
  }
  throw new Error(`${name}: 앉지 못했다`);
}

test('101동: 벤치에 앉았다가 움직이면 일어나고, 그네를 탄다', async ({ browser }, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(300_000);
  const a = await resident(browser, '산책주민');
  await a.page.getByRole('button', { name: '공개 채널 입장' }).tap();
  await expect(label(a.page)).toHaveText(/^박승마을 \d+채널$/);
  await loaded(a.page);
  await goDong101(a.page, /^101동 \d+채널$/);
  await walkToDoor(a.page);

  await sitAt(a.page, { x: 32, z: 35.3 }, '앉기');
  await expect(floatButton(a.page, '앉기')).toHaveCount(0);
  await shot(a.page, 'bench');
  await standUp(a.page, 'KeyW');
  // 일어나며 걸은 만큼 닿는 거리(1.2m) 밖일 수 있어 벤치에 바짝 다가간다
  await walkPath(a.page, 'dong101', [{ x: 32, z: 35.7, radius: 0.43 }]);
  await expect(floatButton(a.page, '앉기')).toBeVisible();

  await sitAt(a.page, { x: 8.1, z: 24.4 }, '그네 타기');
  await expect(floatButton(a.page, '그네 타기')).toHaveCount(0);
  // 흔들리는 두 순간
  await shot(a.page, 'swing-1');
  await a.page.waitForTimeout(700);
  await shot(a.page, 'swing-2');
  await standUp(a.page, 'KeyS');

  expect(a.errors).toEqual([]);
  await a.page.context().close();
});
