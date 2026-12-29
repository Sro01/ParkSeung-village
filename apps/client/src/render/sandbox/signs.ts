import { CanvasTexture, SRGBColorSpace } from 'three';

/** 소품 glb에서 글자를 입히는 면 노드. 사진 면 billboard_photo는 따로 */
export const SIGN_FACE_NODES = [
  'billboard_caption',
  'gate_arch_sign',
  'sign_bugeo_face',
  'minigame_gate_sign',
  'clone_gate_sign',
  'sign_dong101_face',
  'deco_2_face',
  'apt_101_sign',
  'monument_face',
  'sign_parkseung_face',
] as const;
export type SignFaceNode = (typeof SIGN_FACE_NODES)[number];

export function isSignFaceNode(name: string): name is SignFaceNode {
  return (SIGN_FACE_NODES as readonly string[]).includes(name);
}

export const SIGN_FONT =
  "'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Malgun Gothic', sans-serif";
const SIGN_WEIGHT = 800;
const MAX_SIDE = 512;

export type SignBackground =
  { kind: 'solid'; color: string } | { kind: 'gradient'; from: string; to: string };

export interface SignSpec {
  /** 면의 가로:세로 */
  aspect: number;
  lines: readonly string[];
  background: SignBackground;
  color: string;
  stroke?: string;
  /** 테두리 색(면 안쪽에 그리는 액자 선) */
  border?: string;
  /** 글자를 넣을 영역(0~1, u는 보는 사람 오른쪽, v는 위쪽) */
  area?: { u0: number; u1: number; v0: number; v1: number };
  /** 한 글자씩 위→아래로 쓴다 */
  vertical?: boolean;
  sparkles?: boolean;
  /** 줄 높이 중 글자 크기 비율(기본 0.8). 숫자처럼 글자 몸이 낮은 글은 키운다 */
  fill?: number;
}

/** 면 노드마다 들어갈 글자·색. minigame_gate_sign만 입구마다 글자(게임 이름)를 받는다 */
export function signSpec(node: SignFaceNode, text?: string): SignSpec {
  switch (node) {
    case 'billboard_caption':
      return {
        aspect: 2.18,
        lines: ['이장님', '박씅질'],
        background: { kind: 'gradient', from: '#ff6fbf', to: '#8f4bff' },
        color: '#fff3b8',
        stroke: '#6a2aa8',
        area: { u0: 0.36, u1: 0.97, v0: 0.08, v1: 0.92 },
        sparkles: true,
      };
    case 'gate_arch_sign':
      return {
        aspect: 5.63,
        lines: ['박승마을'],
        background: { kind: 'solid', color: '#fff0c9' },
        color: '#6e3510',
        border: '#8a4a1c',
        area: { u0: 0.06, u1: 0.94, v0: 0.06, v1: 0.94 },
      };
    case 'sign_bugeo_face':
      return {
        aspect: 3,
        lines: ['북어 트릿 필수!'],
        background: { kind: 'solid', color: '#caa046' },
        color: '#4a2a0c',
        border: '#7a5418',
        area: { u0: 0.06, u1: 0.94, v0: 0.12, v1: 0.88 },
      };
    case 'minigame_gate_sign':
      return {
        aspect: 4.15,
        lines: [text ?? ''],
        background: { kind: 'gradient', from: '#ffd23f', to: '#ffb02e' },
        color: '#3a1d00',
        border: '#b06b00',
        area: { u0: 0.05, u1: 0.95, v0: 0.1, v1: 0.9 },
      };
    case 'clone_gate_sign':
      return {
        aspect: 4.15,
        lines: ['분신 씅질이'],
        background: { kind: 'gradient', from: '#1d2266', to: '#5a35b8' },
        color: '#d5fbff',
        stroke: '#1fa9cf',
        border: '#7df3ff',
        area: { u0: 0.05, u1: 0.95, v0: 0.1, v1: 0.9 },
      };
    case 'sign_dong101_face':
      return {
        aspect: 2.5,
        lines: ['101동 →'],
        background: { kind: 'solid', color: '#2c5aa0' },
        color: '#ffffff',
        area: { u0: 0.05, u1: 0.95, v0: 0.12, v1: 0.88 },
      };
    case 'sign_parkseung_face':
      return {
        aspect: 2.5,
        lines: ['← 박승마을'],
        background: { kind: 'solid', color: '#3a9a2c' },
        color: '#ffffff',
        area: { u0: 0.05, u1: 0.95, v0: 0.12, v1: 0.88 },
      };
    case 'deco_2_face':
      return {
        aspect: 7.4,
        lines: ['경축! 박승마을 발전'],
        background: { kind: 'solid', color: '#ff8fc0' },
        color: '#ffffff',
        stroke: '#c2367a',
        area: { u0: 0.04, u1: 0.96, v0: 0.08, v1: 0.92 },
      };
    case 'apt_101_sign':
      return {
        aspect: 5.76,
        lines: ['101'],
        background: { kind: 'solid', color: '#1f3d7a' },
        color: '#ffffff',
        area: { u0: 0.1, u1: 0.9, v0: 0.04, v1: 0.96 },
        fill: 1,
      };
    case 'monument_face':
      return {
        aspect: 0.36,
        lines: ['101동'],
        background: { kind: 'solid', color: '#4f535a' },
        color: '#f0dfa8',
        area: { u0: 0.08, u1: 0.92, v0: 0.06, v1: 0.94 },
        vertical: true,
      };
  }
}

export function canvasSizeFor(aspect: number): { width: number; height: number } {
  if (aspect >= 1) return { width: MAX_SIDE, height: Math.round(MAX_SIDE / aspect) };
  return { width: Math.round(MAX_SIDE * aspect), height: MAX_SIDE };
}

export interface SignPlan {
  width: number;
  height: number;
  background: SignBackground;
  border?: string;
  color: string;
  stroke?: string;
  /** 글자 가운데 좌표(px, 왼쪽 위 원점)와 글자 크기(px) */
  texts: { text: string; x: number; y: number; size: number }[];
  sparkles: { x: number; y: number; r: number }[];
}

/** (글자, 글자 크기 px) → 폭 px */
export type MeasureText = (text: string, size: number) => number;

// 반짝이 자리(캔버스 비율 좌표). 전광판 영상처럼 글자 둘레에 몇 개
const SPARKLES = [
  [0.42, 0.18, 0.035],
  [0.9, 0.14, 0.03],
  [0.95, 0.55, 0.025],
  [0.4, 0.82, 0.028],
  [0.66, 0.5, 0.02],
  [0.88, 0.86, 0.032],
] as const;

/** 무엇을 어디에 그릴지 계산한다(캔버스 없이 테스트할 수 있게 측정 함수를 받는다) */
export function planSign(spec: SignSpec, measure: MeasureText): SignPlan {
  const { width, height } = canvasSizeFor(spec.aspect);
  const a = spec.area ?? { u0: 0, u1: 1, v0: 0, v1: 1 };
  const x0 = a.u0 * width;
  const x1 = a.u1 * width;
  const y0 = (1 - a.v1) * height;
  const y1 = (1 - a.v0) * height;
  const aw = x1 - x0;
  const ah = y1 - y0;
  const cx = (x0 + x1) / 2;
  const texts: SignPlan['texts'] = [];

  if (spec.vertical) {
    const chars = Array.from(spec.lines.join(''));
    const cell = ah / Math.max(1, chars.length);
    const widest = Math.max(...chars.map((c) => measure(c, 100) / 100));
    const size = Math.min(cell * 0.86, (aw * 0.9) / widest);
    chars.forEach((text, i) => texts.push({ text, x: cx, y: y0 + cell * (i + 0.5), size }));
  } else {
    const n = Math.max(1, spec.lines.length);
    const lineH = ah / n;
    // 모든 줄을 같은 크기로: 가장 긴 줄이 영역 폭의 92%를 넘지 않게
    const widest = Math.max(...spec.lines.map((l) => measure(l, 100) / 100), 0.01);
    const size = Math.min(lineH * (spec.fill ?? 0.8), (aw * 0.92) / widest);
    spec.lines.forEach((text, i) => texts.push({ text, x: cx, y: y0 + lineH * (i + 0.5), size }));
  }

  const sparkles = spec.sparkles
    ? SPARKLES.map(([u, v, r]) => ({ x: u * width, y: v * height, r: r * height }))
    : [];
  return {
    width,
    height,
    background: spec.background,
    ...(spec.border ? { border: spec.border } : {}),
    color: spec.color,
    ...(spec.stroke ? { stroke: spec.stroke } : {}),
    texts,
    sparkles,
  };
}

const fontOf = (size: number) => `${SIGN_WEIGHT} ${Math.round(size)}px ${SIGN_FONT}`;

function paintSign(ctx: CanvasRenderingContext2D, plan: SignPlan): void {
  const { width: w, height: h } = plan;
  if (plan.background.kind === 'solid') {
    ctx.fillStyle = plan.background.color;
  } else {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, plan.background.from);
    g.addColorStop(1, plan.background.to);
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, w, h);
  if (plan.border) {
    const t = Math.max(3, Math.round(Math.min(w, h) * 0.06));
    ctx.strokeStyle = plan.border;
    ctx.lineWidth = t;
    ctx.strokeRect(t / 2, t / 2, w - t, h - t);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const s of plan.sparkles) {
    ctx.beginPath();
    ctx.moveTo(s.x, s.y - s.r);
    ctx.lineTo(s.x + s.r * 0.3, s.y);
    ctx.lineTo(s.x, s.y + s.r);
    ctx.lineTo(s.x - s.r * 0.3, s.y);
    ctx.closePath();
    ctx.moveTo(s.x - s.r, s.y);
    ctx.lineTo(s.x, s.y - s.r * 0.3);
    ctx.lineTo(s.x + s.r, s.y);
    ctx.lineTo(s.x, s.y + s.r * 0.3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const t of plan.texts) {
    ctx.font = fontOf(t.size);
    if (plan.stroke) {
      ctx.strokeStyle = plan.stroke;
      ctx.lineWidth = Math.max(2, t.size * 0.16);
      ctx.strokeText(t.text, t.x, t.y);
    }
    ctx.fillStyle = plan.color;
    ctx.fillText(t.text, t.x, t.y);
  }
}

/**
 * 글자 면 텍스처. glTF UV라서 flipY=false(캔버스 왼쪽 위 = 면의 왼쪽 위).
 * anisotropy는 비스듬히 보는 간판이 뭉개지지 않게.
 */
export function createSignTexture(spec: SignSpec, anisotropy: number): CanvasTexture {
  const texture = new CanvasTexture(drawSign(document.createElement('canvas'), spec));
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** createSignTexture가 만든 텍스처의 글자를 바꾼다. 캔버스 크기가 그대로이게 aspect는 같아야 한다 */
export function redrawSign(texture: CanvasTexture, spec: SignSpec): void {
  drawSign(texture.image as HTMLCanvasElement, spec);
  texture.needsUpdate = true;
}

function drawSign(canvas: HTMLCanvasElement, spec: SignSpec): HTMLCanvasElement {
  const ctx = canvas.getContext('2d');
  const measure: MeasureText = (text, size) => {
    if (!ctx) return Array.from(text).length * size;
    ctx.font = fontOf(size);
    return ctx.measureText(text).width;
  };
  const plan = planSign(spec, measure);
  canvas.width = plan.width;
  canvas.height = plan.height;
  if (ctx) paintSign(ctx, plan);
  return canvas;
}
