import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.PSV_SHOTS_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` });
}

async function simulateNotch(page: Page) {
  await page.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-left', '47px');
    s.setProperty('--safe-right', '47px');
    s.setProperty('--safe-bottom', '21px');
  });
}

// 서버 없이도 돌도록 API 요청은 모두 연결 실패로 돌려보낸다
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
});

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    docH: document.documentElement.scrollHeight,
    winH: window.innerHeight,
  }));
  expect(overflow.scrollX).toBe(0);
  expect(overflow.scrollY).toBe(0);
  expect(overflow.docH).toBeLessThanOrEqual(overflow.winH);
}

async function expectInsideSafeArea(page: Page, selector: string) {
  const inset = { right: 47, bottom: 21, left: 47 };
  const targets = page.locator(selector);
  const count = await targets.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const box = await targets.nth(i).boundingBox();
    if (!box) throw new Error(`${i}번째 대상의 위치 없음`);
    expect(box.x).toBeGreaterThanOrEqual(inset.left);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(844 - inset.right);
    expect(box.y + box.height).toBeLessThanOrEqual(390 - inset.bottom);
  }
}

test('닉네임과 성별을 넣고 시작하면 로비로 가고 새로고침해도 온보딩이 다시 뜨지 않는다', async ({
  page,
}) => {
  await page.goto('/');
  await simulateNotch(page);
  await expect(page.getByRole('heading', { name: '박승마을' })).toBeVisible();
  await expectNoOverflow(page);
  await expectInsideSafeArea(page, 'main button:visible, main input:visible, main h1:visible');
  await shot(page, 'onboarding');

  const start = page.getByRole('button', { name: '시작하기' });
  await expect(start).toBeDisabled();
  const nickname = page.getByLabel('닉네임');
  await nickname.tap();
  await nickname.fill('병신');
  await expect(page.getByRole('alert')).toContainText('쓸 수 없는 말');
  await shot(page, 'onboarding-error');

  await nickname.fill('고양이집사');
  await page.getByRole('button', { name: '여자' }).tap();
  await expect(page.getByRole('button', { name: '여자' })).toHaveAttribute('aria-pressed', 'true');
  await expect(start).toBeEnabled();
  await start.tap();

  await expect(page.getByText('고양이집사님, 어서 와요!')).toBeVisible();
  const saved = await page.evaluate(() => localStorage.getItem('psv.progress.v1'));
  expect(JSON.parse(saved ?? '{}')).toMatchObject({ nickname: '고양이집사', gender: 'female' });

  await page.reload();
  await expect(page.getByText('고양이집사님, 어서 와요!')).toBeVisible();
  await expect(page.getByLabel('닉네임')).toHaveCount(0);
});

for (const size of [
  { width: 667, height: 375 },
  { width: 568, height: 320 },
]) {
  test.describe(`좁은 폰 가로 ${size.width}×${size.height}`, () => {
    test.use({ viewport: size });

    test('온보딩의 모든 입력·버튼이 가로 스크롤 없이 화면 안에 들어오고 눌린다', async ({
      page,
    }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: '박승마을' })).toBeVisible();
      await shot(page, `onboarding-${size.width}`);

      const targets = [
        page.getByLabel('닉네임'),
        page.getByRole('button', { name: '남자' }),
        page.getByRole('button', { name: '여자' }),
        page.getByRole('button', { name: '시작하기' }),
        page.getByRole('button', { name: '이미 하던 진행이 있어요' }),
      ];
      for (const target of targets) {
        const box = await target.boundingBox();
        if (!box) throw new Error('대상의 위치 없음');
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width);
        expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      }
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(size.width);

      await page.getByLabel('닉네임').fill('고양이집사');
      await page.getByRole('button', { name: '여자' }).tap();
      await expect(page.getByRole('button', { name: '시작하기' })).toBeEnabled();
      await page.getByRole('button', { name: '이미 하던 진행이 있어요' }).tap();
      await expect(page.getByRole('dialog').getByLabel('이전 코드')).toBeVisible();
    });
  });
}

test('설정: 소리·내 정보·이전 코드 탭이 화면 안에 들어오고 서버가 없으면 안내한다', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('닉네임').fill('츄르셔틀');
  await page.getByRole('button', { name: '남자' }).tap();
  await page.getByRole('button', { name: '시작하기' }).tap();
  await simulateNotch(page);

  await page.getByRole('button', { name: '설정' }).tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expectNoOverflow(page);
  await expectInsideSafeArea(page, '[role="dialog"] button:visible');
  await shot(page, 'settings-sound');

  await dialog.getByRole('tab', { name: '내 정보' }).tap();
  await expect(dialog.getByLabel('닉네임')).toHaveValue('츄르셔틀');
  await dialog.getByRole('button', { name: '여자' }).tap();
  await expect(dialog.getByRole('button', { name: '여자' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expectInsideSafeArea(page, '[role="dialog"] button:visible, [role="dialog"] input:visible');
  await shot(page, 'settings-profile');

  await dialog.getByRole('tab', { name: '이전 코드' }).tap();
  await dialog.getByRole('button', { name: '코드 발급' }).tap();
  await expect(page.getByText('서버에 연결하지 못했어요').first()).toBeVisible();
  await expectInsideSafeArea(page, '[role="dialog"] button:visible');
  await shot(page, 'settings-transfer');

  await dialog.getByRole('tab', { name: '홈 화면' }).tap();
  await expect(dialog).toContainText('홈 화면에 추가');
  await shot(page, 'settings-home');
});

test('이전 코드: 정규화·혼동 문자 안내·진행 합침 확인·연결 실패 문구', async ({ page }) => {
  await page.goto('/');
  await simulateNotch(page);
  await page.getByRole('button', { name: '이미 하던 진행이 있어요' }).tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '이전 코드 입력' })).toBeVisible();
  await expect(dialog).not.toContainText('합쳐집니다');

  const input = dialog.getByLabel('이전 코드');
  const load = dialog.getByRole('button', { name: '불러오기' });
  await input.fill('abcd-0234');
  await expect(dialog.getByRole('alert')).toContainText('코드에 쓰이지 않는 글자예요');
  await expect(load).toBeDisabled();
  await shot(page, 'transfer-confusing');

  await input.fill('abcd 2345');
  await expect(load).toBeEnabled();
  await load.tap();
  await expect(dialog.getByRole('alert')).toContainText('서버에 연결하지 못했어요');
  await expectNoOverflow(page);
  await expectInsideSafeArea(page, '[role="dialog"] button:visible, [role="dialog"] input:visible');
  await shot(page, 'transfer-network');
});

test('이전 코드: 없는 코드는 "없는 코드예요", 성공하면 서버 진행으로 바뀐다', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('닉네임').fill('츄르셔틀');
  await page.getByRole('button', { name: '남자' }).tap();
  await page.getByRole('button', { name: '시작하기' }).tap();

  const remote = await page.evaluate(() => {
    const local = JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}') as Record<
      string,
      unknown
    >;
    return { ...local, playerId: 'server-player', nickname: '북어장인', bugeo: 40 };
  });
  await page.unroute('**/api/**');
  await page.route('**/api/transfer', async (route) => {
    const body = route.request().postDataJSON() as { code: string; localProgress?: unknown };
    if (body.code !== 'WXYZ2345') {
      await route.fulfill({ status: 404, json: { error: 'INVALID_CODE' } });
      return;
    }
    expect(body.localProgress).toMatchObject({ nickname: '츄르셔틀' });
    await route.fulfill({ status: 200, json: { progress: remote } });
  });

  await page.getByRole('button', { name: '설정' }).tap();
  const settings = page.getByRole('dialog');
  await settings.getByRole('tab', { name: '이전 코드' }).tap();
  await settings.getByRole('button', { name: '코드 입력' }).tap();
  const transfer = page.getByRole('dialog').filter({ hasText: '이전 코드 입력' });
  await expect(transfer).toContainText('지금 기기의 진행과 합쳐집니다');

  await transfer.getByLabel('이전 코드').fill('ABCD2345');
  await transfer.getByRole('button', { name: '불러오기' }).tap();
  await expect(transfer.getByRole('alert')).toContainText('없는 코드예요');
  await shot(page, 'transfer-invalid');

  await transfer.getByLabel('이전 코드').fill('wxyz-2345');
  await transfer.getByRole('button', { name: '불러오기' }).tap();
  await expect(page.getByText('북어장인님의 진행을 불러왔어요!')).toBeVisible();
  const saved = await page.evaluate(() => localStorage.getItem('psv.progress.v1'));
  expect(JSON.parse(saved ?? '{}')).toMatchObject({ playerId: 'server-player', bugeo: 40 });
});
