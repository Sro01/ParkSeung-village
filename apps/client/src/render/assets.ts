import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { disposeObject, markShared, unmarkShared } from './dispose';

export type { GLTF };

const cache = new Map<string, Promise<GLTF>>();
let loader: GLTFLoader | null = null;

function getLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

/**
 * glb를 한 번만 받아 캐시한다(같은 URL 동시 요청도 한 번). 돌려받은 원본은 여럿이 같이 쓰므로
 * 씬에는 복제본을 넣는다: 스킨 메시는 SkeletonUtils.clone, 아니면 scene.clone(). 원본 자원은 공유 표시되어 있다.
 */
export function loadGltf(url: string): Promise<GLTF> {
  const hit = cache.get(url);
  if (hit) return hit;
  const pending = getLoader()
    .loadAsync(url)
    .then((gltf) => {
      markShared(gltf.scene);
      return gltf;
    });
  cache.set(url, pending);
  // 실패한 요청은 캐시에 남기지 않아 다음 호출이 다시 시도한다
  pending.catch(() => {
    if (cache.get(url) === pending) cache.delete(url);
  });
  return pending;
}

/** 캐시에서 빼고 원본 자원을 해제한다. 이 glb의 복제본을 모두 disposeObject한 뒤에 부른다. */
export async function unloadGltf(url: string): Promise<void> {
  const pending = cache.get(url);
  if (!pending) return;
  cache.delete(url);
  const gltf = await pending.catch(() => null);
  if (!gltf) return;
  unmarkShared(gltf.scene);
  disposeObject(gltf.scene);
}
