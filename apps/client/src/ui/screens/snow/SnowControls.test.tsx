import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EMPTY_SNOW, type SnowStatus } from '@/render/sandbox/snow/snowPlay';
import { useSnowStore } from '@/store/snow';
import { SnowControls } from './SnowControls';

const calls = vi.hoisted(() => ({
  throwSnow: vi.fn(),
  aimSnow: vi.fn(),
  endAim: vi.fn(),
  turnAim: vi.fn(),
}));
const covered = vi.hoisted(() => vi.fn(() => false));
const ate = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/store/treats', () => ({ justAte: ate }));
vi.mock('@/store/cat', () => ({ useFloatsCovered: covered }));
vi.mock('@/store/snow', async (load) => ({ ...(await load<object>()), ...calls }));

const status = (patch: Partial<SnowStatus>) =>
  act(() =>
    useSnowStore.setState({ status: { ...EMPTY_SNOW, canAim: true, canThrow: true, ...patch } }),
  );
const button = () => screen.getByRole('button', { name: /눈 던지기/ });
const at = (x: number, y: number) => ({ pointerId: 5, button: 0, clientX: x, clientY: y });
const down = () => fireEvent.pointerDown(button(), at(600, 300));
const move = (x: number, y: number) => fireEvent.pointerMove(button(), at(x, y));
const up = () => fireEvent.pointerUp(button(), at(0, 0));
const tip = () => screen.queryByRole('status')?.textContent ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  covered.mockReturnValue(false);
  ate.mockReturnValue(false);
  Element.prototype.setPointerCapture = vi.fn();
  status({});
});
afterEach(cleanup);

test('톡 누르면 떼는 순간 한 번 던지고, 이어 오는 click으로 또 던지지 않는다. 연달아 누르면 그만큼 던진다', () => {
  render(<SnowControls />);
  down();
  move(608, 306);
  expect(calls.throwSnow).not.toHaveBeenCalled();
  // 조이스틱을 쥔 채면 pointerup보다 먼저 대신 낸 click이 온다
  fireEvent.click(button(), { detail: 0 });
  up();
  fireEvent.click(button(), { detail: 1 });
  expect(calls.throwSnow).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 2; i++) {
    down();
    up();
  }
  expect(calls.throwSnow).toHaveBeenCalledTimes(3);
  expect(calls.aimSnow).not.toHaveBeenCalled();
  // 키보드로 버튼을 누른 것
  fireEvent.click(button(), { detail: 0 });
  expect(calls.throwSnow).toHaveBeenCalledTimes(4);
});

test('끌면 겨누고 떼면 그대로 던진다. 가운데로 되돌리면 취소될 것을 알린다', () => {
  render(<SnowControls />);
  down();
  move(600, 257);
  expect(calls.aimSnow).toHaveBeenLastCalledWith({ x: 0, y: -1, power: 0.5 });
  expect(tip()).toBeNull();
  // 1인칭이면 끈 만큼 화면이 돈다: 되돌리면 되돌아온다
  expect(calls.turnAim).toHaveBeenLastCalledWith(0, -43);
  move(603, 299);
  expect(calls.turnAim).toHaveBeenLastCalledWith(3, 42);
  expect(calls.aimSnow).toHaveBeenLastCalledWith(null);
  expect(tip()).toBe('떼면 취소');
  move(700, 300);
  expect(calls.aimSnow).toHaveBeenLastCalledWith({ x: 1, y: 0, power: 1 });
  up();
  expect(calls.endAim.mock.calls).toEqual([[true]]);
  expect(calls.throwSnow).not.toHaveBeenCalled();
});

test('눈덩이가 없어도 겨눌 수 있고, 못 던진다고 알린다', () => {
  render(<SnowControls />);
  status({ balls: 0, refillAt: 1 });
  down();
  move(600, 200);
  expect(calls.aimSnow).toHaveBeenCalled();
  expect(tip()).toBe('채우는 중');
});

test.each([
  ['pointercancel', () => fireEvent.pointerCancel(button(), at(0, 0))],
  ['창을 벗어남', () => act(() => void window.dispatchEvent(new Event('blur')))],
])('%s이면 던지지 않고 취소하고, 그 손가락은 더 겨누지 않는다', (_, interrupt) => {
  render(<SnowControls />);
  down();
  move(600, 200);
  interrupt();
  expect(calls.endAim.mock.calls).toEqual([[false]]);
  calls.aimSnow.mockClear();
  move(500, 200);
  up();
  expect(calls.aimSnow).not.toHaveBeenCalled();
  expect(calls.endAim).toHaveBeenCalledTimes(1);
  expect(calls.throwSnow).not.toHaveBeenCalled();
});

test('겨누던 중 얼거나 앉거나 굴려 버튼이 사라지면 취소하고, 다시 나오면 새로 던진다', () => {
  render(<SnowControls />);
  down();
  move(600, 200);
  status({ canAim: false });
  expect(screen.queryByRole('button', { name: /눈 던지기/ })).toBeNull();
  expect(calls.endAim.mock.calls).toEqual([[false]]);
  status({});
  expect(tip()).toBeNull();
  down();
  up();
  expect(calls.throwSnow).toHaveBeenCalledTimes(1);
  expect(calls.endAim).toHaveBeenCalledTimes(1);
});

test('굴릴 수 없으면 굴리기를 숨기되 굴리는 중에는 남긴다. 눈덩이가 없어도 던지기는 남는다', () => {
  render(<SnowControls />);
  const roll = () => screen.queryByRole('button', { name: /굴리기/ });
  status({ canRoll: false, balls: 0 });
  expect(roll()).toBeNull();
  expect(button()).toBeTruthy();
  status({ canRoll: true });
  expect(roll()).not.toBeNull();
  status({ canAim: false, canRoll: false, rolling: true });
  expect(roll()).not.toBeNull();
});

test('간식을 막 먹은 뒤에 누른 것은 끌거나 늦게 떼어도 던지지 않고, 그 뒤에 누르면 던진다', () => {
  render(<SnowControls />);
  ate.mockReturnValue(true);
  fireEvent.click(button(), { detail: 0 });
  down();
  move(600, 200);
  ate.mockReturnValue(false);
  fireEvent.click(button(), { detail: 0 });
  up();
  expect(calls.aimSnow).not.toHaveBeenCalled();
  expect(calls.endAim).not.toHaveBeenCalled();
  expect(calls.throwSnow).not.toHaveBeenCalled();
  down();
  up();
  expect(calls.throwSnow).toHaveBeenCalledTimes(1);
});

test('굴리는 중의 버튼은 그만하면 덩이가 어떻게 되는지 알린다', () => {
  render(<SnowControls />);
  const name = () => screen.getByRole('button', { name: /굴리기/ }).getAttribute('aria-label');
  status({ canRoll: true });
  expect(name()).toBe('눈덩이 굴리기');
  status({ canAim: false, canRoll: true, rolling: true, small: true });
  expect(name()).toBe('굴리기 그만하기 (작아서 없애기)');
  // 작아도 곁에 눈사람이 있으면 쌓인다
  status({ canAim: false, canRoll: true, rolling: true, small: true, stackable: true });
  expect(name()).toBe('굴리기 그만하기 (곁의 눈사람에 쌓기)');
  status({ canAim: false, canRoll: true, rolling: true });
  expect(name()).toBe('굴리기 그만하기 (앞에 놓기)');
});

test('시트가 화면을 덮으면 취소한다', () => {
  const { rerender } = render(<SnowControls />);
  down();
  move(600, 200);
  covered.mockReturnValue(true);
  rerender(<SnowControls key="covered" />);
  expect(calls.endAim.mock.calls).toEqual([[false]]);
});
