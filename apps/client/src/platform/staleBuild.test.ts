import { describe, expect, test } from 'vitest';
import { entryScriptOf, isNewBuildDeployed } from './staleBuild';

const page = (src: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head><body></body></html>`;

describe('새 배포 확인', () => {
  test('진입 스크립트 경로를 읽는다', () => {
    const doc = new DOMParser().parseFromString(page('/assets/index-A.js'), 'text/html');
    expect(entryScriptOf(doc)).toBe('/assets/index-A.js');
  });

  test('배포된 진입 스크립트가 다르면 새 배포', async () => {
    expect(
      await isNewBuildDeployed('/assets/index-A.js', () =>
        Promise.resolve(page('/assets/index-B.js')),
      ),
    ).toBe(true);
  });

  test('같거나, 못 받았거나, 이 탭의 경로를 모르면 새 배포로 보지 않는다', async () => {
    expect(
      await isNewBuildDeployed('/assets/index-A.js', () =>
        Promise.resolve(page('/assets/index-A.js')),
      ),
    ).toBe(false);
    expect(
      await isNewBuildDeployed('/assets/index-A.js', () => Promise.reject(new Error('offline'))),
    ).toBe(false);
    expect(await isNewBuildDeployed(null, () => Promise.resolve(page('/assets/index-B.js')))).toBe(
      false,
    );
  });
});
