import type { Gender, Outfit } from '@psv/shared';
import { CircleGeometry, Color, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { createBlobShadow, createDefaultLights } from '@/render/engine';
import { createResidentView } from '@/render/sandbox/avatars';
import { getStage } from '@/render/stage';

export interface WardrobePreview {
  setOutfit(outfit: Outfit): void;
  /** 미리보기를 내리고 아래 뷰(샌드박스 등)로 복귀한다. 두 번 불러도 안전 */
  close(): void;
}

const FOV = 30;
const DISTANCE = 4.6;
// 화면 왼쪽(오른쪽 반은 옷장 패널)에 서는 자리: 가로 반폭의 이 비율만큼 왼쪽
const OFFSET_RATIO = -0.5;
// 한 바퀴에 약 12초
const TURN_RAD_PER_MS = 0.0005;

/**
 * 무대 맨 위에 내 캐릭터 혼자 천천히 도는 작은 씬을 올린다. 닫으면 씬을 해제하고 아래 뷰로 돌아간다.
 * three를 끌고 오므로 옷장 화면은 이 모듈을 동적 import로만 부른다.
 */
export async function openWardrobePreview(
  gender: Gender,
  outfit: Outfit,
): Promise<WardrobePreview> {
  const [stage, me] = await Promise.all([getStage(), createResidentView(gender, outfit)]);

  const scene = new Scene();
  scene.background = new Color(0x8fd3ff);
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 50);
  camera.position.set(0, 1.25, DISTANCE);
  camera.lookAt(0, 0.85, 0);

  const floor = new Mesh(
    new CircleGeometry(1.1, 32).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: 0x6cc24a }),
  );
  scene.add(createDefaultLights(), floor, me.root);
  me.root.add(createBlobShadow(0.5));

  const leaveView = stage.pushView(scene, camera);
  const place = () => {
    const halfWidth = Math.tan((FOV * Math.PI) / 360) * DISTANCE * camera.aspect;
    me.root.position.x = floor.position.x = OFFSET_RATIO * halfWidth;
  };
  place();
  const offFrame = stage.onFrame((dt) => {
    me.root.rotation.y += dt * TURN_RAD_PER_MS;
    place();
    me.update(dt);
  });

  let closed = false;
  return {
    setOutfit: (next) => me.setOutfit(next),
    close() {
      if (closed) return;
      closed = true;
      offFrame();
      me.dispose();
      leaveView();
    },
  };
}
