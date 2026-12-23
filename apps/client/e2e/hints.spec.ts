import { expect, test } from '@playwright/test';
import { HINTS } from '../src/ui/hints/hints';

const progress = {
  version: 1,
  playerId: 'h101aaaa-0000-4000-8000-000000000000',
  nickname: '새주민',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
  coin: 3,
  bugeo: 3,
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
};

test('새 사용자는 첫 입장 말풍선을 보고, 닫은 뒤 새로고침하면 다시 안 뜬다', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-phone', '3D 시험은 크로미움에서만');
  test.setTimeout(90_000);
  await page.addInitScript((p) => {
    localStorage.setItem('psv.pwaHintSeen', '1');
    if (!localStorage.getItem('psv.progress.v1')) {
      localStorage.setItem('psv.progress.v1', JSON.stringify(p));
    }
  }, progress);
  await page.goto('/?mute=1');
  await page.getByRole('button', { name: '마을 만들기' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: '이 마을로 입장' }).tap();

  const firstEnter = page.getByRole('button', { name: HINTS[0]?.text });
  await expect(firstEnter).toBeVisible({ timeout: 30_000 });
  await firstEnter.tap();
  await expect(firstEnter).toHaveCount(0);

  // 새로고침 뒤 20초 안이면 같은 마을로 돌아간다
  await page.reload();
  await expect(page.getByTestId('channel-label')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('마을을 불러오는 중…')).toBeHidden({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await expect(firstEnter).toHaveCount(0);
});
