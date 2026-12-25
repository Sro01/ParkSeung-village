import type { Engine } from './engine';

const REFRESH_MS = 333;

interface MemoryInfo {
  usedJSHeapSize: number;
}

function heapMb(): string {
  // performance.memory는 크로뮴 계열에만 있다
  const memory = (performance as Performance & { memory?: MemoryInfo }).memory;
  return memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(1)}MB` : '-';
}

/** 주소에 ?debug가 있을 때만 왼쪽 위에 FPS·드로우콜·삼각형·자원 수·JS 메모리를 띄운다. 반환값은 해제 함수. */
export function installDebugOverlay(
  engine: Engine,
  parent: HTMLElement = document.body,
): () => void {
  if (!new URLSearchParams(window.location.search).has('debug')) return () => {};

  const box = document.createElement('pre');
  box.setAttribute('aria-hidden', 'true');
  Object.assign(box.style, {
    position: 'fixed',
    left: 'calc(var(--safe-left, 0px) + 4px)',
    top: 'calc(var(--safe-top, 0px) + 4px)',
    margin: '0',
    padding: '4px 6px',
    font: '11px/1.3 ui-monospace, monospace',
    color: '#fff',
    background: 'rgb(0 0 0 / 0.6)',
    borderRadius: '6px',
    pointerEvents: 'none',
    zIndex: '9999',
    whiteSpace: 'pre',
  } satisfies Partial<CSSStyleDeclaration>);
  parent.appendChild(box);

  let frames = 0;
  let elapsed = 0;
  const off = engine.onFrame((dtMs) => {
    frames += 1;
    elapsed += dtMs;
    if (elapsed < REFRESH_MS) return;
    const { render, memory } = engine.renderer.info;
    box.textContent =
      `FPS ${((frames * 1000) / elapsed).toFixed(0)}  ${engine.quality} x${engine.renderer.getPixelRatio()}\n` +
      `draw ${render.calls}  tri ${render.triangles}\n` +
      `geo ${memory.geometries}  tex ${memory.textures}\n` +
      `heap ${heapMb()}`;
    frames = 0;
    elapsed = 0;
  });

  return () => {
    off();
    box.remove();
  };
}
