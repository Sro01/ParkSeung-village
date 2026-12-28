import {
  DepthTexture,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  RedFormat,
  UnsignedShortType,
  WebGLRenderTarget,
  type Texture,
} from 'three';
import { markShared } from '../dispose';
import { MAX_LAMPS } from './mood';
import { createNoiseTexture } from './noise';

/** 맵 전체를 한 번 굽는 지도와, 카메라 둘레의 움직이는 것만 매 프레임 그리는 지도 */
export const STATIC_TEXELS = 2048;
export const DYNAMIC_TEXELS = 1024;

function shadowTarget(size: number): WebGLRenderTarget {
  const depth = new DepthTexture(size, size, UnsignedShortType);
  // 비교 필터를 켜면 한 번 읽을 때 GPU가 이웃 네 칸을 섞어 준다
  depth.compareFunction = LessEqualCompare;
  depth.minFilter = depth.magFilter = LinearFilter;
  // 색은 쓰지 않는다. WebGL이 색 버퍼를 요구해서 가장 작은 형식을 붙인다
  return new WebGLRenderTarget(size, size, {
    depthTexture: depth,
    format: RedFormat,
    generateMipmaps: false,
  });
}

export const staticTarget = shadowTarget(STATIC_TEXELS);
export const dynamicTarget = shadowTarget(DYNAMIC_TEXELS);
export const noise = createNoiseTexture();

const staticDepth = staticTarget.depthTexture as Texture;
const dynamicDepth = dynamicTarget.depthTexture as Texture;

/**
 * three는 재질을 준비할 때 유니폼을 복제하지만 Float32Array는 참조를 그대로 넘긴다.
 * 그래서 이 배열들을 고치면 모든 재질에 한꺼번에 반영된다. 텍스처는 복제해도 자기 자신이 나오게 한다
 */
for (const t of [staticDepth, dynamicDepth, noise]) t.clone = () => t;
markShared(staticDepth, dynamicDepth, noise);

const f32 = (n: number) => new Float32Array(n);

export const values = {
  /** 월드 → 그림자 지도 */
  staticMatrix: f32(16),
  dynamicMatrix: f32(16),
  /** x,y = 정적 지도 한 칸(uv), z,w = 동적 지도 한 칸. 0이면 그 지도를 읽지 않는다 */
  texel: f32(4),
  /** x = 정적, y = 동적 지도에서 면을 띄우는 거리(m), z = 거르는 단계(0 low, 1 mid, 2 high) */
  shadow: f32(4),
  sunDir: f32(3),
  sunColor: f32(3),
  sky: f32(3),
  bounce: f32(3),
  /** 뷰 공간의 테두리 빛 방향 */
  rimDir: f32(3),
  rim: f32(3),
  fill: f32(3),
  fur: f32(3),
  /** xyz = 주민 채움빛, w = 나뭇잎을 뚫는 햇빛 */
  people: f32(4),
  /** 네 등씩 묶어 x 넷, y 넷, z 넷, 1/반지름² 넷 */
  lampAt: f32(MAX_LAMPS * 4),
  lampColor: f32(MAX_LAMPS * 3),
  /** x = 켜진 점광원 수, y = 노출, z = 채도, w = 누르기 시작하는 밝기 */
  grade: f32(4),
  /** x = 초, y = 바람(m), z = 눈 반짝임, w = 빛나는 면의 밝기 */
  world: f32(4),
  /** x = 전구가 숨쉬는 밝기 폭, y = 번짐을 그리는 거리(m) */
  pulse: f32(2),
  /** x = 빛 번짐, y = 구름, z = 별, w = 광원 쪽 지평선 세기 */
  air: f32(4),
  zenith: f32(3),
  horizon: f32(3),
  airGlow: f32(3),
  cloud: f32(3),
  /** xyz = 해·달 색, w = 각반지름 */
  disc: f32(4),
};

export const psvUniforms = {
  psvStaticMap: { value: staticDepth },
  psvDynamicMap: { value: dynamicDepth },
  psvNoise: { value: noise as Texture },
  psvStaticMatrix: { value: values.staticMatrix },
  psvDynamicMatrix: { value: values.dynamicMatrix },
  psvTexel: { value: values.texel },
  psvShadowP: { value: values.shadow },
  psvSunDir: { value: values.sunDir },
  psvSunColor: { value: values.sunColor },
  psvSky: { value: values.sky },
  psvBounce: { value: values.bounce },
  psvRimDir: { value: values.rimDir },
  psvRim: { value: values.rim },
  psvFill: { value: values.fill },
  psvPeople: { value: values.people },
  psvFur: { value: values.fur },
  psvLampAt: { value: values.lampAt },
  psvLampColor: { value: values.lampColor },
  psvGrade: { value: values.grade },
  psvWorld: { value: values.world },
  psvPulse: { value: values.pulse },
  psvAir: { value: values.air },
  psvZenith: { value: values.zenith },
  psvHorizon: { value: values.horizon },
  psvAirGlow: { value: values.airGlow },
  psvCloud: { value: values.cloud },
  psvDisc: { value: values.disc },
};

/** 사진을 찍는 동안의 (사진 화소 / 화면 화소). 화소 수로 크기를 정하는 셰이더가 쓴다 */
export const captureZoom = { value: 1 };

const m = new Matrix4();
export function writeMatrix(out: Float32Array, matrix: Matrix4): void {
  out.set(m.copy(matrix).elements);
}
