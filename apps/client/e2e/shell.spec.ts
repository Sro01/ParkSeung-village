import { expect, test, type Page } from '@playwright/test';

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

test.use({ userAgent: IPHONE_SAFARI_UA });

async function openShell(page: Page) {
  await page.addInitScript(() => localStorage.setItem('psv.pwaHintSeen', '1'));
  await page.goto('/');
  const start = page.getByRole('button', { name: '시작하기' });
  await expect(start).toBeVisible();
  return start;
}

async function centerOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`${selector} 위치를 찾지 못함`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const viewportScale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);

test('버튼을 60번 빠르게 탭해도 화면이 확대되지 않는다', async ({ page }) => {
  await openShell(page);
  const { x, y } = await centerOf(page, 'button:has-text("남자")');
  for (let i = 0; i < 60; i++) await page.touchscreen.tap(x, y);
  await page.waitForTimeout(600);
  expect(await viewportScale(page)).toBe(1);
  await expect(page.getByRole('button', { name: '남자' })).toHaveAttribute('aria-pressed', 'true');
});

test('두 손가락 벌리기로도 확대되지 않는다', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', '멀티 터치 주입은 CDP(크로미움)만 지원');
  await openShell(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', spread: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: 422 - spread, y: 195, id: 1 },
              { x: 422 + spread, y: 195, id: 2 },
            ],
    });
  await touch('touchStart', 20);
  for (let s = 30; s <= 200; s += 10) await touch('touchMove', s);
  await touch('touchEnd', 0);
  await page.waitForTimeout(400);
  expect(await viewportScale(page)).toBe(1);
});

test('스와이프·휠로 페이지가 스크롤되지 않는다', async ({ page, browserName }) => {
  await openShell(page);
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const drag = async (from: [number, number], to: [number, number]) => {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: from[0], y: from[1], id: 1 }],
      });
      for (let i = 1; i <= 10; i++) {
        const x = from[0] + ((to[0] - from[0]) * i) / 10;
        const y = from[1] + ((to[1] - from[1]) * i) / 10;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y, id: 1 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await drag([420, 340], [420, 20]);
    await drag([420, 20], [420, 370]);
    await drag([800, 200], [20, 200]);
    await page.mouse.move(420, 200);
    await page.mouse.wheel(0, 800);
    await page.mouse.wheel(600, 0);
  }
  // 모바일 웹킷은 터치·휠 주입이 없어 스크롤할 넘침 자체가 없는지 코드로 밀어 본다
  await page.evaluate(() => {
    window.scrollTo(300, 800);
    document.scrollingElement?.scrollBy(300, 800);
  });
  await page.waitForTimeout(300);
  const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  expect(scroll).toEqual({ x: 0, y: 0 });
  expect(await viewportScale(page)).toBe(1);
});

test('세로 화면이면 가로로 돌리라는 안내가 뜬다', async ({ page }) => {
  await openShell(page);
  const notice = page.getByText('가로로 돌려 주세요');
  await expect(notice).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(notice).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(notice).toBeHidden();

  // 대화상자를 연 채 돌려도 안내가 그 위를 덮는다
  await page.getByLabel('닉네임').fill('돌린주민');
  await page.getByRole('button', { name: '남자' }).tap();
  await page.getByRole('button', { name: '시작하기' }).tap();
  await page.getByRole('button', { name: '설정', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(notice).toBeVisible();
  const onTop = await notice.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === el;
  });
  expect(onTop).toBe(true);
});

test('노치·홈 바 영역에 버튼과 제목이 들어가지 않는다', async ({ page }) => {
  await openShell(page);
  const inset = { top: 0, right: 47, bottom: 21, left: 47 };
  await page.evaluate((v) => {
    const s = document.documentElement.style;
    s.setProperty('--safe-top', `${v.top}px`);
    s.setProperty('--safe-right', `${v.right}px`);
    s.setProperty('--safe-bottom', `${v.bottom}px`);
    s.setProperty('--safe-left', `${v.left}px`);
  }, inset);
  const vw = 844;
  const vh = 390;
  const targets = page.locator('button:visible, h1:visible');
  const count = await targets.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const box = await targets.nth(i).boundingBox();
    if (!box) throw new Error(`${i}번째 대상의 위치 없음`);
    expect(box.x).toBeGreaterThanOrEqual(inset.left);
    expect(box.y).toBeGreaterThanOrEqual(inset.top);
    expect(box.x + box.width).toBeLessThanOrEqual(vw - inset.right);
    expect(box.y + box.height).toBeLessThanOrEqual(vh - inset.bottom);
  }
});

test('게임 버튼의 터치 영역은 44px 이상이다', async ({ page }) => {
  const start = await openShell(page);
  const box = await start.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
});

test('iOS 사파리 첫 접속에만 홈 화면 추가 안내가 뜬다', async ({ page }) => {
  await page.goto('/');
  const hint = page.getByRole('dialog');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('홈 화면에 추가');
  await expect(hint).toContainText('이전 코드');
  await hint.getByRole('button', { name: '알겠어요' }).click();
  await expect(hint).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: '시작하기' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('안드로이드', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  });

  test('홈 화면 추가 안내를 띄우지 않는다', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: '시작하기' })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
