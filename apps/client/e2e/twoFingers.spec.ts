import { expect, test, type Page } from '@playwright/test';
import { markHintsSeen, probe, walkTo } from './helpers';

// 왼손 엄지로 조이스틱을 쥔 채 오른손으로 버튼을 누른다. 두 손가락 터치 주입(CDP)은 크로미움에서만 된다
interface Finger {
  id: number;
  x: number;
  y: number;
}

const catAt = (page: Page) =>
  page.evaluate(() => {
    const w = window as Window & { __psvSandbox?: () => { cat: { x: number; z: number } | null } };
    return w.__psvSandbox?.().cat ?? null;
  });

test('조이스틱을 쥔 채 채팅·씅질이 버튼을 누르면 한 번씩 눌리고 걷기는 이어진다', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '두 손가락 터치 주입은 크로미움에서만');
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem('psv.pwaHintSeen', '1'));
  await markHintsSeen(page);
  await page.goto('/?mute=1');
  await page.getByLabel('닉네임').fill('두손주민');
  await page.getByRole('button', { name: '남자' }).tap();
  await page.getByRole('button', { name: '시작하기' }).tap();
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await expect.poll(() => catAt(page), { timeout: 40_000 }).not.toBeNull();

  const cdp = await page.context().newCDPSession(page);
  // touchEnd에는 떼는 손가락을 넘긴다
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Finger[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  /** 조이스틱을 앞으로 push만큼 민 채 버튼을 누르고 during을 부른 뒤 조이스틱을 놓는다 */
  const pressWhileHolding = async (name: string, push: number, during?: () => Promise<void>) => {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    if (!box) return;
    const thumb = { id: 1, x: 120, y: 320 - push };
    const finger = { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await send('touchStart', [{ ...thumb, y: 320 }]);
    await send('touchMove', [thumb]);
    await send('touchStart', [thumb, finger]);
    await send('touchEnd', [finger]);
    await during?.();
    await send('touchEnd', [thumb]);
  };

  // 스폰 자리는 매번 달라 가로등 바로 옆일 수 있다: 막힌 것이 없는 길 가운데에서 민다
  await walkTo(page, { x: 12, z: 20 }, { radius: 0.8 });
  // 길을 따라 앞으로 민다: 옆으로 밀면 화면이 느릴 때 위치를 재기도 전에 길가 물건에 막혀 선다
  // 두 번 눌리면 열렸다가 도로 닫힌다
  const closeChat = page.getByRole('button', { name: '채팅 접기' });
  await pressWhileHolding('이모티콘·채팅', 50, async () => {
    await expect(closeChat).toBeVisible();
    const from = await probe(page);
    await expect
      .poll(async () => {
        const at = await probe(page);
        return at && from ? Math.hypot(at.x - from.x, at.z - from.z) : 0;
      })
      .toBeGreaterThan(0.3);
  });
  await expect(closeChat).toBeVisible();
  await closeChat.tap();

  const catButton = page.getByRole('button', { name: '씅질이', exact: true });
  const menu = page.getByRole('dialog', { name: '씅질이 메뉴' });
  // 씅질이가 걸어가 버리면 버튼이 사라진다: 다시 다가가 누른다
  await expect(async () => {
    const cat = await catAt(page);
    if (!cat) throw new Error('씅질이 위치를 모른다');
    await walkTo(page, { x: cat.x - 1.2, z: cat.z }, { radius: 0.8 });
    const ok = page.getByRole('button', { name: '좋아요' });
    if (await ok.isVisible()) await ok.tap();
    await expect(catButton).toBeVisible({ timeout: 1000 });
    await pressWhileHolding('씅질이', 0);
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 150_000 });
});
