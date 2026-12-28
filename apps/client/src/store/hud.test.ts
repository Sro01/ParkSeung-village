import { afterEach, expect, it, vi } from 'vitest';
import { floatEl, pressFloat, registerFloatEl, setFloatHandler, useSandboxHud } from './hud';

afterEach(() => {
  setFloatHandler(null);
  useSandboxHud.setState({ floats: [] });
});

it('떠 있는 버튼: 지금 떠 있는 것만 처리기로 가고, 자리가 바뀌면 최신 target을 넘긴다', () => {
  const press = vi.fn();
  setFloatHandler(press);
  pressFloat('furn_bed');
  expect(press).not.toHaveBeenCalled();
  const face = { label: '눕기', text: null, disabled: false, hint: null };
  const bed = { key: 'furn_bed', kind: 'lie', ...face } as const;
  useSandboxHud.setState({ floats: [{ ...bed, target: 'furn_bed:0' }] });
  useSandboxHud.setState({ floats: [{ ...bed, target: 'furn_bed:1' }] });
  pressFloat('furn_bed');
  expect(press.mock.calls).toEqual([[{ ...bed, target: 'furn_bed:1' }]]);
});

it('버튼 요소를 걸고 푼다', () => {
  const el = {} as HTMLElement;
  registerFloatEl('furn_bed', el);
  expect(floatEl('furn_bed')).toBe(el);
  registerFloatEl('furn_bed', null);
  expect(floatEl('furn_bed')).toBeUndefined();
});
