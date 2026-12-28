export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS는 맥 UA를 쓰므로 터치 지점 수로 구분한다
  return /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
