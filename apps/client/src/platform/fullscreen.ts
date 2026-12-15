interface LockableOrientation {
  lock?: (orientation: 'landscape') => Promise<void>;
}

export async function requestLandscapeFullscreen(): Promise<void> {
  // iOS 사파리는 요소 전체화면을 막으므로 PWA 홈 화면 추가로 대신한다
  if (!/Android/i.test(navigator.userAgent)) return;
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
    await (screen.orientation as unknown as LockableOrientation).lock?.('landscape');
  } catch {
    // 거부·미지원은 게임 진행에 영향이 없으므로 무시한다
  }
}
