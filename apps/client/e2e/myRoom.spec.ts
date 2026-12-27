import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { findPath } from '@psv/game-core';
import {
  furnitureCenter,
  furnitureDef,
  HOUSE_RADIUS,
  MAPS,
  PLAYER_WALK_SPEED,
  ROOM_LIGHT_ID,
  type HomeStyle,
  type PlacedFurniture,
  type Vec2,
} from '@psv/shared';
import { PerspectiveCamera, Vector3 } from 'three';
import type * as netRoom from '../src/net/room';
import { editCameraPose } from '../src/render/sandbox/homeEditor';
import { ENTER_MY_HOME } from '../src/store/catFlow';
import { markHintsSeen, pressMenuItem, walkTo } from './helpers';

// 실제 서버: 101동이 아직 닫힌 새 친구 마을에서 집을 사고, 마이룸을 꾸미고, 이웃이 놀러 온다.
const SHOTS = '/tmp/house-sale/v2';
mkdirSync(SHOTS, { recursive: true });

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

/** 마을을 만들고 화면에 보인 코드를 돌려준다. 입장은 아직 하지 않는다 */
async function createVillage(page: Page) {
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  return (await page.getByTestId('village-code').textContent()) ?? '';
}

const villageLabel = (shown: string) => `박승마을 · ${shown.replace('-', '')}`;

async function enterCreated(page: Page, shown: string) {
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect(label(page)).toHaveText(villageLabel(shown));
  await loaded(page);
}

async function enterByCode(page: Page, shown: string) {
  await page.getByLabel('마을 코드').fill(shown);
  await page.getByRole('button', { name: '코드로 입장' }).tap();
  await expect(label(page)).toHaveText(villageLabel(shown));
  await loaded(page);
}

/** 가짜 주민이 집마다 한 명씩 걸어가 자리를 잡고 떠난다 */
async function fillHouses(page: Page, shown: string) {
  const start = { x: 9.5, z: 20 };
  const routes = MAPS.parkseung.houses.map(({ door }) => [
    start,
    ...(findPath(MAPS.parkseung, start, door) ?? []),
  ]);
  const claimed = await page.evaluate(
    async ({ code, routes, speed }) => {
      const url = '/src/net/room.ts';
      const net = (await import(/* @vite-ignore */ url)) as typeof netRoom;
      const settle = async (route: { x: number; z: number }[], house: number) => {
        const h = await net.joinVillage({
          kind: 'friend',
          map: 'parkseung',
          code,
          playerId: crypto.randomUUID(),
          nickname: '이웃',
          gender: 'male',
          outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
          level: 1,
        });
        const me = () => h.state.players.get(h.sessionId);
        while (!me()) await new Promise((r) => setTimeout(r, 50));
        const at = { x: me()!.x, z: me()!.z };
        for (const to of route) {
          for (;;) {
            const left = Math.hypot(to.x - at.x, to.z - at.z);
            const step = Math.min(left, speed * 0.1);
            if (left > 0) {
              at.x += ((to.x - at.x) / left) * step;
              at.z += ((to.z - at.z) / left) * step;
            }
            h.setLocalPose({ ...at, ry: 0 });
            if (left - step < 0.01) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        await new Promise((r) => setTimeout(r, 500));
        const ok = new Promise<boolean>((resolve) => {
          h.onEvent('claimResult', (m) => resolve(m.ok));
        });
        h.send('claimHouse', { house });
        const done = await ok;
        await h.leave();
        return done;
      };
      return Promise.all(routes.map(settle));
    },
    { code: shown.replace('-', ''), routes, speed: PLAYER_WALK_SPEED * 0.8 },
  );
  expect(claimed).toEqual(routes.map(() => true));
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
  cat: (Vec2 & { spot: string; state: string }) | null;
  /** 보이는 문패 수. null = 집을 분양하지 않는 곳 */
  housePlates: number | null;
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
        playerId: string;
        coin: number;
        ownedItems: string[];
      },
  );

async function loaded(page: Page) {
  await expect(page.getByText(/마을을 불러오는 중|가는 중/)).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect.poll(() => probe(page), { timeout: 30_000 }).not.toBeNull();
}

const label = (page: Page) => page.getByTestId('channel-label');

const platesOf = async (page: Page) => (await probe(page))?.housePlates;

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

/** 먼 곳까지: 벽을 돌아가는 길을 찾아 짧게 끊어 걷는다 */
async function walkFar(page: Page, map: 'parkseung' | 'dong101', to: Vec2) {
  const from = await probe(page);
  if (!from) throw new Error('샌드박스 씬이 없다');
  let prev: Vec2 = from;
  for (const corner of findPath(MAPS[map], from, to) ?? [to]) {
    const steps = Math.max(1, Math.ceil(Math.hypot(corner.x - prev.x, corner.z - prev.z) / 3));
    for (let i = 1; i <= steps; i++) {
      const point = {
        x: prev.x + ((corner.x - prev.x) * i) / steps,
        z: prev.z + ((corner.z - prev.z) * i) / steps,
      };
      await walkPath(page, map, [{ ...point, radius: 0.5 }]);
    }
    prev = corner;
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

const houseButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const nearHouse = async (page: Page, house: number) => {
  const at = await probe(page);
  const door = MAPS.parkseung.houses[house]?.door;
  return (
    at !== null && door !== undefined && Math.hypot(at.x - door.x, at.z - door.z) <= HOUSE_RADIUS
  );
};

/** 그 집 문 앞까지 걸어가 버튼이 나올 때까지. 씅질이가 곁에 와 버튼을 가져가면 떠나실 때까지 다시 한다 */
async function walkToHouse(page: Page, house: number, name: string) {
  const door = MAPS.parkseung.houses[house]?.door;
  if (!door) throw new Error(`${house}: 집이 없다`);
  for (let attempt = 0; attempt < 6; attempt++) {
    await walkFar(page, 'parkseung', door);
    await settleCat(page);
    const ok = await expect(houseButton(page, name))
      .toBeVisible({ timeout: 8000 })
      .then(
        () => true,
        () => false,
      );
    if (ok) return;
  }
  throw new Error(`${name}: 버튼이 나오지 않았다`);
}

/** 문 앞에서 버튼을 눌러 그 집에 들어간다 */
async function enterFromDoor(page: Page, house: number, name: string, ownerName: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkToHouse(page, house, name);
    await houseButton(page, name)
      .tap({ timeout: 3000 })
      .catch(() => undefined);
    const ok = await expect(label(page))
      .toHaveText(`${ownerName}네 집`, { timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    if (ok) return loaded(page);
  }
  throw new Error(`${ownerName}네 집에 들어가지 못했다`);
}

/** 문 앞 버튼 → 확인 창 → 확인. 확인 창이 보이면 before를 부른다 */
async function claimHouse(
  page: Page,
  house: number,
  name: string,
  confirm: string,
  before?: () => Promise<void>,
) {
  const dialog = page.getByRole('dialog', { name: /이 집/ });
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkToHouse(page, house, name);
    await houseButton(page, name)
      .tap({ timeout: 3000 })
      .catch(() => undefined);
    const ok = await dialog.waitFor({ timeout: 4000 }).then(
      () => true,
      () => false,
    );
    if (!ok) continue;
    await before?.();
    await dialog.getByRole('button', { name: confirm, exact: true }).tap();
    await expect(dialog).toHaveCount(0);
    return;
  }
  throw new Error(`${name}: 확인 창이 열리지 않았다`);
}

/** 메뉴로 집에서 나와 그 집 문 앞에 선다 */
async function leaveToDoor(page: Page, shown: string, house: number) {
  await pressMenuItem(page, '박승마을로 나가기');
  await expect(label(page)).toHaveText(villageLabel(shown), { timeout: 30_000 });
  await loaded(page);
  await expect.poll(() => nearHouse(page, house)).toBe(true);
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

test('빈집을 사서 꾸미고 씅질이를 부르면 놀러 온 이웃도 같은 방을 보고, 나오면 그 집 문 앞이다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 여러 화면 시험은 크로미움에서만');
  test.setTimeout(480_000);
  const HOUSE = 1;
  const a = await resident(browser, '집주인', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    coin: 160,
    ownedItems: ['top_basic', 'bottom_basic', 'furn_bed', 'furn_sofa', 'furn_chair'],
  });
  const b = await resident(browser, '놀러온이', { affinityPoints: 1000, affinityBonusLevel: 7 });
  const shown = await createVillage(a.page);
  await enterCreated(a.page, shown);
  await enterByCode(b.page, shown);

  // 씅코인이 모자란 이웃: 버튼이 막히고 얼마가 모자란지 보인다
  const buy = '이 집 사기 · 100';
  await walkToHouse(b.page, HOUSE, buy);
  await expect(houseButton(b.page, buy)).toBeDisabled();
  await expect(b.page.getByText('씅코인 97개가 더 필요해요')).toBeVisible();
  await shot(b.page, 'not-enough-coin');
  // 이웃을 따라온 씅질이가 문 앞에 머물면 집주인의 집 버튼을 가로챈다
  await walkFar(b.page, 'parkseung', { x: 40, z: 20 });

  expect(await platesOf(b.page)).toBe(0);

  // 집주인: 확인 창을 거쳐 산다. 100이 한 번만 빠진다
  await walkToHouse(a.page, HOUSE, buy);
  await expect(houseButton(a.page, buy)).toBeEnabled();
  await shot(a.page, 'vacant-button');
  await claimHouse(a.page, HOUSE, buy, '100개로 사기', () => shot(a.page, 'confirm-buy'));
  await expect(a.page.getByText('집을 샀어요! 문패를 걸었어요')).toBeVisible();
  const paid = await savedProgress(a.page);
  expect(paid.coin).toBe(60);
  expect(paid.ownedItems).toContain('house');

  // 이웃 화면에도 바로 문패가 걸린다
  await expect.poll(() => platesOf(b.page)).toBe(1);

  await enterFromDoor(a.page, HOUSE, ENTER_MY_HOME, '집주인');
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

  // 이웃: 문 앞에서 바로 놀러 간다. 안에 사람이 있으면 버튼에 보인다
  const visit = '집주인네 놀러 가기 · 1명';
  await walkToHouse(b.page, HOUSE, visit);
  await shot(b.page, 'plate-solo-visit-button');
  await enterFromDoor(b.page, HOUSE, visit, '집주인');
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

  // 집사인 손님도 부르고 배웅한다
  await shot(b.page, 'visitor-invite-button');
  for (const [name, here] of [
    ['씅질이 초대', true],
    ['씅질이 배웅', false],
  ] as const) {
    await b.page.getByRole('button', { name }).tap();
    for (const r of [a, b])
      await expect.poll(() => probe(r.page).then((p) => p?.home?.catHere)).toBe(here);
  }

  // 새로고침해도 같은 집, 같은 배치
  await a.page.reload();
  await expect(label(a.page)).toHaveText('집주인네 집', { timeout: 30_000 });
  await loaded(a.page);
  await expect(homeBar).toBeVisible();
  await expect.poll(() => layoutOf(a.page)).toEqual(layout);
  await expect(b.page.getByTestId('player-count')).toHaveText('2명');

  // 둘 다 나오면 그 집 문 앞이다(집주인은 새로고침한 뒤, 문으로)
  await leaveToDoor(b.page, shown, HOUSE);
  await expect(a.page.getByTestId('player-count')).toHaveText('1명');
  await walkHome(a.page, { x: 6, z: 8 });
  await houseButton(a.page, '박승마을로').tap();
  await expect(label(a.page)).toHaveText(villageLabel(shown), { timeout: 30_000 });
  await loaded(a.page);
  await expect.poll(() => nearHouse(a.page, HOUSE)).toBe(true);
  expect((await savedProgress(a.page)).coin).toBe(55);

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  for (const r of [a, b]) await r.page.context().close();
});

test('이미 산 사람은 새 마을에서 무료로 정하고 이사한다. 옛 집은 다시 빈집이 된다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(420_000);
  const [from, to] = [6, 7];
  const chair = { id: 'furn_chair', x: 1, z: 1, rot: 0 };
  const a = await resident(browser, '이사왕', {
    ownedItems: ['top_basic', 'bottom_basic', 'house', 'furn_chair'],
    homeLayout: [chair],
  });
  const shown = await createVillage(a.page);
  await enterCreated(a.page, shown);
  await claimHouse(a.page, from, '이 집으로 정하기', '정하기');
  await expect(a.page.getByText('이 집으로 정했어요. 문패를 걸었어요')).toBeVisible();

  // 친밀도가 낮은 주인: 초대 버튼은 잠겨 있다
  await enterFromDoor(a.page, from, ENTER_MY_HOME, '이사왕');
  await a.page.getByRole('button', { name: /씅질이 초대/ }).tap();
  await expect(a.page.getByText(/집사\(7단계\)가 되면 초대할 수 있어요/)).toBeVisible();
  expect((await probe(a.page))?.home?.catHere).toBe(false);
  await leaveToDoor(a.page, shown, from);

  await claimHouse(a.page, to, '이 집으로 이사하기', '이사하기', () =>
    shot(a.page, 'confirm-move'),
  );
  await expect(a.page.getByText('이사했어요! 가구도 그대로 옮겨 왔어요')).toBeVisible();
  expect((await savedProgress(a.page)).coin).toBe(3);
  await enterFromDoor(a.page, to, ENTER_MY_HOME, '이사왕');
  await expect.poll(() => layoutOf(a.page)).toEqual([chair]);
  await leaveToDoor(a.page, shown, to);
  await walkToHouse(a.page, from, '이 집으로 이사하기');
  expect(await platesOf(a.page)).toBe(1);
  await shot(a.page, 'moved-away');

  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

test('마을에 있는 채로 이전 코드를 넣으면 같은 마을에 새 사람으로 다시 들어와 집을 정한다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(300_000);
  const openTransfer = async (page: Page) => {
    await pressMenuItem(page, '설정');
    await page.getByRole('tab', { name: '이전 코드' }).tap();
  };
  const old = await resident(browser, '본캐', {
    ownedItems: ['top_basic', 'bottom_basic', 'house'],
  });
  await openTransfer(old.page);
  await old.page.getByRole('button', { name: '코드 발급' }).tap();
  const transfer = (await old.page.getByLabel('발급한 이전 코드').textContent()) ?? '';
  await old.page.context().close();

  const a = await resident(browser, '부캐');
  const shown = await createVillage(a.page);
  await enterCreated(a.page, shown);
  await openTransfer(a.page);
  await a.page.getByRole('button', { name: '코드 입력' }).tap();
  const dialog = a.page.getByRole('dialog', { name: '이전 코드 입력' });
  await dialog.getByLabel('이전 코드').fill(transfer);
  await dialog.getByRole('button', { name: '불러오기' }).tap();
  // 합친 뒤 별명은 더 나중에 저장한 쪽의 것이다
  await expect(a.page.getByText('부캐님의 진행을 불러왔어요!')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect((await savedProgress(a.page)).playerId).toBe(old.playerId);
  await a.page.keyboard.press('Escape');
  await expect(a.page.getByRole('dialog')).toHaveCount(0);
  await expect(label(a.page)).toHaveText(villageLabel(shown));
  await loaded(a.page);
  await expect(a.page.getByTestId('player-count')).toHaveText('1명');
  await claimHouse(a.page, 1, '이 집으로 정하기', '정하기');
  await expect(a.page.getByText('이 집으로 정했어요. 문패를 걸었어요')).toBeVisible();

  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

test('집이 모두 찬 마을: 목록에서 이웃집을 고르고, 같이 살면 문패가 나란히 걸린다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(420_000);
  const HOUSE = 7;
  const a = await resident(browser, '한지붕', { coin: 120 });
  const shown = await createVillage(a.page);
  await fillHouses(a.page, shown);
  await enterCreated(a.page, shown);

  const sheet = a.page.getByRole('dialog', { name: '누구네로 갈까요?' });
  const dialog = a.page.getByRole('dialog', { name: '여기서 같이 살까요?' });
  const openList = async () => {
    for (let attempt = 0; attempt < 4 && !(await sheet.isVisible()); attempt++) {
      await walkToHouse(a.page, HOUSE, '집 들어가기');
      await houseButton(a.page, '집 들어가기')
        .tap({ timeout: 3000 })
        .catch(() => undefined);
      await sheet.waitFor({ timeout: 4000 }).catch(() => undefined);
    }
    await expect(sheet).toBeVisible();
  };
  await openList();
  await expect(sheet.getByRole('button', { name: '이웃네 집' })).toBeVisible();
  await shot(a.page, 'list-join');
  await sheet.getByRole('button', { name: '여기 같이 살기 · 100' }).tap();
  await expect(dialog).toBeVisible();
  await shot(a.page, 'confirm-join');
  await dialog.getByRole('button', { name: '100개로 같이 살기' }).tap();
  await expect(a.page.getByText('집을 샀어요! 이웃과 문패를 나란히 걸었어요')).toBeVisible();
  expect((await savedProgress(a.page)).coin).toBe(20);
  await shot(a.page, 'plate-two');

  await openList();
  await shot(a.page, 'list-mine');
  await sheet.getByRole('button', { name: ENTER_MY_HOME }).tap();
  await expect(label(a.page)).toHaveText('한지붕네 집', { timeout: 30_000 });
  await loaded(a.page);
  await leaveToDoor(a.page, shown, HOUSE);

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
const frameOf = async (page: Page) => (await homeOf(page))?.style.frame;
const lightsOffOf = async (page: Page) => (await homeOf(page))?.lightsOff ?? [];

/** 가구·소품 위에 떠 있는 버튼 */
const floatButton = (page: Page, name: '앉기' | '눕기' | '그네 타기' | '켜기' | '끄기') =>
  page.getByRole('button', { name, exact: true });

/** 마이룸 안의 한 자리까지 걷는다 */
const walkHome = (page: Page, target: Vec2) => walkTo(page, target, { map: 'myroom', radius: 0.4 });

test('마이룸 2차: 벽지 사기, 앉기·눕기, 불 끄기, 씅질이 다시 부르기를 이웃도 같이 본다', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const a = await resident(browser, '꾸민이', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    coin: 40,
    ownedItems: ['top_basic', 'bottom_basic', 'house', 'furn_sofa', 'furn_bed', 'furn_lamp'],
    homeLayout: [
      { id: 'furn_bed', x: 1, z: 1, rot: 0 },
      { id: 'furn_sofa', x: 7, z: 3, rot: 0 },
      { id: 'furn_lamp', x: 4, z: 1, rot: 0 },
    ],
  });
  const b = await resident(browser, '마실온이');
  const shown = await createVillage(a.page);
  await enterCreated(a.page, shown);
  await enterByCode(b.page, shown);
  await claimHouse(a.page, 1, '이 집으로 정하기', '정하기');
  await enterFromDoor(a.page, 1, ENTER_MY_HOME, '꾸민이');
  await expect.poll(async () => (await layoutOf(a.page)).length).toBe(3);

  // 가구점의 벽·바닥 탭에서 사면 바로 발린다
  const homeBar = a.page.getByRole('group', { name: '내 집' });
  await homeBar.getByRole('button', { name: '가구점' }).tap();
  const shop = a.page.getByRole('dialog', { name: '가구점' });
  await shop.getByRole('tab', { name: '벽·바닥' }).tap();
  const paw = shop.getByRole('listitem', { name: '발바닥 벽지' });
  await paw.getByRole('button', { name: /사기/ }).tap();
  await expect(paw.getByRole('button', { name: '사용 중' })).toBeVisible();
  await expect(shop.getByRole('group', { name: '씅코인 28개' })).toBeVisible();
  expect((await savedProgress(a.page)).coin).toBe(28);
  await shotV2(a.page, 'shop-style');
  const frame = shop.getByRole('listitem', { name: '씅질이 액자' });
  await frame.scrollIntoViewIfNeeded();
  await shotV2(a.page, 'shop-frame');
  expect(await frameOf(a.page)).toBe('frame_none');
  await frame.getByRole('button', { name: /사기/ }).tap();
  await expect(frame.getByRole('button', { name: '사용 중' })).toBeVisible();
  await expect(shop.getByRole('group', { name: '씅코인 18개' })).toBeVisible();
  await shop.getByRole('button', { name: '닫기' }).tap();
  await expect.poll(() => wallOf(a.page)).toBe('wall_paw');
  await shotV2(a.page, 'frame');

  await enterFromDoor(b.page, 1, '꾸민이네 놀러 가기 · 1명', '꾸민이');
  await expect.poll(() => frameOf(b.page)).toBe('frame_seungjil');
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

test('마이룸 3차: 씅질이가 침대 한쪽에 있어도 같은 침대의 다른 쪽에 눕는다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(420_000);
  // 씅질이가 갈 가구가 침대뿐이라 기다리면 반드시 침대 위에 온다. 눕힌 침대라 두 자리가 남북으로 놓인다
  const a = await resident(browser, '같이눕자', {
    affinityPoints: 1000,
    affinityBonusLevel: 7,
    ownedItems: ['top_basic', 'bottom_basic', 'house', 'furn_bed'],
    homeLayout: [{ id: 'furn_bed', x: 4, z: 2, rot: 1 }],
  });
  await enterCreated(a.page, await createVillage(a.page));
  await claimHouse(a.page, 1, '이 집으로 정하기', '정하기');
  await enterFromDoor(a.page, 1, ENTER_MY_HOME, '같이눕자');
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

  // 누운 채 무릎에 앉히면 침대에서 내려오지 않는다
  const lying = await mySeat(a.page);
  await a.page.getByRole('button', { name: '씅질이', exact: true }).tap();
  await a.page.getByRole('button', { name: /무릎에 앉히기/ }).tap();
  await expect.poll(async () => (await probe(a.page))?.cat?.state).toBe('lapSit');
  await shotV2(a.page, 'lap-on-bed');
  expect(await mySeat(a.page)).toBe(lying);

  expect(a.errors).toEqual([]);
  await a.page.context().close();
});

/** 자리 곁까지 걸어가 떠 있는 버튼으로 앉는다. 씅질이가 쫓아오면 달래고 다시 한다 */
async function sitAt(page: Page, stand: Vec2, name: '앉기' | '그네 타기') {
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkFar(page, 'dong101', stand);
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
  // 공개 채널의 집은 장식이다
  expect(await platesOf(a.page)).toBeNull();
  await goDong101(a.page, /^101동 \d+채널$/);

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
