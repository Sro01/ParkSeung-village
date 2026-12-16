import { expect, test } from 'vitest';
import { cn } from './cn';

test('글자 단계와 글자색은 서로 지우지 않고, 같은 종류끼리만 뒤의 것이 이긴다', () => {
  expect(cn('text-body text-fg')).toBe('text-body text-fg');
  expect(cn('text-body', 'text-title')).toBe('text-title');
  expect(cn('text-fg', 'text-on-accent')).toBe('text-on-accent');
  expect(cn('rounded-ui', 'rounded-panel')).toBe('rounded-panel');
  expect(cn('shadow-block', 'shadow-none')).toBe('shadow-none');
});
