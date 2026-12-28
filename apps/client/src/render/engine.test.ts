// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createEngine } from './engine';
import { captureZoom } from './pipeline';

const gpu = vi.hoisted(() => ({
  lost: false,
  /** 브라우저가 내주는 버퍼의 긴 변 */
  bufferLimit: Infinity,
  log: [] as string[],
}));

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  WebGLRenderer: class {
    private ratio = 1;
    private readonly canvas: HTMLCanvasElement;
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.canvas = canvas;
    }
    getPixelRatio() {
      return this.ratio;
    }
    setPixelRatio(ratio: number) {
      this.ratio = ratio;
      this.setSize(844, 390);
    }
    setSize(width: number, height: number) {
      this.canvas.width = Math.floor(width * this.ratio);
      this.canvas.height = Math.floor(height * this.ratio);
    }
    getContext() {
      const canvas = this.canvas;
      return {
        MAX_VIEWPORT_DIMS: 'viewport',
        MAX_RENDERBUFFER_SIZE: 'buffer',
        getParameter: (name: string) => (name === 'viewport' ? [16384, 16384] : 16384),
        isContextLost: () => gpu.lost,
        get drawingBufferWidth() {
          return Math.min(canvas.width, gpu.bufferLimit);
        },
        get drawingBufferHeight() {
          return Math.min(canvas.height, gpu.bufferLimit);
        },
      };
    }
    dispose() {}
  },
}));
vi.mock('./pipeline', async () => {
  const captureZoom = { value: 1 };
  return {
    captureZoom,
    createPipeline: () => ({
      render: (_: unknown, __: unknown, dt: number) => {
        const c = document.querySelector('canvas')!;
        gpu.log.push(`${c.width}x${c.height} zoom ${captureZoom.value} dt ${dt}`);
      },
      setQuality: () => {},
      prepare: () => Promise.resolve(),
      dispose: () => {},
    }),
  };
});

let frame = (_now: number) => {};
const toDataUrl = vi.fn(() => 'data:image/png;base64,UE5H');

beforeEach(() => {
  gpu.lost = false;
  gpu.bufferLimit = Infinity;
  gpu.log = [];
  toDataUrl.mockClear();
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => ((frame = cb), 1));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(toDataUrl);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** 844×390, 화면 픽셀 비율 1 */
function open() {
  const box = document.body.appendChild(document.createElement('div'));
  Object.defineProperties(box, { clientWidth: { value: 844 }, clientHeight: { value: 390 } });
  const canvas = box.appendChild(document.createElement('canvas'));
  return { canvas, engine: createEngine(canvas) };
}

test('2배로 읽고 같은 자리에서 화면 크기로 되돌려 다시 그린다', () => {
  const { canvas, engine } = open();
  expect(engine.capture()).toBe('data:image/png;base64,UE5H');
  expect(gpu.log).toEqual(['1688x780 zoom 2 dt 0', '844x390 zoom 1 dt 0']);
  expect([canvas.width, canvas.height]).toEqual([844, 390]);
});

test('읽다가 실패해도 크기를 되돌리고, 큰 버퍼를 못 받으면 화면 크기로 찍는다', () => {
  const { canvas, engine } = open();
  toDataUrl.mockImplementationOnce(() => {
    throw new Error('메모리 부족');
  });
  expect(() => engine.capture()).toThrow('메모리 부족');
  expect([canvas.width, captureZoom.value]).toEqual([844, 1]);

  gpu.log = [];
  gpu.bufferLimit = 1200;
  engine.capture();
  expect(gpu.log).toEqual(['844x390 zoom 1 dt 0', '844x390 zoom 1 dt 0']);
});

test('컨텍스트가 끊겨 있으면 크기를 건드리지 않고 던진다', () => {
  const { engine } = open();
  gpu.lost = true;
  expect(() => engine.capture()).toThrow();
  expect(gpu.log).toEqual([]);
});

// [rAF가 주는 시각] 16ms 간격으로 돌다가 1300에 끝나는 촬영이 낀다
test.each([
  ['Chromium: 찍은 뒤 첫 프레임이 찍기 전 시각', [1033, 1316, 1332], [true, true, false]],
  ['WebKit: 첫 프레임이 실제 시각', [1316, 1332, 1348], [true, false, false]],
])('찍기에 걸친 프레임은 평소만큼만 흐른다 — %s', (_, after, held) => {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const { engine } = open();
  const seen: [number, boolean][] = [];
  engine.onFrame((dt) => seen.push([dt, engine.stalled]));
  engine.start();
  frame(1000);
  frame(1016);
  clock = 1300;
  engine.capture();
  after.forEach((now) => frame(now));
  expect(seen).toEqual([[0, false], [16, false], ...held.map((h) => [16, h])]);
  engine.dispose();
});
