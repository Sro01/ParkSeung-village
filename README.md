# 박승마을

검은 고양이 **박씅질 이장**(애칭 씅질이)이 다스리는 마을을 배경으로 한 웹 게임.
친구들과 같은 마을을 돌아다니며 씅질이를 모시고, 미니게임 기록으로 겨룬다.

> 이 마을에서는 이장님을 만나면 북어 트릿을 꼭 드려야 한다.
> 드린 다음엔 궁디팡팡도 해 드려야 한다.
> 안 드리면… 이장님이 울면서 따라온다.

## 주요 기능

- **샌드박스 (멀티플레이)**: 박승마을을 돌아다니며 다른 주민과 이모티콘·문구를 주고받는다. 친구 마을(마을 코드)에서는 자유 채팅. 마을마다 씅질이는 단 한 마리.
- **씅질이 친밀도**: 낯선 주민 → 츄르 셔틀 → 북어 셔틀 → 캔따개 → 등 긁개 → 정수리 긁개 → 집사. 단계마다 산책, 안기 같은 상호작용이 열린다.
- **미니게임 (싱글, 랭킹)**: 366일 도망, 궁디팡팡 챌린지, 씅질이 찾기. 전체·친구 랭킹.
- **마을 발전도와 반전**: 친구 마을에서 미니게임을 할수록 마을이 꾸며지고, 다 채우면 "사실 마을도 아님" — 101동 앞마당이 열린다.
- **자국 도감·옷장**: 맨살을 보이면 씅질이가 마르지엘라 자국을 새겨 준다.

폰 가로 화면 우선, PC 브라우저 지원. iPhone은 Safari에서 "홈 화면에 추가"로 실행하면 주소창 없이 전체화면으로 즐길 수 있다.

## 기술 구성

| 영역       | 기술                                                       | 배포    |
| ---------- | ---------------------------------------------------------- | ------- |
| 클라이언트 | Vite, React, TypeScript, Tailwind CSS, shadcn/ui, Three.js | Vercel  |
| 서버       | Node.js, Colyseus, SQLite                                  | Railway |
| 3D 에셋    | Blender → glTF(.glb)                                       | —       |

## 저장소 구조

```
apps/client      웹 클라이언트 (UI, 렌더링, 입력)
apps/server      실시간 서버 (방, 씅질이, 랭킹, 저장)
packages/shared  클라이언트·서버 공용 타입과 데이터 정의
packages/game-core  렌더링·네트워크와 무관한 게임 규칙
```

## 현재 상태

샌드박스(이동·채팅·씅질이·친밀도·옷장·자국 도감)와 미니게임 세 종이 로컬에서 동작한다. 아직 배포하지 않았고, 실기기(iPhone·Android) 확인도 하지 않았다.

## 필요한 것

- Node 24, pnpm 12
- 설치: `pnpm install`
- e2e용 브라우저: `pnpm --filter @psv/client exec playwright install chromium webkit`

## 로컬 실행

```sh
pnpm dev   # 서버(2567)와 클라이언트(vite)를 함께 띄운다
```

따로 띄우려면 `pnpm --filter @psv/server dev`, `pnpm --filter @psv/client dev`. 클라이언트는 vite 기본 포트 5173에 뜨고, 이미 쓰고 있으면 다음 포트로 옮기므로 터미널에 찍힌 주소를 쓴다. 이 프로젝트의 vite는 같은 저장소에서 두 번째로 띄우면 "Found another Vite dev process"로 거부한다.

### 폰에서 접속

같은 와이파이에서 `http://<맥 IP>:<클라이언트 포트>`로 연다. 맥 IP는 `ipconfig getifaddr en0`. 클라이언트는 `VITE_SERVER_URL`이 없으면 서버 주소를 `http://<접속한 호스트>:2567`로 잡으므로(`apps/client/src/net/api.ts`) 따로 설정하지 않아도 된다. 다만 http라서 iOS "홈 화면에 추가" 전체화면과 일부 브라우저 API는 https로 배포한 뒤에 확인해야 한다.

### 개발용 주소 옵션

| 옵션             | 효과                                   |
| ---------------- | -------------------------------------- |
| `?debug`         | FPS·드로우콜 오버레이                  |
| `?mute=1`        | 소리 전부 끔                           |
| `?minigame=<id>` | 미니게임으로 바로 진입(개발 서버 전용) |

## 환경 변수

| 이름                | 대상                | 기본값                      | 설명                                                                                                                                                                                                                                    |
| ------------------- | ------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`              | 서버                | 2567                        | 서버 포트                                                                                                                                                                                                                               |
| `DB_PATH`           | 서버                | `./data/psv.sqlite`         | SQLite 파일 경로                                                                                                                                                                                                                        |
| `CORS_ORIGIN`       | 서버                | 비어 있음(모두 허용)        | 허용할 출처, 쉼표로 여러 개                                                                                                                                                                                                             |
| `TRUST_PROXY`       | 서버                | 꺼짐                        | `1`이면 프록시가 넣는 X-Real-IP를 방문자 주소로 믿는다. Railway 같은 프록시 뒤에서는 반드시 1. 안 켜면 모든 방문자가 같은 주소로 세어져 마을 코드 입력 제한이 한꺼번에 걸린다. 프록시 없이 직접 노출할 때는 켜지 않는다(주소 위조 가능) |
| `XMAS_ENDS_AT`      | 서버                | `2027-01-01T00:00:00+09:00` | 크리스마스 이벤트가 끝나는 시각. 시간대가 있는 ISO 형식만 받는다                                                                                                                                                                        |
| `VITE_SERVER_URL`   | 클라이언트(빌드 시) | `http://<호스트>:2567`      | 서버 주소                                                                                                                                                                                                                               |
| `VITE_MUTE`         | 클라이언트(빌드 시) | 없음                        | `1`이면 소리를 아예 내지 않는다                                                                                                                                                                                                         |
| `VITE_XMAS_ENDS_AT` | 클라이언트(빌드 시) | `2027-01-01T00:00:00+09:00` | 크리스마스 입구와 안내를 숨기는 시각. `XMAS_ENDS_AT`과 같은 값으로 맞춘다                                                                                                                                                               |

이벤트 종료일을 바꾸면 로비 카드의 "12월 31일까지" 문구(`apps/client/src/ui/screens/Lobby.tsx`)도 같이 고친다.

## 검사 명령

```sh
pnpm test        # 단위 테스트
pnpm typecheck
pnpm lint
pnpm --filter @psv/client e2e   # 서버도 함께 뜬다. 포트는 E2E_PORT(5180)·E2E_SERVER_PORT(2571)
pnpm build && pnpm budget       # = node scripts/check-budget.mjs, 초과하면 종료 코드 1
```

`pnpm budget`은 `apps/client/dist`를 읽는다. 초기 JS gzip ≤ 400KB(`index.html`이 부르는 스크립트와 정적 import), 첫 샌드박스 입장에 필요한 3D 에셋 ≤ 5MB. 무엇을 초기로 세는지는 스크립트 위쪽 목록에 있다.

### 서버 부하 측정

서버를 번들로 띄우고(`pnpm --filter @psv/server build` 후 `PORT=2580 DB_PATH=/tmp/psv-load/load.sqlite node apps/server/dist/index.js`) 봇을 돌린다. 공용 패키지가 TS 소스라서 `tsx`로 실행한다.

```sh
pnpm --filter @psv/server exec tsx scripts/load.mjs --url ws://localhost:2580 --bots 20 --seconds 300 --pid <서버 PID>
```

봇은 공개 채널에서 통행 가능한 칸만 걸으며(`move` 10Hz, 걷기 속도의 80%) 문구·이모티콘을 보낸다. 끝나면 받은 패치·거부(`position`)·끊김 수를 찍고, `--pid`를 주면 10초마다 서버 RSS·CPU를 표본으로 뜬다.

## 3D 에셋 재생성

Blender 5.2가 필요하다. 원본 사진·소리는 저장소에 없다(`assets/`는 git 제외). 가공본은 `apps/client/public/`에 커밋되어 있어 평소에는 다시 만들 필요가 없다.

```sh
# <스크립트 이름> <나갈 glb> [검사 인자]. 인자 예시는 assets/blender/export.sh 머리말 참고
assets/blender/export.sh seungjil apps/client/public/models/seungjil.glb
BLENDER_ARGS="--variant female" assets/blender/export.sh resident apps/client/public/models/resident-female.glb
```

위 명령은 `export.sh` 머리말과 공용 목록을 보고 적었고, 이번에 직접 실행해 보지는 않았다(검사 인자는 에셋마다 다르다).

## 배포

아직 배포하지 않았다. 클라이언트는 Vercel, 서버는 Railway(볼륨에 SQLite)로 올릴 예정이며 승인 뒤에 진행한다. 배포할 때 필요한 설정은 다음과 같다.

- 서버: `CORS_ORIGIN`에 Vercel 주소, `TRUST_PROXY=1`, `DB_PATH`를 볼륨 경로로
- 클라이언트: `VITE_SERVER_URL`에 서버 주소

## 측정 기록

2026-12-16, 이 Mac(Darwin 25.6, 개발 중 다른 프로세스와 함께 돌림), 서버는 `node apps/server/dist/index.js` 번들.

| 항목         | 조건                                              | 측정                                                 | 예산    |
| ------------ | ------------------------------------------------- | ---------------------------------------------------- | ------- |
| 서버 RSS     | 봇 20명 공개 채널 5분(`move` 10Hz, 문구·이모티콘) | 시작 99MB, 최대 122MB, 끝 88MB                       | ≤ 200MB |
| 서버 CPU     | 같은 조건, 10초 표본                              | 평균 2.1%, 최대 4.8%                                 | —       |
| 부하 결과    | 같은 조건                                         | 상태 패치 68,640회, 이동 거부 0, 끊김 0, 입장 실패 0 | —       |
| 초기 JS gzip | `pnpm build` 직후, `index.html`이 부르는 청크     | 174.9KB                                              | ≤ 400KB |
| 전체 JS gzip | 지연 청크 포함 14개                               | 432.7KB                                              | 참고    |
| 초기 3D 에셋 | 씅질이·주민 2종·마을 소품·전광판                  | 748.9KB                                              | ≤ 5MB   |

전체 JS(three.js를 담은 `stage` 청크 등 지연 청크 포함)는 400KB를 넘지만, 예산은 첫 화면에 필요한 초기 청크 기준이다. 샌드박스에 들어갈 때까지 지연 청크가 모두 내려오면 합계로 보면 된다.

## 아직 확인하지 못한 것

- 실기기(iPhone·Android) 프레임 레이트와 발열. 위 측정은 모두 서버·번들 크기이며 폰 fps는 재지 않았다.
- https 배포 환경에서의 홈 화면 전체화면·BGM 재생.
- 1주 운영 비용(Railway 사용량).
- 20명을 넘는 동시 접속과 방 여러 개의 부하(봇은 방 하나에 20명).

## 기여

커밋 규칙은 [docs/commit-convention.md](docs/commit-convention.md)를 따른다.
