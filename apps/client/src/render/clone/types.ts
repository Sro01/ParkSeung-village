import type { CloneAct, CloneCatView, CloneServerMessages } from '@psv/shared';
import type { Camera, Object3D } from 'three';
import type { CloneRoomHandle } from '@/net/cloneRoom';

/** 화면의 씅질이 전부(cats.ts의 `createCloneCats`) */
export interface CloneCats {
  readonly root: Object3D;
  /**
   * 매 프레임: 지금 있는 씅질이 전부의 자리와 동작. 처음 보는 id는 만들고 빠진 id는 바로 지운다.
   * 동작 재생과 홀로그램 꺼짐(hiss·fade·reveal)은 action이 바뀐 것을 보고 스스로 한다.
   * 배열과 객체는 다음 프레임에 다시 쓰이므로 들고 있지 않는다.
   * camera 화면에 몸도 그림자도 들어오지 않는 씅질이는 그리지 않는다. 이번 프레임의 자리로 카메라를 옮긴 뒤에 부른다
   */
  update(cats: readonly Readonly<CloneCatView>[], dtMs: number, camera: Camera): void;
  /** 그 씅질이의 홀로그램 안에서 주민이 보이게 한다. action이 reveal로 바뀌기 전이나 뒤 어느 쪽에 불려도 된다 */
  reveal(resident: CloneServerMessages['reveal']): void;
  dispose(): void;
}
/** capacity = 한 번에 그릴 수 있는 가장 많은 수 */
export type CreateCloneCats = (capacity: number) => Promise<CloneCats>;

/** 카메라가 보는 것. me = 내 씅질이, cat = 남은 사람의 씅질이, free = 자유시점 */
export type CloneCamera = { kind: 'me' } | { kind: 'cat'; cat: string } | { kind: 'free' };

/** HUD가 알아야 할 내 씅질이의 상태. 화면에서 먼저 움직인 것(예측)을 따른다 */
export interface CloneHudStatus {
  /** 버튼을 받는다: 시작했고, 남아 있고, 굳지 않았다 */
  canAct: boolean;
  /** 닿는 그릇 번호. 있으면 먹기 버튼을 띄운다 */
  bowl: number | null;
  camera: CloneCamera;
}

/** 씬이 저장소·화면에 알리는 통로. 렌더 레이어는 저장소를 직접 가져오지 않는다 */
export interface CloneSceneHooks {
  /** 대화상자가 닫혀 있어 이동·시점 입력을 받는다(매 프레임 읽는다) */
  isActive(): boolean;
  /** 내용이 바뀔 때만 불린다 */
  setStatus(status: CloneHudStatus): void;
  /** 냥펀치를 다시 할 수 있기까지 남은 비율(1 → 0). 매 프레임 */
  drawPunchWait(ratio: number): void;
  /** 알림이 떠 있는 그릇 번호들(매 프레임 읽는다) */
  noticedBowls(): readonly number[];
  /** 알림이 떠 있는 그릇이 지금 화면에서 어느 쪽인지(`screenWay`). 매 프레임 */
  drawBowlWay(bowl: number, way: number): void;
  loadCameraDistance(): number;
  saveCameraDistance(distance: number): void;
}

/** 한 판의 장면(scene.ts의 `createCloneScene`). 판이 시작할 때 만들고 대기실로 돌아가면 해제한다 */
export interface CloneScene {
  /** 버튼이나 키 한 번. 할 수 없는 때면 아무 일도 하지 않는다 */
  act(act: CloneAct): void;
  setRun(on: boolean): void;
  /** 탈락했거나 구경 중일 때만: 다음 씅질이로(정체를 모르는 구경꾼은 아무 씅질이나 차례로) */
  watchNext(): void;
  /** 탈락했거나 구경 중일 때만: 자유시점으로 */
  watchFree(): void;
  dispose(): void;
}
export type CreateCloneScene = (
  handle: CloneRoomHandle,
  hooks: CloneSceneHooks,
) => Promise<CloneScene>;
/** 대기실에서 두 맵과 씅질이를 미리 받아 둔다. 실패해도 장면을 만들 때 다시 받는다 */
export type PreloadCloneScene = () => Promise<void>;
