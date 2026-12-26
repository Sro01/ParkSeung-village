import {
  SNOWMEN_PER_PLAYER,
  type SnowDropRejectReason,
  type Snowman,
  type SnowmanLook,
  type SnowmanSlot,
} from '@psv/shared';
import { create } from 'zustand';
import type { RoomHandle } from '@/net/room';
import type { SandboxScene } from '@/render/sandbox/sandboxScene';
import type { SnowStatus } from '@/render/sandbox/snow/snowPlay';
import type { SnowDrag } from '@/render/sandbox/snow/snowRules';

/** 눈 놀이의 저장소. 씬이 바뀔 때만 알려 주는 값과 누름을 잇는다(프레임 값 없음) */
export interface SnowState {
  /** 눈 놀이 맵의 씬이 알려 준 내 상태. 다른 맵이면 null */
  status: SnowStatus | null;
  /** 꾸미는 중인 눈사람과 고른 모습. mine = 내가 처음 세워 치울 수 있다 */
  editing: { id: string; look: SnowmanLook; mine: boolean } | null;
}

export const useSnowStore = create<SnowState>()(() => ({ status: null, editing: null }));

// 서버는 꾸미기를 초당 3번까지 받는다. 이어서 고르면 마지막 것만 보낸다
const SEND_EVERY_MS = 350;
// 내가 고른 것이 돌아올 때까지는 서버의 옛 모습으로 되돌리지 않는다
const ECHO_MS = 1500;

const DROP_REJECTED: Readonly<Record<SnowDropRejectReason, string>> = {
  TOO_SMALL: '조금 더 굴려야 세울 수 있어요',
  FULL: '눈사람이 가득 찼어요. 곁의 눈사람에 쌓아 보세요',
  MINE_FULL: `내 눈사람은 ${SNOWMEN_PER_PLAYER}개까지예요. 하나를 치워 보세요`,
  NO_SPOT: '여기에는 놓을 수 없어요. 조금 옮겨 보세요',
};

type SnowScene = Pick<
  SandboxScene,
  'throwSnow' | 'aimSnow' | 'endAim' | 'turnAim' | 'previewSnowman'
>;
let room: { handle: RoomHandle; scene: SnowScene } | null = null;
let snowmen: readonly Snowman[] = [];
let sendTimer: ReturnType<typeof setTimeout> | null = null;
let chosenAt = -Infinity;

const lookOf = ({ face, hat, scarf, arms }: Snowman): SnowmanLook => ({ face, hat, scarf, arms });
const isMine = (s: Snowman) => room !== null && s.owners.includes(room.handle.sessionId);

export function setSnow(status: SnowStatus | null): void {
  useSnowStore.setState({ status });
  const { editing } = useSnowStore.getState();
  // 멀어졌거나, 얼었거나, 누가 치웠다
  if (editing && status?.snowman !== editing.id) closeSnowman();
}

/** 씬이 준비되면 버튼·키와 방의 눈사람을 잇는다. 반환값은 해제 */
export function bindSnow(
  handle: RoomHandle,
  scene: SnowScene,
  notify: (text: string) => void,
): () => void {
  room = { handle, scene };
  const off = handle.on('snowmen', (list) => {
    snowmen = list;
    const { editing } = useSnowStore.getState();
    const s = list.find((x) => x.id === editing?.id);
    if (!editing || !s || Date.now() - chosenAt < ECHO_MS) return;
    // 다른 사람이 같이 꾸미고 있으면 그 모습 위에서 이어 고른다
    show(s.id, lookOf(s), isMine(s));
  });
  const offDrop = handle.onEvent('dropRejected', ({ reason }) => notify(DROP_REJECTED[reason]));
  return () => {
    off();
    offDrop();
    closeSnowman();
    room = null;
    snowmen = [];
    useSnowStore.setState({ status: null });
  };
}

export function throwSnow(): void {
  room?.scene.throwSnow();
}

/** 던지기 버튼을 누른 채 끄는 동안 부른다. null = 가운데로 되돌려 지금 떼면 취소되는 상태 */
export function aimSnow(drag: SnowDrag | null): void {
  room?.scene.aimSnow(drag);
}

/** 던지기 버튼을 dx, dy(px)만큼 더 끌었다. 1인칭이면 그만큼 화면이 돈다 */
export function turnAim(dx: number, dy: number): void {
  room?.scene.turnAim(dx, dy);
}

/** 끌기를 끝낸다. fire면 겨눈 대로 던진다 */
export function endAim(fire: boolean): void {
  room?.scene.endAim(fire);
}

/** 굴리기 버튼: 굴리기 시작하거나, 굴리던 것을 놓는다(곁에 눈사람이 있으면 서버가 쌓는다) */
export function pressRollSnow(): void {
  const { status } = useSnowStore.getState();
  if (!room || !status?.canRoll) return;
  room.handle.send(status.rolling ? 'dropSnow' : 'rollSnow', {});
}

// ---- 꾸미기 ----

function show(id: string, look: SnowmanLook, mine: boolean): void {
  useSnowStore.setState({ editing: { id, look, mine } });
  room?.scene.previewSnowman(id, look);
}

function sendLook(): void {
  if (!sendTimer) return;
  clearTimeout(sendTimer);
  sendTimer = null;
  const { editing } = useSnowStore.getState();
  if (editing) room?.handle.send('decorateSnowman', { id: editing.id, look: editing.look });
}

export function openSnowman(id: string): void {
  const s = snowmen.find((x) => x.id === id);
  if (!s) return;
  chosenAt = -Infinity;
  show(id, lookOf(s), isMine(s));
}

export function choosePart(slot: SnowmanSlot, part: string): void {
  const { editing } = useSnowStore.getState();
  if (!editing || editing.look[slot] === part) return;
  chosenAt = Date.now();
  show(editing.id, { ...editing.look, [slot]: part }, editing.mine);
  sendTimer ??= setTimeout(sendLook, SEND_EVERY_MS);
}

export function closeSnowman(): void {
  const { editing } = useSnowStore.getState();
  if (!editing) return;
  sendLook();
  useSnowStore.setState({ editing: null });
  room?.scene.previewSnowman(editing.id, null);
}

/** 내가 처음 세운 눈사람을 치운다 */
export function removeSnowman(): void {
  const { editing } = useSnowStore.getState();
  if (!editing?.mine) return;
  closeSnowman();
  room?.handle.send('removeSnowman', { id: editing.id });
}
