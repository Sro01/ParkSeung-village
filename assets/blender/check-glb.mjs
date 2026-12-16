// glb 검사: node check-glb.mjs <glb> --clips a,b,c --max-kb N --max-tris N [--root 이름] [--nodes a,b]
// 클립 이름은 정확히 일치해야 하고(빠짐·남음 모두 실패), 노드 이름이 겹쳐도 실패한다. 어긋나면 종료 코드 1.
import { statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

function parseArgs(argv) {
  const [file, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const value = rest[i + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`인자 형식 오류: ${key ?? ''}`);
    }
    options[key.slice(2)] = value;
  }
  return { file, options };
}

const list = (text) => text.split(',').map((item) => item.trim()).filter(Boolean);

function triangleCount(document) {
  let total = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : primitive.getAttribute('POSITION').getCount();
      total += Math.floor(count / 3);
    }
  }
  return total;
}

function clipSeconds(animation) {
  let end = 0;
  for (const sampler of animation.listSamplers()) {
    const input = sampler.getInput();
    if (input && input.getCount() > 0) end = Math.max(end, input.getScalar(input.getCount() - 1));
  }
  return end;
}

async function main() {
  const { file, options } = parseArgs(process.argv.slice(2));
  if (!file) {
    throw new Error('사용법: node check-glb.mjs <glb> --clips a,b --max-kb N --max-tris N [--root 이름] [--nodes a,b]');
  }

  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const document = await io.read(file);
  const root = document.getRoot();
  const failures = [];

  const kb = statSync(file).size / 1024;
  if (options['max-kb'] !== undefined && kb > Number(options['max-kb'])) {
    failures.push(`파일 크기 ${kb.toFixed(1)}KB > ${options['max-kb']}KB`);
  }

  const tris = triangleCount(document);
  if (options['max-tris'] !== undefined && tris > Number(options['max-tris'])) {
    failures.push(`삼각형 ${tris} > ${options['max-tris']}`);
  }

  const clips = new Map(root.listAnimations().map((animation) => [animation.getName(), animation]));
  if (options.clips !== undefined) {
    const expected = list(options.clips);
    const missing = expected.filter((name) => !clips.has(name));
    const extra = [...clips.keys()].filter((name) => !expected.includes(name));
    if (missing.length > 0) failures.push(`없는 클립: ${missing.join(', ')}`);
    if (extra.length > 0) failures.push(`예상에 없는 클립: ${extra.join(', ')}`);
    for (const name of expected) {
      const animation = clips.get(name);
      if (animation && (animation.listChannels().length === 0 || clipSeconds(animation) <= 0)) {
        failures.push(`빈 클립: ${name}`);
      }
    }
  }

  const sceneRoots = root.listScenes().flatMap((scene) => scene.listChildren().map((node) => node.getName()));
  if (options.root !== undefined && !(sceneRoots.length === 1 && sceneRoots[0] === options.root)) {
    failures.push(`루트 노드가 ${options.root} 하나가 아님: [${sceneRoots.join(', ')}]`);
  }

  const allNames = root.listNodes().map((node) => node.getName());
  const nodeNames = new Set(allNames);
  const duplicated = [...nodeNames].filter((name) => allNames.indexOf(name) !== allNames.lastIndexOf(name));
  // three.js는 같은 이름의 노드를 뒤에 _1을 붙여 바꾸므로 이름으로 찾거나 애니메이션을 묶을 때 어긋난다
  if (duplicated.length > 0) failures.push(`이름이 겹치는 노드: ${duplicated.join(', ')}`);
  if (options.nodes !== undefined) {
    const missing = list(options.nodes).filter((name) => !nodeNames.has(name));
    if (missing.length > 0) failures.push(`없는 노드: ${missing.join(', ')}`);
  }

  const maxTexture = Math.max(0, ...root.listTextures().map((texture) => Math.max(...(texture.getSize() ?? [0, 0]))));
  console.log(`${file}`);
  console.log(`  크기 ${kb.toFixed(1)}KB, 삼각형 ${tris}, 노드 ${allNames.length}, 스킨 ${root.listSkins().length}, 텍스처 ${root.listTextures().length}(최대 ${maxTexture}px)`);
  console.log(`  루트 [${sceneRoots.join(', ')}], 확장 [${root.listExtensionsUsed().map((ext) => ext.extensionName).join(', ')}]`);
  if (clips.size > 0) {
    console.log(`  클립 ${clips.size}개: ${[...clips].map(([name, animation]) => `${name} ${clipSeconds(animation).toFixed(2)}s`).join(', ')}`);
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error(`  실패: ${failure}`);
    process.exit(1);
  }
  console.log('  통과');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
