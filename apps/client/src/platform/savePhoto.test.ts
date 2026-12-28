// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { savePhoto, URL_KEEP_MS } from './savePhoto';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130';

// 'PNG' 세 바이트
const capture = () => 'data:image/png;base64,UE5H';

const share = vi.fn<(data: ShareData) => Promise<void>>();
const canShare = vi.fn(() => true);
const createUrl = vi.fn((_: Blob) => 'blob:photo');
const revokeUrl = vi.fn();
let downloads: string[] = [];

function device(userAgent: string, maxTouchPoints = 5, sharing = true) {
  vi.stubGlobal('navigator', {
    userAgent,
    maxTouchPoints,
    ...(sharing ? { share, canShare } : {}),
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 29, 9, 5, 7) });
  share.mockReset().mockResolvedValue();
  canShare.mockReset().mockReturnValue(true);
  createUrl.mockClear();
  revokeUrl.mockClear();
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  downloads = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ['아이폰', IPHONE],
  ['아이패드', IPAD],
])('%s는 누른 즉시 PNG 파일로 공유 창을 연다', async (_, ua) => {
  device(ua);
  const done = savePhoto(capture);
  // 기다리기 전에 이미 불려야 누름이 살아 있다
  expect(share).toHaveBeenCalledTimes(1);
  await done;
  const file = share.mock.calls[0]![0].files![0]!;
  expect([file.name, file.type, file.size]).toEqual([
    '박승마을-20261229-090507.png',
    'image/png',
    3,
  ]);
  expect(downloads).toEqual([]);
});

test('공유 창을 닫으면 조용히 끝나고, 그 밖의 실패는 내려받는다', async () => {
  device(IPHONE);
  share.mockRejectedValueOnce(new DOMException('', 'AbortError'));
  await savePhoto(capture);
  expect(downloads).toEqual([]);
  share.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
  await savePhoto(capture);
  expect(downloads).toEqual(['박승마을-20261229-090507.png']);
});

test('공유 창이 떠 있는 동안의 누름은 찍지도 않는다', async () => {
  device(IPHONE);
  let close = () => {};
  share.mockReturnValueOnce(new Promise<void>((resolve) => (close = resolve)));
  const shot = vi.fn(capture);
  const first = savePhoto(shot);
  await savePhoto(shot);
  expect(shot).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledTimes(1);
  close();
  await first;
  await savePhoto(shot);
  expect(share).toHaveBeenCalledTimes(2);
});

test('파일 공유가 안 되는 iOS와 안드로이드·PC는 바로 내려받고 주소를 나중에 푼다', async () => {
  device(IPHONE, 5, false);
  await savePhoto(capture);
  device(IPHONE);
  canShare.mockReturnValueOnce(false);
  await savePhoto(capture);
  device(ANDROID);
  await savePhoto(capture);
  device(IPAD, 0);
  await savePhoto(capture);
  expect(downloads).toHaveLength(4);
  expect(share).not.toHaveBeenCalled();
  expect(revokeUrl).not.toHaveBeenCalled();
  vi.advanceTimersByTime(URL_KEEP_MS);
  expect(revokeUrl).toHaveBeenCalledTimes(4);
});

test('찍기가 실패하면 저장하지 않고 부른 쪽에 알린다', async () => {
  device(ANDROID);
  const lost = () => {
    throw new Error('lost');
  };
  await expect(savePhoto(lost)).rejects.toThrow('lost');
  expect(downloads).toEqual([]);
});
