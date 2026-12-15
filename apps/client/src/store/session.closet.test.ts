import { beforeEach, describe, expect, test } from 'vitest';
import { useSessionStore } from './session';

describe('옷장·도감 열고 닫기', () => {
  beforeEach(() => useSessionStore.setState({ screen: 'lobby', closetFrom: 'lobby', room: null }));

  test('연 화면으로 돌아간다', () => {
    const s = useSessionStore.getState();
    useSessionStore.setState({ screen: 'sandbox' });
    s.openWardrobe();
    expect(useSessionStore.getState().screen).toBe('wardrobe');
    s.closeWardrobe();
    expect(useSessionStore.getState().screen).toBe('sandbox');
    s.openCollection();
    expect(useSessionStore.getState().screen).toBe('collection');
    s.closeCollection();
    expect(useSessionStore.getState().screen).toBe('sandbox');
  });

  test('열린 상태에서 다시 열어도 돌아갈 곳이 덮이지 않는다', () => {
    const s = useSessionStore.getState();
    s.openWardrobe();
    s.openCollection();
    expect(useSessionStore.getState().screen).toBe('wardrobe');
    s.closeWardrobe();
    expect(useSessionStore.getState().screen).toBe('lobby');
  });

  test('방이 닫히면 샌드박스로는 돌아가지 않는다', () => {
    useSessionStore.setState({ screen: 'sandbox' });
    useSessionStore.getState().openWardrobe();
    useSessionStore.getState().leaveSandbox();
    useSessionStore.getState().closeWardrobe();
    expect(useSessionStore.getState().screen).toBe('lobby');
  });
});
