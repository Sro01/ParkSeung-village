#!/bin/sh
# 에셋 한 개를 처음부터 만든다: Blender 생성 → gltf-transform 압축(meshopt, 텍스처 webp ≤512px) → 검사.
#
#   assets-src/blender/export.sh <스크립트 이름> <나갈 glb> [check-glb.mjs 인자...]
#   예) assets-src/blender/export.sh seungjil apps/client/public/models/seungjil.glb \
#         --clips idle,walk --max-kb 600 --max-tris 6000 --root Seungjil
#
# 스크립트에 더 줄 인자는 BLENDER_ARGS 환경 변수로 넘긴다(예: BLENDER_ARGS="--variant female").
set -eu

if [ "$#" -lt 2 ]; then
  sed -n '2,8p' "$0"
  exit 2
fi

name=${1%.py}
out=$2
shift 2

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
tmp=$(mktemp -d /tmp/psv-export.XXXXXX)
trap 'rm -rf "$tmp"' EXIT

cd "$root"
mkdir -p "$(dirname "$out")"

# shellcheck disable=SC2086
blender -b --python-exit-code 1 -P "$here/$name.py" -- \
  --out "$tmp/raw.glb" --renders "$here/renders" ${BLENDER_ARGS:-}

# simplify·palette·flatten·join·prune은 끈다: 저폴리 형태, 재질, 노드 이름·빈 노드를 그대로 지킨다
pnpm exec gltf-transform optimize "$tmp/raw.glb" "$out" \
  --compress meshopt --texture-compress webp --texture-size 512 \
  --simplify false --palette false --flatten false --join false --instance false --prune false

node "$here/check-glb.mjs" "$out" "$@"
