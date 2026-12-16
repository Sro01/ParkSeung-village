import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type * as netRoom from '../src/net/room';

// 실제 서버: 친구 마을을 9판까지 채운 뒤 A가 궁디팡팡 챌린지 한 판을 끝내면(10판째) A·B 모두 반전 연출을 보고,
// A는 포털로 101동에 갔다 돌아오며, 반전 뒤 처음 온 C는 혼자 연출을 본다.
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-t25';
mkdirSync(SHOTS, { recursive: true });
const SERVER = `http://localhost:${process.env.E2E_SERVER_PORT ?? '2571'}`;
test.describe.configure({ timeout: 300_000 });

const TITLE = '사실 마을도 아님.';

interface Probe {
  x: number;
  z: number;
  ry: number;
}

const probe = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => Probe };
    return w.__psvSandbox?.() ?? null;
  });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/e2e-${name}-${test.info().project.name}.png` });
}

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
      bugeo: 10,
      churu: 0,
      affinityPoints: 0,
      affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
      biteMarks: [],
      ownedItems: ['top_basic', 'bottom_basic'],
      villageCodes: [],
      revealSeen: [],
      bestScores: {},
      updatedAt: 1,
    },
  );
  await page.goto('/?mute=1');
  await expect(page.getByText(`${nickname}님, 어서 와요!`)).toBeVisible();
  return { page, errors };
}

/**
 * 마을을 9판까지 채운다. 점수는 구성원의 판만 쌓이고(방에 들어온 적 있는 playerId) 한 playerId는 10초에 3판까지라,
 * 가짜 구성원 셋을 그 페이지 안에서 방에 잠깐 들였다 내보낸 뒤 셋이 3판씩 낸다(서버에 테스트 통로를 더하지 않는다)
 */
async function fillPlays(page: Page, request: APIRequestContext, code: string) {
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  await page.evaluate(
    async ({ code, ids }) => {
      // 개발 서버가 내주는 모듈 경로(테스트 파일의 타입 검사는 이 경로를 모른다)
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
  for (const playerId of ids) {
    for (let i = 0; i < 3; i++) {
      const res = await request.post(`${SERVER}/api/scores`, {
        data: { playerId, nickname: '도우미', game: 'patChallenge', score: 30, durationMs: 10_000, villageCode: code },
      });
      const body = (await res.json()) as { village?: { plays: number } };
      plays = body.village?.plays ?? plays;
    }
  }
  expect(plays).toBe(9);
}

// 카메라를 돌리지 않으면: 박승마을 W=동·D=남, 101동 W=북·D=동
const KEYS = {
  parkseung: { px: 'KeyW', nx: 'KeyS', pz: 'KeyD', nz: 'KeyA' },
  dong101: { px: 'KeyD', nx: 'KeyA', pz: 'KeyS', nz: 'KeyW' },
} as const;

async function walkTo(page: Page, map: keyof typeof KEYS, target: { x: number; z: number }) {
  const km = KEYS[map];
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
  let deadline = Date.now() + 60_000;
  let checkedCatAt = 0;
  try {
    while (Date.now() < deadline) {
      // 걷는 도중 씅질이가 추격·요구를 걸면(이동 ×0.6) 달랜 뒤 이어 걷는다. 달래는 시간은 상한에서 뺀다
      if (Date.now() - checkedCatAt > 1000) {
        checkedCatAt = Date.now();
        if (await catBanner(page).isVisible()) {
          await setKeys(new Set());
          const t0 = Date.now();
          const left = await settleCat(page);
          deadline += Date.now() - t0;
          if (left) throw new Error(`(${target.x}, ${target.z})로 걷다 씅질이를 못 달랬다: ${left}`);
          last = null;
          lastMovedAt = Date.now();
        }
      }
      const p = await probe(page);
      if (!p) throw new Error('샌드박스 씬이 없다');
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      if (Math.hypot(dx, dz) <= 0.45) return;
      if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) {
        last = p;
        lastMovedAt = Date.now();
      } else if (Date.now() - lastMovedAt > 1200) {
        await setKeys(new Set([Math.abs(dx) > Math.abs(dz) ? km.nz : km.px]));
        await page.waitForTimeout(600);
        last = null;
        continue;
      }
      const want = new Set<string>();
      if (Math.abs(dx) > 0.2) want.add(dx > 0 ? km.px : km.nx);
      if (Math.abs(dz) > 0.2) want.add(dz > 0 ? km.pz : km.nz);
      await setKeys(want);
      await page.waitForTimeout(50);
    }
    const at = await probe(page);
    const buttons = await page.getByRole('button').allTextContents();
    throw new Error(
      `(${target.x}, ${target.z})까지 걷지 못했다: 위치 (${at?.x.toFixed(1)}, ${at?.z.toFixed(1)}), 씅질이 배너 ${await catBanner(page).isVisible()}, 버튼 ${JSON.stringify(buttons)}`,
    );
  } finally {
    await setKeys(new Set());
  }
}

/**
 * 씅질이가 북어를 달라시거나 쫓아오면(확률) 플레이어처럼 북어를 드리고 궁디팡팡으로 달랜다.
 * 쫓기는 동안은 포털이 막히므로 포털 앞에서 먼저 부른다
 */
const catBanner = (page: Page) => page.getByText(/이장님에게 쫓기는 중|이장님이 북어를 달라신다/);

/** 달랜 뒤에도 배너가 남으면 그 상태(배너 문구·행동 버튼)를 문자열로 돌려준다 */
async function settleCat(page: Page): Promise<string | null> {
  const banner = catBanner(page);
  for (let i = 0; i < 6 && (await banner.isVisible()); i++) {
    const give = page.getByRole('button', { name: '북어 드리기', exact: true });
    const again = page.getByRole('button', { name: '궁디팡팡!', exact: true });
    if (await give.isVisible()) await give.tap({ timeout: 2500 }).catch(() => undefined);
    else if (await again.isVisible()) await again.tap({ timeout: 2500 }).catch(() => undefined);
    const mash = page.getByTestId('pat-mash');
    if (await mash.isVisible({ timeout: 3000 }).catch(() => false)) await patTen(mash);
    await page.waitForTimeout(1500);
  }
  if (!(await banner.first().isVisible())) return null;
  const text = await banner.first().textContent();
  const buttons = await page.getByRole('button').allTextContents();
  return `배너 ${JSON.stringify(text)}, 버튼 ${JSON.stringify(buttons)}`;
}

async function patTen(target: ReturnType<Page['getByTestId']>) {
  await target.evaluate(async (el) => {
    for (let i = 0; i < 12; i++) {
      el.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 300 + i, pointerType: 'touch' }),
      );
      await new Promise((r) => setTimeout(r, 60));
    }
  });
}

/** 포털 앞까지 걸어가 행동 버튼으로 옮겨 간다(씅질이 때문에 막히면 달랜 뒤 다시) */
async function takePortal(
  page: Page,
  map: keyof typeof KEYS,
  path: { x: number; z: number }[],
  button: string,
  label: string,
) {
  for (let attempt = 0; attempt < 4; attempt++) {
    for (const p of path) await walkTo(page, map, p);
    await settleCat(page);
    await walkTo(page, map, path.at(-1) ?? { x: 0, z: 0 });
    const go = page.getByRole('button', { name: button, exact: true });
    if (await go.isEnabled({ timeout: 3000 }).catch(() => false)) {
      await go.tap({ timeout: 2500 }).catch(() => undefined);
    }
    const ok = await expect(page.getByTestId('channel-label'))
      .toHaveText(label, { timeout: 20_000 })
      .then(
        () => true,
        () => false,
      );
    if (ok) return;
  }
  throw new Error(`${button}: 옮겨 가지 못했다`);
}

/** 미니게임 입구 앞에서 시작 버튼을 누른다(씅질이 요구·추격으로 버튼이 안 나오면 달랜 뒤 입구로 돌아와 다시) */
async function startMinigame(
  page: Page,
  map: keyof typeof KEYS,
  entrance: { x: number; z: number },
  button: string,
) {
  const start = page.getByRole('button', { name: button });
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkTo(page, map, entrance);
    if (await start.isVisible({ timeout: 4000 }).catch(() => false)) {
      await start.tap({ timeout: 3000 });
      return;
    }
    await settleCat(page);
  }
  const at = await probe(page);
  const chased = await page
    .getByText(/이장님에게 쫓기는 중|이장님이 북어를 달라신다/)
    .first()
    .textContent()
    .catch(() => null);
  const actions = await page.getByRole('button').allTextContents();
  throw new Error(
    `"${button}" 버튼이 안 나타났다: 위치 (${at?.x.toFixed(1)}, ${at?.z.toFixed(1)}), 입구 (${entrance.x}, ${entrance.z}), 요구·추격 배너 ${JSON.stringify(chased)}, 버튼 ${JSON.stringify(actions)}`,
  );
}

const loaded = async (page: Page) => {
  await expect(page.getByText(/불러오는 중|가는 중/)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => probe(page), { timeout: 30_000 }).not.toBeNull();
};

test('9판 마을에서 10판째 → A·B 동시 반전 연출 → 101동에 갔다 돌아옴 → 늦게 온 C는 혼자 본다', async ({
  browser,
  request,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 여러 화면 시험은 크로미움에서만');
  const a = await resident(browser, '반전주민');
  const b = await resident(browser, '함께주민');

  await a.page.getByRole('button', { name: '마을 만들기' }).tap();
  const shown = (await a.page.getByTestId('village-code').textContent()) ?? '';
  const code = shown.replace('-', '');
  await fillPlays(a.page, request, code);

  await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await b.page.getByLabel('마을 코드').fill(shown);
  await b.page.getByRole('button', { name: '코드로 입장' }).tap();
  for (const r of [a, b]) {
    await expect(r.page.getByTestId('channel-label')).toHaveText(`박승마을 · ${code}`);
    await loaded(r.page);
  }
  await expect(a.page.getByTestId('player-count')).toHaveText('2명');
  // 이미 있던 장식 9개는 연출 없이 바로 보인다(입장 직후 스크린샷)
  await shot(a.page, 'enter-9-decorations');
  await expect(a.page.getByTestId('reveal-overlay')).toHaveCount(0);

  // A: 궁디팡팡 입구까지 걸어가 한 판(10판째)
  const start = await probe(a.page);
  await walkTo(a.page, 'parkseung', { x: start?.x ?? 9.5, z: 21.5 });
  await walkTo(a.page, 'parkseung', { x: 87, z: 21.5 });
  await startMinigame(a.page, 'parkseung', { x: 87, z: 32.4 }, '궁디팡팡 챌린지 시작');
  const pat = a.page.getByRole('button', { name: '팡팡!' });
  await expect(pat).toBeVisible({ timeout: 20_000 });
  await a.page.waitForTimeout(3500);
  await pat.evaluate(async (el) => {
    for (let i = 0; i < 15; i++) {
      el.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 200 + i, pointerType: 'touch' }),
      );
      await new Promise((r) => setTimeout(r, 120));
    }
  });

  // B는 마을에 있으니 점수가 들어가는 순간 연출이 시작된다
  await expect(b.page.getByText(TITLE)).toBeVisible({ timeout: 40_000 });
  await shot(b.page, 'reveal-b');
  // A는 결과 화면에서 마을로 돌아온 뒤 본다
  await a.page.getByRole('button', { name: '마을로' }).tap({ timeout: 30_000 });
  await expect(a.page.getByText(TITLE)).toBeVisible({ timeout: 15_000 });
  await shot(a.page, 'reveal-a');
  await expect(a.page.getByTestId('reveal-overlay')).toHaveCount(0, { timeout: 20_000 });
  await expect(b.page.getByTestId('reveal-overlay')).toHaveCount(0, { timeout: 20_000 });
  const seen = await a.page.evaluate(
    () => (JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as { revealSeen: string[] }).revealSeen,
  );
  expect(seen).toContain(code);

  // 포털로 101동 앞마당에 갔다가 돌아온다
  await takePortal(
    a.page,
    'parkseung',
    [
      { x: 87, z: 24 },
      { x: 93, z: 24 },
      { x: 95.5, z: 33.2 },
    ],
    '101동 앞마당으로',
    `101동 · ${code}`,
  );
  await loaded(a.page);
  await shot(a.page, 'dong101');
  await takePortal(
    a.page,
    'dong101',
    [
      { x: 24.5, z: 58.5 },
      { x: 4, z: 59.5 },
    ],
    '박승마을로',
    `박승마을 · ${code}`,
  );
  await loaded(a.page);
  // 돌아와도 다시 연출하지 않는다
  await a.page.waitForTimeout(1500);
  await expect(a.page.getByTestId('reveal-overlay')).toHaveCount(0);

  // 반전 뒤 처음 들어온 C는 혼자 본다
  const c = await resident(browser, '늦은주민');
  await c.page.getByLabel('마을 코드').fill(shown);
  await c.page.getByRole('button', { name: '코드로 입장' }).tap();
  await expect(c.page.getByText(TITLE)).toBeVisible({ timeout: 40_000 });
  await shot(c.page, 'reveal-c-solo');
  await expect(a.page.getByTestId('reveal-overlay')).toHaveCount(0);
  await expect(b.page.getByTestId('reveal-overlay')).toHaveCount(0);

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  expect(c.errors).toEqual([]);
  for (const r of [a, b, c]) await r.page.context().close();
});
