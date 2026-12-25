import { Bone, Skeleton, SkinnedMesh, type Object3D } from 'three';
import { loadGltf, unloadGltf } from '../assets';

/** 씅질이가 입는 옷: 씅질이와 뼈 이름이 같은 스킨 메시만 든 glb */
export const CAT_COSTUMES = {
  santa: '/models/seungjil-santa.glb',
} as const;
export type CatCostume = keyof typeof CAT_COSTUMES;

export interface LoadedCostume {
  /** 씅질이 몸(복제본)의 뼈에 옷을 묶는다. 몸의 클립을 그대로 따라 움직인다 */
  wear(body: Object3D): void;
  /** 옷을 입힌 몸을 해제한 뒤에 부른다 */
  unload(): void;
}

/** 옷을 못 받으면 null(씅질이는 옷 없이 나온다) */
export async function loadCostume(costume: CatCostume): Promise<LoadedCostume | null> {
  const url = CAT_COSTUMES[costume];
  const gltf = await loadGltf(url).catch(() => null);
  if (!gltf) return null;
  return {
    wear(body) {
      const parts: SkinnedMesh[] = [];
      gltf.scene.traverse((o) => {
        if (o instanceof SkinnedMesh) parts.push(o);
      });
      const bones = new Map<string, Bone>();
      body.traverse((o) => {
        if (o instanceof Bone) bones.set(o.name, o);
      });
      for (const part of parts) {
        const { geometry, material, skeleton } = part;
        const worn = new SkinnedMesh(geometry, material);
        worn.name = part.name;
        // 역행렬은 옷 것을 쓴다: 압축하며 꼭짓점 좌표가 몸과 다른 배율로 바뀌어 있다
        worn.bind(
          new Skeleton(
            skeleton.bones.map((b) => bones.get(b.name) ?? b),
            skeleton.boneInverses,
          ),
          part.bindMatrix,
        );
        body.add(worn);
      }
    },
    unload: () => void unloadGltf(url),
  };
}
