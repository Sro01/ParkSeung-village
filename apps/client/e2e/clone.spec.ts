import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { cloneBowlNear, findPath } from '@psv/game-core';
import { CLONE_MAPS, CLONE_TUNING, createProgress, MAPS, type CloneMapId } from '@psv/shared';
import { markHintsSeen, pressMenuItem, probe, walkTo } from './helpers';

// 폰 세 대가 실제 서버에 붙어 "분신 씅질이"를 아치부터 결과·랭킹까지 두 판 한다.
// 걷기와 버튼은 모두 실제 터치이고, 어느 씅질이가 누구인지는 각자의 화면 속 probe로만 안다
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-clone';
mkdirSync(SHOTS, { recursive: true });

test.use({
  actionTimeout: 20_000,
  // 3D 세 화면을 CPU로 그리면 초당 몇 장이라 움직이는 씅질이를 쫓지 못한다
  launchOptions: {
    args: ['--mute-audio', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  },
});

interface At {
  x: number;
  z: number;
}
interface Seen {
  me: (At & { ry: number; action: string }) | null;
  myCat: string | null;
  cats: (At & { id: string; ry: number; action: string })[];
  camera: { kind: string; cat?: string; yaw: number; at: number[] };
}
interface Phone {
  page: Page;
  cdp: CDPSession;
  name: string;
  errors: string[];
}

const shot = ({ page }: Phone, name: string) =>
  page.screenshot({ path: `${SHOTS}/final-${name}.png` });
const button = ({ page }: Phone, name: string) => page.getByRole('button', { name, exact: true });
const hud = ({ page }: Phone) => page.getByTestId('clone-hud');
const lobby = ({ page }: Phone) => page.getByTestId('clone-lobby');
const result = ({ page }: Phone) => page.getByTestId('clone-result');
const all = (phones: readonly Phone[], fn: (phone: Phone) => Promise<unknown>) =>
  Promise.all(phones.map(fn));

const look = ({ page }: Phone) =>
  page.evaluate(() => (window as Window & { __psvClone?: () => Seen }).__psvClone?.() ?? null);

async function see(phone: Phone): Promise<Seen> {
  const seen = await look(phone);
  if (!seen) throw new Error(`${phone.name}의 화면에 게임 장면이 없다`);
  return seen;
}

async function catOf(phone: Phone): Promise<string> {
  const { myCat } = await see(phone);
  if (!myCat) throw new Error(`${phone.name}에게 씅질이가 없다`);
  return myCat;
}

async function join(browser: Browser, name: string): Promise<Phone> {
  const { baseURL, viewport, hasTouch, isMobile, userAgent } = test.info().project.use;
  const context = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, userAgent });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(
    (p) => {
      localStorage.setItem('psv.pwaHintSeen', '1');
      if (!localStorage.getItem('psv.progress.v1'))
        localStorage.setItem('psv.progress.v1', JSON.stringify(p));
    },
    createProgress(crypto.randomUUID(), name, 'female', 1),
  );
  await markHintsSeen(page);
  await page.goto('/?mute=1');
  await expect(page.getByText(`${name}님, 어서 와요!`)).toBeVisible();
  return { page, cdp: await context.newCDPSession(page), name, errors };
}

// ---- 손가락: 왼손 엄지는 조이스틱, 오른손은 버튼 ----

const THUMB = { id: 1, x: 150, y: 250 };
const PUSH = 50;
type Finger = typeof THUMB;

const touch = ({ cdp }: Phone, type: 'touchStart' | 'touchMove' | 'touchEnd', points: Finger[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

/** 월드 방향으로 밀 때의 엄지 자리. 화면은 카메라가 보는 쪽이 위다 */
function thumbToward(from: At, to: At, yaw: number): Finger {
  const d = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  const x = (to.x - from.x) / d;
  const z = (to.z - from.z) / d;
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  return { ...THUMB, x: THUMB.x + (x * c - z * s) * PUSH, y: THUMB.y + (x * s + z * c) * PUSH };
}

/**
 * 조이스틱을 밀며 aim이 null을 줄 때까지 그 자리로 걷는다. 도착하면 엄지를 댄 채 done을 부르고 뗀다
 */
async function steer(
  phone: Phone,
  map: CloneMapId,
  aim: (seen: Seen, me: NonNullable<Seen['me']>) => At | null,
  done?: (thumb: Finger) => Promise<void>,
): Promise<void> {
  const until = Date.now() + 60_000;
  let thumb = THUMB;
  // 가구 모퉁이에 걸리면 잠깐 옆으로 비켜 간다. 번갈아 다른 쪽으로
  let last = { x: 0, z: 0, at: Date.now() };
  let dodge = { side: 1, until: 0 };
  await touch(phone, 'touchStart', [thumb]);
  try {
    while (Date.now() < until) {
      const seen = await see(phone);
      if (!seen.me) throw new Error(`${phone.name}은 탈락했다`);
      const to = aim(seen, seen.me);
      if (!to) {
        await done?.(thumb);
        return;
      }
      const path = findPath(CLONE_MAPS[map], seen.me, to) ?? [to];
      const { me } = seen;
      const next = path.find((p) => Math.hypot(p.x - me.x, p.z - me.z) > 0.3) ?? to;
      const now = Date.now();
      if (Math.hypot(me.x - last.x, me.z - last.z) > 0.3) last = { x: me.x, z: me.z, at: now };
      else if (now - last.at > 900) {
        dodge = { side: -dodge.side, until: now + 500 };
        last.at = now + 500;
      }
      const aside = {
        x: me.x - (next.z - me.z) * dodge.side,
        z: me.z + (next.x - me.x) * dodge.side,
      };
      thumb = thumbToward(me, now < dodge.until ? aside : next, seen.camera.yaw);
      await touch(phone, 'touchMove', [thumb]);
    }
  } finally {
    await touch(phone, 'touchEnd', [thumb]);
  }
  const { me } = await see(phone);
  throw new Error(
    `${phone.name}이 제때 닿지 못했다: (${me?.x.toFixed(1)}, ${me?.z.toFixed(1)}) ${me?.action}`,
  );
}

const { reach, halfAngle } = CLONE_TUNING.punch;
const GONE = new Set(['hiss', 'fade', 'reveal']);

/** 때렸을 때 닿을 수도 있는 거리의 남들 */
const around = ({ cats, myCat }: Seen, me: At) =>
  cats
    .filter((c) => c.id !== myCat && !GONE.has(c.action))
    .filter((c) => Math.hypot(c.x - me.x, c.z - me.z) < reach + 1)
    .map((c) => c.id);

/** 지금 때리면 맞을 씅질이. 화면의 남들은 조금 늦으므로 사거리 언저리에서는 때리지 않는다 */
function inFront({ cats, myCat }: Seen, me: NonNullable<Seen['me']>): string | null {
  const near = cats
    .filter((c) => c.id !== myCat && !GONE.has(c.action))
    .map((c) => ({ id: c.id, d: Math.hypot(c.x - me.x, c.z - me.z), c }))
    .filter(({ d, c }) => {
      const off = Math.atan2(c.x - me.x, c.z - me.z) - me.ry;
      return (
        d < reach + 0.3 && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < halfAngle + 0.2
      );
    })
    .sort((a, b) => a.d - b.d);
  const [first, second] = near;
  if (!first || first.d > reach - 0.25 || (second && second.d - first.d < 0.25)) return null;
  const off = Math.atan2(first.c.x - me.x, first.c.z - me.z) - me.ry;
  return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < halfAngle - 0.3 ? first.id : null;
}

/** 겨눈 씅질이에게 걸어가 냥펀치. 움직여서 빗나가면 다시 쫓는다. 맞은 씅질이의 id를 돌려준다 */
async function punch(
  phone: Phone,
  map: CloneMapId,
  isTarget: (id: string) => boolean,
): Promise<string> {
  const box = await button(phone, '냥펀치').boundingBox();
  if (!box) throw new Error('냥펀치 버튼이 없다');
  const finger = { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (let tries = 0; tries < 12; tries++) {
    let target = '';
    let others: string[] = [];
    let wrong: string | undefined;
    await steer(
      phone,
      map,
      (seen, me) => {
        const front = inFront(seen, me);
        if (front && isTarget(front)) {
          target = front;
          others = around(seen, me).filter((id) => id !== front);
          return null;
        }
        const [to] = seen.cats
          .filter((c) => isTarget(c.id) && !GONE.has(c.action))
          // 멈춰 있는 쪽이 따라잡기 쉽다
          .map((c) => ({
            c,
            d: Math.hypot(c.x - me.x, c.z - me.z) + (c.action === 'walk' ? 6 : 0),
          }))
          .sort((a, b) => a.d - b.d);
        if (!to) throw new Error('때릴 씅질이가 없다');
        return to.c;
      },
      async (thumb) => {
        await touch(phone, 'touchStart', [thumb, finger]);
        await touch(phone, 'touchEnd', [finger]);
      },
    );
    const hit = await expect
      .poll(
        async () => {
          const { cats } = await see(phone);
          const gone = (id: string) => GONE.has(cats.find((c) => c.id === id)?.action ?? 'fade');
          wrong = others.find(gone);
          return wrong !== undefined || gone(target);
        },
        { timeout: 1_200, intervals: [60] },
      )
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    if (wrong) throw new Error(`${phone.name}이 겨눈 ${target} 대신 옆의 ${wrong}이 맞았다`);
    if (hit) return target;
    await expect(phone.page.getByTestId('punch-wait')).toHaveAttribute('style', /--wait: 0;/);
  }
  throw new Error('열두 번을 때려도 맞지 않았다');
}

/** 카운트다운이 끝나 움직일 수 있을 때까지 */
async function started(phones: readonly Phone[]) {
  await all(phones, async (phone) => {
    await expect.poll(() => look(phone), { timeout: 30_000 }).not.toBeNull();
    await expect(hud(phone)).toBeVisible();
    await expect(button(phone, '냥펀치')).toHaveAttribute('aria-disabled', 'false', {
      timeout: 15_000,
    });
  });
}

const GATE = MAPS.parkseung.cloneGate!.at;

const nearGate = async ({ page }: Phone) => {
  const at = await probe(page);
  return at ? Math.hypot(at.x - GATE.x, at.z - GATE.z) : Infinity;
};

async function enterByGate(phone: Phone) {
  await button(phone, '분신 씅질이 들어가기').tap();
  await expect(lobby(phone)).toBeVisible({ timeout: 20_000 });
}

async function backToGate(phone: Phone) {
  await expect.poll(() => nearGate(phone), { timeout: 40_000 }).toBeLessThan(2.5);
  await expect(button(phone, '분신 씅질이 들어가기')).toBeVisible();
}

const coins = ({ page }: Phone) =>
  page.evaluate(
    () => (JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as { coin: number }).coin,
  );

test('세 폰으로 아치부터 두 판: 냥펀치로 이기고, 끊겼다 이어서 하고, 북어로 이긴다', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '터치 주입과 3D 세 화면은 크로미움에서만');
  test.setTimeout(600_000);
  const a = await join(browser, '지은');
  const b = await join(browser, '민수');
  const c = await join(browser, '하나');
  const phones = [a, b, c];

  await test.step('새 친구 마을에서 아치로 걸어가 대기실에 모인다', async () => {
    await button(a, '마을 만들기').tap();
    const code = (await a.page.getByTestId('village-code').textContent()) ?? '';
    await a.page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
    for (const { page } of [b, c]) {
      await page.getByLabel('마을 코드').fill(code);
      await page.getByRole('button', { name: '코드로 입장' }).tap();
    }
    await all(phones, async (phone) => {
      await expect.poll(() => probe(phone.page), { timeout: 40_000 }).not.toBeNull();
      await walkTo(phone.page, { x: 77, z: 20 }, { radius: 2 });
      await walkTo(phone.page, { x: 82.5, z: 21 });
      await walkTo(phone.page, { x: 82.5, z: 31.5 });
      await walkTo(phone.page, { x: 80.5, z: 32 }, { radius: 0.6 });
    });
    await shot(a, 'gate');
    await all(phones, enterByGate);
    await expect(lobby(a).getByRole('listitem').filter({ hasText: '대기' })).toHaveCount(3);
  });
  const coinBefore = await coins(a);

  await test.step('첫 판(광장): 준비하고 시작한다', async () => {
    await a.page.getByRole('tab', { name: '광장' }).tap();
    await expect(b.page.getByRole('tab', { name: '광장' })).toHaveAttribute('data-state', 'active');
    await button(b, '준비!').tap();
    await button(c, '준비!').tap();
    await expect(lobby(a).getByRole('listitem').filter({ hasText: /준비$/ })).toHaveCount(2);
    await shot(a, 'lobby');
    await button(a, '준비!').tap();
    await started(phones);
    await shot(a, 'plaza');
  });

  await test.step('분신을 때리면 분신은 꺼지고 나는 언다', async () => {
    const people = await Promise.all(phones.map(catOf));
    const hit = await punch(a, 'clonePlaza', (id) => !people.includes(id));
    await expect(a.page.getByText('분신이었다! 잠깐 얼었어요')).toBeVisible();
    await shot(a, 'stun');
    // 모두의 화면에서 사라진다
    await all(phones, (phone) =>
      expect
        .poll(async () => (await see(phone)).cats.some((cat) => cat.id === hit), { timeout: 5_000 })
        .toBe(false),
    );
    await expect(hud(a)).toContainText('남은 사람 3');
    await expect(a.page.getByText('분신이었다! 잠깐 얼었어요')).toBeHidden();
  });

  await test.step('사람을 때리면 탈락하고, 탈락한 사람은 구경한다', async () => {
    const [bCat, cCat] = [await catOf(b), await catOf(c)];
    await punch(a, 'clonePlaza', (id) => id === bCat);
    await shot(a, 'reveal');
    await expect(hud(a)).toContainText('남은 사람 2');
    await expect(b.page.getByText('내 홀로그램이 꺼졌어요. 구경해요')).toBeVisible();
    await expect(b.page.getByText(/(지은|하나) 님을 보는 중/)).toBeVisible();
    const first = (await see(b)).camera.cat;
    await button(b, '다음 사람').tap();
    await expect.poll(async () => (await see(b)).camera.cat).not.toBe(first);
    await shot(b, 'spectate');
    await button(b, '자유시점').tap();
    await expect(b.page.getByText('자유시점', { exact: true }).first()).toBeVisible();
    const from = (await see(b)).camera.at;
    await touch(b, 'touchStart', [THUMB]);
    await touch(b, 'touchMove', [{ ...THUMB, y: THUMB.y - PUSH }]);
    await expect
      .poll(async () => {
        const { at } = (await see(b)).camera;
        return Math.hypot(at[0]! - from[0]!, at[2]! - from[2]!);
      })
      .toBeGreaterThan(1.5);
    await touch(b, 'touchEnd', [{ ...THUMB, y: THUMB.y - PUSH }]);
    await shot(b, 'free');

    await punch(a, 'clonePlaza', (id) => id === cCat);
  });

  await test.step('마지막 한 명이 이기고 랭킹에 1승이 오른다', async () => {
    await all(phones, async (phone) => {
      await expect(result(phone)).toContainText('지은 승리!', { timeout: 10_000 });
      await expect(result(phone)).toContainText('마지막까지 남았어요');
    });
    await expect(a.page.getByTestId('clone-coin')).toContainText('+3');
    await expect(b.page.getByTestId('clone-coin')).toHaveCount(0);
    await shot(a, 'result');
    expect(await coins(a)).toBe(coinBefore + CLONE_TUNING.match.winnerCoin);

    await button(a, '마을로').tap();
    await backToGate(a);
    await shot(a, 'back');
    await pressMenuItem(a.page, '랭킹');
    await a.page.getByRole('tab', { name: '분신 씅질이' }).tap();
    await expect(a.page.getByRole('listitem').filter({ hasText: '지은' }).first()).toContainText(
      '1승',
    );
    await a.page.waitForTimeout(400);
    await shot(a, 'ranking');
    await button(a, '닫기').tap();
  });

  await test.step('둘째 판(거실): 새로고침해도 이어 하고, 끊겨도 돌아온다', async () => {
    await button(b, '한 판 더').tap();
    await button(c, '한 판 더').tap();
    await enterByGate(a);
    await a.page.getByRole('tab', { name: '거실' }).tap();
    await expect(b.page.getByRole('tab', { name: '거실' })).toHaveAttribute('data-state', 'active');
    await all(phones, (phone) => button(phone, '준비!').tap());
    await started(phones);
    await shot(a, 'living');

    const cat = await catOf(c);
    await c.page.reload();
    await expect.poll(() => look(c), { timeout: 30_000 }).not.toBeNull();
    await expect.poll(async () => (await see(c)).myCat).toBe(cat);
    await expect(button(c, '냥펀치')).toHaveAttribute('aria-disabled', 'false');
    await expect(hud(a)).toContainText('남은 사람 3');
  });

  await test.step('북어 네 그릇을 먹으면 이기고 씅코인은 한 번만 받는다', async () => {
    const map = CLONE_MAPS.cloneLiving;
    const left = new Set(map.bowls.keys());
    for (let eaten = 1; eaten <= map.bowls.length; eaten++) {
      const { me } = await see(a);
      const [next] = [...left].sort((i, j) => {
        const far = (n: number) => Math.hypot(map.bowls[n]!.x - me!.x, map.bowls[n]!.z - me!.z);
        return far(i) - far(j);
      });
      left.delete(next!);
      const bowl = map.bowls[next!]!;
      await steer(a, 'cloneLiving', (_seen, at) =>
        cloneBowlNear(map, at) === next && Math.hypot(at.x - bowl.x, at.z - bowl.z) < 0.7
          ? null
          : bowl,
      );
      await button(a, '먹기').tap();
      await expect(a.page.getByText('냠냠… 움직이면 멈춰요')).toBeVisible();
      if (eaten === 1) await shot(a, 'eat');
      if (eaten < map.bowls.length) await expect(hud(a)).toContainText(`🐟 ${eaten}/4`);
      // 다른 사람에게는 늦게, 어느 그릇인지만 알린다
      if (eaten === 1) {
        const notice = b.page.getByTestId('bowl-notice');
        await expect(notice).toHaveText(`🐟 누군가 북어를 챙겼다!${bowl.name} 쪽 그릇`, {
          timeout: 10_000,
        });
        await shot(b, 'notice');
      }
    }
    await all(phones, (phone) =>
      expect(result(phone)).toContainText('네 구석 북어를 다 먹었어요', { timeout: 15_000 }),
    );
    const paid = coinBefore + CLONE_TUNING.match.winnerCoin * 2;
    await expect.poll(() => coins(a)).toBe(paid);
    await shot(b, 'result-bugeo');

    // 결과를 보다 새로고침해도 또 받지 않는다
    await a.page.reload();
    await expect(result(a)).toContainText('지은 승리!', { timeout: 30_000 });
    expect(await coins(a)).toBe(paid);
  });

  await test.step('모두 아치 앞으로 돌아간다', async () => {
    await all(phones, async (phone) => {
      await button(phone, '마을로').tap();
      await backToGate(phone);
    });
    expect(phones.flatMap((phone) => phone.errors)).toEqual([]);
  });
});
