import { Matrix4, Vector3, type Box3, type OrthographicCamera } from 'three';

const DEPTH_PAD = 1;

const right = new Vector3();
const up = new Vector3();
const back = new Vector3();
const p = new Vector3();
const mid = new Vector3();

/** 광원에서 보는 직각 축 */
function basis(sun: Vector3): void {
  back.copy(sun).normalize();
  // 머리 위의 광원에서도 축이 정해지게 한다
  if (Math.abs(back.y) > 0.999) right.set(1, 0, 0);
  else right.set(0, 1, 0).cross(back).normalize();
  up.crossVectors(back, right);
}

function place(camera: OrthographicCamera, center: Vector3): void {
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  camera.matrix.makeBasis(right, up, back).setPosition(center);
  camera.matrixWorld.copy(camera.matrix);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
}

/**
 * 상자 전체가 꼭 들어가게 광원 카메라를 맞춘다. 광원 방향으로 바닥(y=0)에 비춘 x·z를 그대로 지도의
 * 가로·세로로 쓰는 비스듬한 투영이라, 축에 나란한 처마의 그림자 끝이 지도 칸과도 나란해 톱니가 생기지 않는다.
 * 광원은 지평선 위에 있어야 한다
 */
export function fitToBox(camera: OrthographicCamera, sun: Vector3, box: Box3): void {
  back.copy(sun).normalize();
  right.set(1, -back.x / back.y, 0);
  up.set(0, back.z / back.y, -1);
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < 8; i++) {
    p.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    p.set(p.dot(right), p.dot(up), p.dot(back));
    min.min(p);
    max.max(p);
  }
  const w = (max.x - min.x) / 2 + 0.5;
  const h = (max.y - min.y) / 2 + 0.5;
  camera.left = -w;
  camera.right = w;
  camera.bottom = -h;
  camera.top = h;
  camera.near = 0;
  camera.far = max.z - min.z + DEPTH_PAD * 2;
  camera.updateProjectionMatrix();
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  // 축이 서로 직각이 아니라 자리·회전으로 나타낼 수 없으므로 역행렬 쪽을 바로 쓴다
  camera.matrixWorldInverse
    .makeBasis(right, up, back)
    .transpose()
    .setPosition(-(min.x + max.x) / 2, -(min.y + max.y) / 2, -max.z - DEPTH_PAD);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
}

/**
 * focus 둘레 size(m) 정사각형을 덮게 맞춘다. 중심을 지도 한 칸 단위로만 옮겨서,
 * 걸어도 가만히 있는 것의 그림자 가장자리가 떨리지 않는다
 */
export function fitAround(
  camera: OrthographicCamera,
  sun: Vector3,
  focus: Vector3,
  size: number,
  texels: number,
  depth: number,
): void {
  basis(sun);
  const cell = size / texels;
  const x = Math.round(focus.dot(right) / cell) * cell;
  const y = Math.round(focus.dot(up) / cell) * cell;
  mid
    .set(0, 0, 0)
    .addScaledVector(right, x)
    .addScaledVector(up, y)
    .addScaledVector(back, focus.dot(back) + depth / 2);
  camera.left = camera.bottom = -size / 2;
  camera.right = camera.top = size / 2;
  camera.near = 0;
  camera.far = depth;
  camera.updateProjectionMatrix();
  place(camera, mid);
}

/**
 * 덮는 넓이의 모양에 맞춘 지도 크기. 칸 수는 그대로 두고 긴 쪽에 더 나눠 준다.
 * 긴 마을(박승마을)을 정사각형에 담으면 긴 쪽 칸만 세 배 커서 처마 그림자가 톱니처럼 보인다
 */
export function mapShape(width: number, height: number, texels: number): [number, number] {
  if (width > height * 2) return [texels * 2, texels / 2];
  if (height > width * 2) return [texels / 2, texels * 2];
  return [texels, texels];
}

const TO_UV = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** 월드 좌표 → 그림자 지도 좌표(0~1)와 깊이 */
export function shadowMatrix(camera: OrthographicCamera, out: Matrix4): Matrix4 {
  return out.copy(TO_UV).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
}

/** 카메라가 보고 있는 바닥 둘레. 하늘을 보거나 멀리 보면 reach(m) 앞을 쓴다 */
export function groundFocus(eye: Vector3, look: Vector3, reach: number, out: Vector3): Vector3 {
  const down = -look.y;
  const t = down > 1e-3 ? Math.min(eye.y / down, reach) : reach;
  return out.copy(eye).addScaledVector(look, Math.max(t, 0));
}
