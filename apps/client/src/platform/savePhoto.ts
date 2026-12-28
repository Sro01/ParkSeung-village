import { isIos } from './device';

// 누른 직후에 주소를 없애면 내려받기를 놓치는 브라우저가 있다
export const URL_KEEP_MS = 10_000;

let sharing = false;

/**
 * capture가 준 PNG data URL을 저장한다. iOS는 공유 창(사진에 저장), 그 밖은 바로 내려받는다.
 * 누름이 만료되면 공유 창이 막히므로 누름 처리 안에서 바로 불러야 하고, share까지는 기다리는 것 없이 간다.
 * 공유 창이 떠 있는 동안의 누름은 무시한다.
 */
export async function savePhoto(capture: () => string): Promise<void> {
  if (sharing) return;
  const file = photoFile(capture(), new Date());
  if (isIos() && navigator.canShare?.({ files: [file] })) {
    sharing = true;
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      // 사용자가 닫은 것은 실패가 아니다. 그 밖에는 내려받기로 넘어간다
      if ((e as Error).name === 'AbortError') return;
    } finally {
      sharing = false;
    }
  }
  download(file);
}

function photoFile(dataUrl: string, now: Date): File {
  const raw = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return new File([bytes], `박승마을-${day}-${time}.png`, { type: 'image/png' });
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), URL_KEEP_MS);
}
