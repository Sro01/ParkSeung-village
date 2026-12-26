import { beforeEach, describe, expect, test, vi } from 'vitest';

async function freshStore() {
  vi.resetModules();
  return import('./prefs');
}

const DEFAULTS = {
  showBiteMarks: true,
  showFps: true,
  quality: 'auto',
  cameraDistance: 6.5,
  firstPerson: false,
  recentHideSpots: [],
  seenHints: [],
};

function values(s: {
  showBiteMarks: boolean;
  showFps: boolean;
  quality: string;
  cameraDistance: number;
  firstPerson: boolean;
  recentHideSpots: number[];
  seenHints: string[];
}) {
  return {
    showBiteMarks: s.showBiteMarks,
    showFps: s.showFps,
    quality: s.quality,
    cameraDistance: s.cameraDistance,
    firstPerson: s.firstPerson,
    recentHideSpots: s.recentHideSpots,
    seenHints: s.seenHints,
  };
}

describe('usePrefsStore', () => {
  beforeEach(() => localStorage.clear());

  test('처음에는 기본값(자국·fps 보임, 줌 6.5, 최근 숨는 자리·본 안내 없음)', async () => {
    const { usePrefsStore } = await freshStore();
    expect(values(usePrefsStore.getState())).toEqual(DEFAULTS);
  });

  test('바꾼 값은 다른 키를 지우지 않고 한 JSON에 저장되어 다음 접속에도 남는다', async () => {
    const first = await freshStore();
    first.usePrefsStore.getState().set('showBiteMarks', false);
    first.usePrefsStore.getState().set('showFps', false);
    first.usePrefsStore.getState().set('quality', 'low');
    first.usePrefsStore.getState().set('cameraDistance', 9);
    first.toggleView();
    first.usePrefsStore.getState().set('recentHideSpots', [3, 1]);
    first.usePrefsStore.getState().set('seenHints', ['statue']);
    expect(JSON.parse(localStorage.getItem('psv.prefs.v1') ?? '{}')).toEqual({
      showBiteMarks: false,
      showFps: false,
      quality: 'low',
      cameraDistance: 9,
      firstPerson: true,
      recentHideSpots: [3, 1],
      seenHints: ['statue'],
    });
    const second = await freshStore();
    expect(values(second.usePrefsStore.getState())).toEqual({
      showBiteMarks: false,
      showFps: false,
      quality: 'low',
      cameraDistance: 9,
      firstPerson: true,
      recentHideSpots: [3, 1],
      seenHints: ['statue'],
    });
  });

  test('옛 형식 {showBiteMarks:false}만 있어도 읽고 나머지는 기본값', async () => {
    localStorage.setItem('psv.prefs.v1', '{"showBiteMarks":false}');
    const { usePrefsStore } = await freshStore();
    expect(values(usePrefsStore.getState())).toEqual({ ...DEFAULTS, showBiteMarks: false });
  });

  test.each([
    'not json',
    '42',
    'null',
    '[]',
    '{}',
    '{"showBiteMarks":"no","cameraDistance":"far","recentHideSpots":"1"}',
    '{"cameraDistance":-2,"recentHideSpots":[1.5]}',
    '{"cameraDistance":null,"recentHideSpots":[-1]}',
    '{"seenHints":"statue"}',
    '{"showFps":1}',
    '{"firstPerson":"yes"}',
    '{"quality":"bare"}',
    '{"seenHints":["statue",1]}',
  ])('손상된 값(%s)은 기본값으로 읽는다', async (raw) => {
    localStorage.setItem('psv.prefs.v1', raw);
    const { usePrefsStore } = await freshStore();
    expect(values(usePrefsStore.getState())).toEqual(DEFAULTS);
  });

  test('키마다 따로 판단한다: 멀쩡한 키는 살리고 손상된 키만 기본값', async () => {
    localStorage.setItem('psv.prefs.v1', '{"showBiteMarks":false,"cameraDistance":"x"}');
    const { usePrefsStore } = await freshStore();
    expect(values(usePrefsStore.getState())).toEqual({ ...DEFAULTS, showBiteMarks: false });
  });
});
