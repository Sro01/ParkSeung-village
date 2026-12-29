import { CLONE_MAP_IDS, CLONE_TUNING, type CloneMapId, type CloneMemberView } from '@psv/shared';
import { Check, DoorOpen, RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import {
  clonePickMap,
  cloneReady,
  leaveClone,
  retryClone,
  useCloneStore,
  type CloneProblem,
} from '@/store/clone';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { SectionTitle } from '@/ui/components/SectionTitle';
import { NETWORK_ERROR_MESSAGE } from '@/ui/screens/codeInput';
import { Leaving } from './CloneBoundary';
import { Tabs, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';

const PROBLEMS: Record<CloneProblem, string> = {
  NO_VILLAGE: '마을을 찾지 못했어요',
  NO_HOME: '게임 방을 찾지 못했어요',
  BAD_OPTIONS: '입장 정보가 올바르지 않아요. 설정의 내 정보를 확인해 주세요',
  NOT_REVEALED: '아직 들어갈 수 없는 곳이에요',
  EVENT_ENDED: '끝난 이벤트예요',
  VILLAGE_FULL: '게임 방이 꽉 찼어요. 잠시 뒤 다시 와 주세요',
  RATE_LIMITED: '너무 자주 들어왔어요. 잠시 뒤 다시 해 주세요',
  NETWORK: NETWORK_ERROR_MESSAGE,
  OUTDATED: '새 버전이 나왔어요. 새로고침해 주세요',
  SERVER: '들어가지 못했어요. 잠시 뒤 다시 해 주세요',
  replaced: '다른 곳에서 같은 주민으로 접속해 연결이 끊겼어요',
  lost: '연결이 끊겼어요. 다시 들어가 주세요',
};

const MAP_LABELS: Record<CloneMapId | 'random', string> = {
  clonePlaza: '광장',
  cloneLiving: '거실',
  random: '무작위',
};

const { minPlayers, maxPlayers } = CLONE_TUNING.room;
const seconds = (ms: number) => ms / 1000;

const RULES = [
  '분신 틈에 숨어, 진짜 사람을 찾아 냥펀치!',
  `맞은 사람은 탈락. 분신을 때리면 ${seconds(CLONE_TUNING.punch.stunMs)}초 동안 얼어요.`,
  '끝까지 남거나, 네 구석 북어를 다 먹으면 이겨요.',
  '북어를 먹으면 조금 뒤 어느 그릇인지 모두에게 알려져요.',
  `분신은 안 뛰어요. ${seconds(CLONE_TUNING.match.dwindleEveryMs)}초마다 한 마리씩 사라져요.`,
];

/** 게임 대기실. 들어가는 중·실패·나가는 중의 안내도 여기가 맡는다 */
export function CloneLobby() {
  const stage = useCloneStore((s) => s.stage);
  return stage === 'joined' ? <WaitingRoom /> : <Gate />;
}

function Gate() {
  const stage = useCloneStore((s) => s.stage);
  const problem = useCloneStore((s) => s.problem);
  return (
    <div className="pointer-events-auto flex h-full items-center justify-center p-(--edge)">
      <Panel className="w-full max-w-sm items-center text-center">
        <h1 className="text-title font-extrabold">분신 씅질이</h1>
        {stage === 'failed' && problem ? (
          <p role="alert" className="text-body break-keep text-danger">
            {PROBLEMS[problem]}
          </p>
        ) : stage === 'leaving' ? (
          <Leaving />
        ) : (
          <p role="status" className="text-body text-fg-dim">
            들어가는 중…
          </p>
        )}
        {stage !== 'leaving' && (
          <div className="flex w-full flex-wrap justify-center gap-2">
            {stage === 'failed' &&
              (problem === 'OUTDATED' ? (
                <GameButton onClick={() => window.location.reload()}>
                  <RotateCcw aria-hidden />
                  새로고침
                </GameButton>
              ) : (
                <GameButton onClick={retryClone}>
                  <RotateCcw aria-hidden />
                  다시 들어가기
                </GameButton>
              ))}
            <GameButton variant="secondary" onClick={() => void leaveClone()}>
              <DoorOpen aria-hidden />
              마을로
            </GameButton>
          </div>
        )}
      </Panel>
    </div>
  );
}

function WaitingRoom() {
  const code = useCloneStore((s) => s.code);
  const members = useCloneStore((s) => s.members);
  const selfId = useCloneStore((s) => s.selfId);
  const pick = useCloneStore((s) => s.pick);
  const reconnecting = useCloneStore((s) => s.connection === 'reconnecting');
  const interrupted = useCloneStore((s) => s.interrupted);
  const ready = members.find((m) => m.id === selfId)?.ready ?? false;
  // 판이 시작한 뒤에 받다가 실패하지 않게 게임·결과 화면을 미리 받는다(못 받으면 띄울 때 오류 화면이 안내한다)
  useEffect(() => {
    void import('./Hud').catch(() => undefined);
    void import('./Result').catch(() => undefined);
  }, []);
  return (
    <div
      data-testid="clone-lobby"
      className="pointer-events-auto mx-auto flex h-full w-full max-w-4xl flex-col gap-2 p-(--edge)"
    >
      <header className="flex items-center gap-3">
        <h1 className="shrink-0 text-title font-extrabold">분신 씅질이</h1>
        <p className="min-w-0 flex-1 truncate text-body font-medium text-fg-dim">
          {code && `마을 ${code.slice(0, 3)}-${code.slice(3)}`}
        </p>
        {reconnecting && (
          <p role="status" className="text-caption text-accent">
            다시 연결하는 중…
          </p>
        )}
        <GameButton variant="secondary" size="sm" onClick={() => void leaveClone()}>
          <DoorOpen aria-hidden />
          마을로
        </GameButton>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 [@media(min-height:560px)]:max-h-[30rem]">
        <Panel title={`모인 주민 ${members.length}명`} className="min-h-0 min-w-0 gap-2 p-3">
          {interrupted && (
            <p role="status" className="text-center text-caption break-keep text-accent">
              앗, 판이 끊겼어요. 다시 준비하면 새 판을 시작해요
            </p>
          )}
          <ul
            aria-label="모인 주민"
            className="flex min-h-0 flex-1 touch-pan-y flex-col gap-1 overflow-y-auto overscroll-contain"
          >
            {members.map((m) => (
              <Member key={m.id} member={m} me={m.id === selfId} />
            ))}
          </ul>
          <p role="status" className="text-center text-caption break-keep text-fg-dim">
            {waitingText(members)}
          </p>
          <GameButton
            size="lg"
            variant={ready ? 'secondary' : 'primary'}
            aria-pressed={ready}
            className="shrink-0"
            onClick={() => cloneReady(!ready)}
          >
            {ready ? '준비 취소' : '준비!'}
          </GameButton>
        </Panel>
        <Panel
          title="노는 법"
          className="min-h-0 min-w-0 touch-pan-y gap-2 overflow-y-auto overscroll-contain p-3"
        >
          <ul className="flex list-disc flex-col gap-0.5 pl-4 text-caption break-keep text-fg-dim">
            {RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <SectionTitle className="mt-auto pt-0 pb-0">어디서 놀까</SectionTitle>
          <Tabs
            // 자동 선택은 누름과 초점에서 두 번 부른다(고른 값은 서버가 답해야 바뀐다)
            activationMode="manual"
            value={pick || 'random'}
            onValueChange={(v) => clonePickMap(CLONE_MAP_IDS.find((id) => id === v) ?? null)}
          >
            <TabsList aria-label="맵" className="w-full">
              {([...CLONE_MAP_IDS, 'random'] as const).map((id) => (
                <TabsTrigger key={id} value={id} className="flex-1 px-2">
                  {MAP_LABELS[id]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <p className="text-caption break-keep text-fg-mute">
            누구나 바꿀 수 있고, 마지막에 고른 곳에서 해요
          </p>
        </Panel>
      </div>
    </div>
  );
}

function waitingText(members: readonly CloneMemberView[]): string {
  if (members.length < minPlayers) return `${minPlayers}명부터 시작해요. 친구를 기다리는 중…`;
  if (members.length > maxPlayers) return `먼저 준비한 ${maxPlayers}명이 하고, 나머지는 구경해요`;
  const ready = members.filter((m) => m.ready).length;
  return `모두 준비하면 시작해요 (${ready}/${members.length})`;
}

function Member({ member, me }: { member: CloneMemberView; me: boolean }) {
  return (
    <li
      className={cn(
        'flex min-h-9 shrink-0 items-center gap-2 rounded-ui px-3 text-body',
        me ? 'border border-accent/60 bg-accent/15' : 'bg-panel-item',
      )}
    >
      <span className="min-w-0 flex-1 truncate">
        {member.nickname}
        {me && <span className="ml-2 text-caption font-extrabold text-accent">나</span>}
      </span>
      <span aria-label={`${member.wins}승`} className="shrink-0 tabular-nums text-fg-dim">
        🏆 {member.wins}
      </span>
      <span
        className={cn(
          'flex w-12 shrink-0 items-center justify-end gap-1 text-caption',
          member.ready ? 'text-good' : 'text-fg-mute',
        )}
      >
        {member.ready && <Check aria-hidden className="size-3.5" />}
        {member.ready ? '준비' : '대기'}
      </span>
    </li>
  );
}
