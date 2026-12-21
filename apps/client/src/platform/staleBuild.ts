import { create } from 'zustand';

/** 열어 둔 탭이 옛 배포를 돌리고 있다는 것이 확인되면 true */
export const useStaleBuild = create<{ stale: boolean }>(() => ({ stale: false }));

/** html 문서의 진입 모듈 스크립트 경로 */
export function entryScriptOf(doc: Document): string | null {
  return doc.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;
}

/** 지금 배포된 index.html의 진입 스크립트가 이 탭의 것과 다르면 새 배포다 */
export async function isNewBuildDeployed(
  current: string | null,
  fetchHtml: () => Promise<string> = async () => (await fetch('/', { cache: 'no-store' })).text(),
): Promise<boolean> {
  if (!current) return false;
  try {
    const html = await fetchHtml();
    const deployed = entryScriptOf(new DOMParser().parseFromString(html, 'text/html'));
    return deployed !== null && deployed !== current;
  } catch {
    // 연결이 끊긴 것이면 새 배포인지 알 수 없다: 원래 오류 처리에 맡긴다
    return false;
  }
}

/**
 * 배포가 바뀌면 열려 있던 탭이 나중에 받으려던 조각 파일(미니게임·3D 등)이 사라진다.
 * vite가 조각을 못 받으면 vite:preloadError를 보내므로, 그때 새 배포인지 확인해 새로고침을 안내한다.
 */
export function watchStaleBuild(): () => void {
  const current = entryScriptOf(document);
  const onError = () => {
    if (useStaleBuild.getState().stale) return;
    void isNewBuildDeployed(current).then((stale) => {
      if (stale) useStaleBuild.setState({ stale: true });
    });
  };
  window.addEventListener('vite:preloadError', onError);
  return () => window.removeEventListener('vite:preloadError', onError);
}
