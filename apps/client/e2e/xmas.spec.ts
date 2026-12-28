import { createProgress } from '@psv/shared';
import { expect, test, type Page } from '@playwright/test';
import { markHintsSeen, pressMenuItem, probe, walkTo } from './helpers';

const ready = async (page: Page, label: RegExp) => {
  await expect(page.getByTestId('channel-label')).toHaveText(label, { timeout: 30_000 });
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
};

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(120_000);
  const progress = createProgress(crypto.randomUUID(), '눈사람', 'female', 1);
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    if (!localStorage.getItem('psv.progress.v1'))
      localStorage.setItem('psv.progress.v1', JSON.stringify(p));
  }, progress);
  await markHintsSeen(page);
  await page.goto('/?mute=1');
});

test('로비에서 크리스마스 마을에 들어가 눈덩이를 던지고, 굴리다 그만두고, 굴려서 놓고, 나온다', async ({
  page,
}) => {
  await page.getByRole('button', { name: /크리스마스 마을/ }).tap();
  await ready(page, /^크리스마스 마을/);

  const throwing = page.getByRole('button', { name: /눈 던지기/ });
  await expect(throwing).toHaveAccessibleName('눈 던지기 (3개)');
  // 1초면 다시 차므로 화면이 느린 컴퓨터에서도 놓치지 않게 바뀐 이름을 모아 둔다
  const labels = await throwing.evaluateHandle((button) => {
    const seen: (string | null)[] = [];
    new MutationObserver(() => seen.push(button.getAttribute('aria-label'))).observe(button, {
      attributeFilter: ['aria-label'],
    });
    return seen;
  });
  await throwing.tap();
  await expect
    .poll(() => labels.jsonValue(), { timeout: 15_000 })
    .toEqual(['눈 던지기 (2개)', '눈 던지기 (3개)']);

  const roll = page.getByRole('button', { name: '눈덩이 굴리기' });
  await roll.tap();
  await expect(throwing).toBeHidden();
  // 막 굴린 작은 덩이는 그만두면 없어지고, 바로 다시 굴릴 수 있다
  await page.getByRole('button', { name: '굴리기 그만하기 (작아서 없애기)' }).tap();
  await expect(throwing).toBeVisible();
  await roll.tap();
  // 입장 자리가 매번 조금씩 다르므로 선 곳에서 재어, 눈사람을 세울 크기가 되는 3.2m보다 멀리 굴린다
  const from = await probe(page);
  if (!from) throw new Error('샌드박스 씬이 없다');
  await walkTo(page, { x: from.x + 6, z: from.z }, { map: 'xmas' });
  await page.getByRole('button', { name: '굴리기 그만하기 (앞에 놓기)' }).tap();
  await expect(roll).toBeVisible();

  await pressMenuItem(page, '나가기');
  await expect(page.getByRole('button', { name: '공개 채널 입장' })).toBeVisible();
});

test('친구 마을에서 메뉴로 그 마을의 크리스마스 맵을 다녀온다', async ({ page }) => {
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  const code = ((await page.getByTestId('village-code').textContent()) ?? '').replace('-', '');
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();
  await ready(page, new RegExp(`^박승마을 · ${code}$`));

  await pressMenuItem(page, '크리스마스 마을로');
  await ready(page, new RegExp(`^크리스마스 마을 · ${code}$`));
  await expect(page.getByRole('button', { name: /눈 던지기/ })).toBeVisible();
  await page.getByRole('button', { name: '1인칭으로 보기' }).tap();

  await pressMenuItem(page, '박승마을로 돌아가기');
  await ready(page, new RegExp(`^박승마을 · ${code}$`));
  // 고른 시점은 맵을 옮겨도 그대로다
  await expect(page.getByRole('button', { name: '3인칭으로 보기' })).toBeVisible();
  await expect(page.getByRole('button', { name: /눈 던지기/ })).toHaveCount(0);
});
