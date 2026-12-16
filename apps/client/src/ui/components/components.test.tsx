import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Cat, Shirt } from 'lucide-react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ActionButton } from './ActionButton';
import { IconButton } from './IconButton';
import { ListRow } from './ListRow';
import { Sheet, SheetContent, SheetTrigger } from './Sheet';

afterEach(cleanup);

describe('공용 부품', () => {
  test('IconButton: label이 버튼 이름이고, 알림 점은 이름에 섞이지 않는다', () => {
    render(
      <IconButton label="메뉴" badge>
        <Shirt />
      </IconButton>,
    );
    expect(screen.getByRole('button', { name: '메뉴' })).toBeTruthy();
  });

  test('ActionButton: 이름은 라벨(키 안내 제외), 막히면 누를 수 없고 이유를 보인다', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <ActionButton label="씅질이" icon={<Cat aria-hidden />} keyHint="E" onClick={onClick} />,
    );
    await userEvent.click(screen.getByRole('button', { name: '씅질이' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<ActionButton label="북어 드리기" disabled hint="북어가 없어요" onClick={onClick} />);
    const button = screen.getByRole('button', { name: '북어 드리기' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('북어가 없어요')).toBeTruthy();
  });

  test('ListRow: 아이콘을 빼고 글자가 이름이다', () => {
    render(<ListRow icon={<Shirt aria-hidden />}>옷장</ListRow>);
    expect(screen.getByRole('button', { name: '옷장' })).toBeTruthy();
  });

  test('Sheet: 여는 버튼으로 열고 바깥을 누르면 닫힌다. 안쪽은 data-ui라 조이스틱이 가로채지 않는다', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <p>바깥</p>
        <Sheet>
          <SheetTrigger>열기</SheetTrigger>
          <SheetContent title="메뉴">
            <button type="button">항목</button>
          </SheetContent>
        </Sheet>
      </div>,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const sheet = screen.getByRole('dialog', { name: '메뉴' });
    expect(sheet.hasAttribute('data-ui')).toBe(true);
    await user.click(screen.getByText('바깥'));
    expect(screen.queryByRole('dialog', { name: '메뉴' })).toBeNull();
  });
});
