import type { Engine } from './engine';

const REFRESH_MS = 500;
/** 이보다 긴 틈은 느린 프레임이 아니라 잠깐 멈춘 것(로딩, 가려진 창)으로 본다 */
const PAUSE_MS = 1000;

/** 화면이 실제로 바뀐 간격으로 fps를 센다. 0.5초마다 새 값을, 그 사이에는 null을 준다 */
export function createFpsCounter(): (now: number, resumed: boolean) => number | null {
  let from = 0;
  let last = 0;
  let frames = 0;
  return (now, resumed) => {
    const paused = resumed || now - last > PAUSE_MS;
    last = now;
    if (paused) {
      from = now;
      frames = 0;
      return null;
    }
    frames += 1;
    if (now - from < REFRESH_MS) return null;
    const fps = Math.round((frames * 1000) / (now - from));
    from = now;
    frames = 0;
    return fps;
  };
}

/** el에 "60 FPS"를 쓴다. 3D가 멈추면(로비 등) 글자를 지운다. 반환값은 해제 함수 */
export function showFps(engine: Engine, el: HTMLElement): () => void {
  const count = createFpsCounter();
  let shown = '';
  let idle: ReturnType<typeof setTimeout> | undefined;
  const write = (text: string) => {
    if (text === shown) return;
    shown = text;
    el.textContent = text;
  };
  const clear = () => write('');
  const off = engine.onFrame((dtMs) => {
    // 엔진은 멈췄다 다시 도는 첫 프레임에만 0을 준다
    const fps = count(performance.now(), dtMs === 0);
    if (fps === null) return;
    write(`${fps} FPS`);
    clearTimeout(idle);
    idle = setTimeout(clear, PAUSE_MS);
  });
  return () => {
    off();
    clearTimeout(idle);
    clear();
  };
}
