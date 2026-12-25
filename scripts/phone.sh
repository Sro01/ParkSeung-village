#!/bin/sh
# 배포하지 않고 같은 와이파이의 폰에서 배포용 빌드를 연다(맥 전용). 개발 서버와 포트·DB가 겹치지 않는다
set -e
ip=$(ipconfig getifaddr en0 || ipconfig getifaddr en1)
VITE_SERVER_URL="http://$ip:2568" pnpm --filter @psv/client exec vite build --outDir node_modules/.phone --logLevel warn
trap 'trap - EXIT; kill 0' EXIT INT TERM
PORT=2568 DB_PATH=./data/phone.sqlite pnpm --filter @psv/server exec tsx src/index.ts &
echo "폰에서 열 주소: http://$ip:4174/?measure  (끄기: Ctrl+C)"
pnpm --filter @psv/client exec vite preview --outDir node_modules/.phone --host --port 4174 --strictPort
