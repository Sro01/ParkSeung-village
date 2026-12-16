import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { pressMenuItem } from './helpers';

// PC(마우스·키보드, 터치 없음): 온보딩부터 샌드박스 HUD까지 마우스 클릭만으로 갈 수 있어야 한다.
// 3D 무대가 뜬 뒤에도 버튼 위 클릭이 카메라 드래그에 삼켜지지 않는지, 빈 화면 드래그는 여전히 카메라를 돌리는지 본다.
const SHOTS = process.env.PSV_SHOTS_DIR ?? '/tmp/psv-desktop';
mkdirSync(SHOTS, { recursive: true });

test.use({
  viewport: { width: 1280, height: 720 },
  hasTouch: false,
  isMobile: false,
  deviceScaleFactor: 1,
});

interface Probe {
  x: number;
  z: number;
}

const probe = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => Probe };
    return w.__psvSandbox?.() ?? null;
  });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/desktop-${name}.png` });
}

async function hold(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

/** W를 잠깐 눌러 걸은 방향(단위 벡터). W는 카메라가 보는 쪽이라 카메라가 돌면 바뀐다 */
async function forwardDirection(page: Page) {
  const a = await probe(page);
  await hold(page, 'KeyW', 700);
  await page.waitForTimeout(150);
  const b = await probe(page);
  if (!a || !b) throw new Error('샌드박스 씬 탐침이 없다');
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  expect(len).toBeGreaterThan(0.5);
  return { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
}

/** 카메라를 돌리지 않았을 때 박승마을에서 W = 동(+x), D = 남(+z). 키는 누른 채로 바꿔 가며 걷는다 */
async function walkTo(page: Page, target: Probe) {
  const held = new Set<string>();
  const setKeys = async (want: string[]) => {
    for (const k of [...held]) {
      if (want.includes(k)) continue;
      held.delete(k);
      await page.keyboard.up(k);
    }
    for (const k of want) {
      if (held.has(k)) continue;
      held.add(k);
      await page.keyboard.down(k);
    }
  };
  const deadline = Date.now() + 45_000;
  try {
    while (Date.now() < deadline) {
      const p = await probe(page);
      if (!p) throw new Error('샌드박스 씬 탐침이 없다');
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      if (Math.hypot(dx, dz) < 0.5) return;
      await setKeys([
        ...(Math.abs(dx) > 0.25 ? [dx > 0 ? 'KeyW' : 'KeyS'] : []),
        ...(Math.abs(dz) > 0.25 ? [dz > 0 ? 'KeyD' : 'KeyA'] : []),
      ]);
      await page.waitForTimeout(40);
    }
    throw new Error(`(${target.x}, ${target.z})까지 걷지 못했다`);
  } finally {
    await setKeys([]);
  }
}

test('PC: 마우스 클릭만으로 온보딩·로비를 지나 샌드박스에서 WASD·드래그 카메라·E·HUD 버튼이 동작한다', async ({
  page,
}, info) => {
  // 3D 화면을 띄우는 무거운 시험이라 크로미움에서만 돈다(sandbox.spec과 같은 이유)
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('psv.pwaHintSeen', '1'));
  await page.goto('/?mute=1');

  // 온보딩: 닉네임은 키보드로, 나머지는 마우스 클릭만
  await page.getByLabel('닉네임').click();
  await page.keyboard.type('마우스주민');
  await page.getByRole('button', { name: '남자' }).click();
  await expect(page.getByRole('button', { name: '남자' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '시작하기' }).click();
  await expect(page.getByText('마우스주민님, 어서 와요!')).toBeVisible();
  await shot(page, 'lobby');

  // 로비 → 공개 채널 입장 클릭이 버튼에 닿는다(입장 요청이 나간다). 같은 서버를 쓰는 다른 spec의 공개 채널 인원 수를
  // 흔들지 않게 입장 요청은 끊어 두고, 샌드박스는 마우스로 새 친구 마을을 만들어 들어간다
  await page.route('**/matchmake/**', (route) => route.abort('connectionrefused'));
  const joinRequest = page.waitForRequest('**/matchmake/**');
  await page.getByRole('button', { name: '공개 채널 입장' }).click();
  await joinRequest;
  await expect(page.getByText('서버에 연결하지 못했어요')).toBeVisible();
  await page.unroute('**/matchmake/**');

  await page.getByRole('button', { name: '마을 만들기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).click();
  await expect(page.getByTestId('channel-label')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 40_000 });
  await expect.poll(() => probe(page), { timeout: 20_000 }).not.toBeNull();
  await shot(page, 'sandbox');

  // WASD 이동 → 366일 도망 입구에서 E로 행동(미니게임 시작) → HUD 나가기 클릭으로 복귀
  await walkTo(page, { x: 19.5, z: 21.5 });
  await walkTo(page, { x: 19.5, z: 12.8 });
  await expect(page.getByRole('button', { name: '366일 도망 시작' })).toBeVisible();
  await page.keyboard.press('KeyE');
  // 미니게임 화면으로 바뀌면 샌드박스 HUD(채널 이름)가 내려간다
  await expect(page.getByTestId('channel-label')).toBeHidden();
  await page.getByRole('button', { name: '나가기' }).click();
  await expect(page.getByTestId('channel-label')).toBeVisible();
  await walkTo(page, { x: 19.5, z: 21.5 });

  // HUD가 아닌 빈 화면을 마우스로 끌면 카메라가 돈다: 같은 W가 다른 방향으로 걷는다
  const before = await forwardDirection(page);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(640 + i * 36, 360);
  await page.mouse.up();
  const after = await forwardDirection(page);
  const turned = Math.acos(Math.max(-1, Math.min(1, before.x * after.x + before.z * after.z)));
  expect(turned).toBeGreaterThan(Math.PI / 4);
  await shot(page, 'camera-turned');

  // HUD 버튼 클릭: 설정 열고 닫기 → 나가기
  await pressMenuItem(page, '설정', 'click');
  const settings = page.getByRole('dialog', { name: '설정' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: '닫기' }).click();
  await expect(settings).toBeHidden();
  await pressMenuItem(page, '나가기', 'click');
  await expect(page.getByText('마우스주민님, 어서 와요!')).toBeVisible();

  // 로비로 돌아온 뒤에도(3D 무대 아래에 씬이 없다) 버튼이 마우스로 눌린다
  await page.getByRole('button', { name: '랭킹' }).click();
  await expect(page.getByRole('tab').first()).toBeVisible();
  expect(errors).toEqual([]);
});
