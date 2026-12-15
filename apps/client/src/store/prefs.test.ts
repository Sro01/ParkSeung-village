import { beforeEach, describe, expect, test, vi } from 'vitest';

async function freshStore() {
  vi.resetModules();
  return import('./prefs');
}

describe('usePrefsStore', () => {
  beforeEach(() => localStorage.clear());

  test('처음에는 자국을 보인다', async () => {
    const { usePrefsStore } = await freshStore();
    expect(usePrefsStore.getState().showBiteMarks).toBe(true);
  });

  test('바꾼 값은 저장되어 다음 접속에도 남는다', async () => {
    const first = await freshStore();
    first.usePrefsStore.getState().setShowBiteMarks(false);
    expect(JSON.parse(localStorage.getItem('psv.prefs.v1') ?? '{}')).toEqual({
      showBiteMarks: false,
    });
    const second = await freshStore();
    expect(second.usePrefsStore.getState().showBiteMarks).toBe(false);
  });

  test.each(['not json', '42', 'null', '{"showBiteMarks":"no"}', '{}'])(
    '손상된 값(%s)은 기본값으로 읽는다',
    async (raw) => {
      localStorage.setItem('psv.prefs.v1', raw);
      const { usePrefsStore } = await freshStore();
      expect(usePrefsStore.getState().showBiteMarks).toBe(true);
    },
  );
});
