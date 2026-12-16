import { expect, type Page } from '@playwright/test';

/**
 * 보조 기능(옷장·도감·랭킹·설정·나가기)을 누른다. 샌드박스 HUD에서는 이것들이 "메뉴" 서랍 안에 접혀 있으므로
 * 버튼이 바로 보이지 않으면 메뉴를 연 뒤 누른다(로비처럼 바로 보이는 화면에서는 그대로 누른다).
 */
export async function pressMenuItem(page: Page, name: string, how: 'tap' | 'click' = 'tap') {
  const item = page.getByRole('button', { name, exact: true });
  const menu = page.getByRole('button', { name: '메뉴', exact: true });
  await expect(item.or(menu).first()).toBeVisible();
  if (!(await item.isVisible())) {
    await menu[how]();
    await expect(page.getByRole('dialog', { name: '메뉴' })).toBeVisible();
  }
  await item[how]();
}
