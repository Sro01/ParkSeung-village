import { CLONE_MAPS, CLONE_TUNING, type CloneAct } from '@psv/shared';
import { ArrowUp, Croissant, DoorOpen, Fish, PawPrint, Sparkles, Users, Wind } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { RUN_KEYS } from '@/input/keyboard';
import {
  bindBowlWays,
  bindPunchWait,
  cloneAct,
  cloneRun,
  cloneWatchFree,
  cloneWatchNext,
  leaveClone,
  setConfirmLeave,
  useCloneStore,
} from '@/store/clone';
import { GameButton } from '@/ui/components/GameButton';
import { HudChip } from '@/ui/components/HudChip';
import { IconButton } from '@/ui/components/IconButton';
import { ActionButton } from '@/ui/components/ActionButton';
import { FanButton, type FanButtonProps } from '@/ui/screens/FanButton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/shadcn/dialog';

/** 게임 중 겹쳐 놓는 글자·버튼. 3D는 뒤의 캔버스가 그리고 버튼만 터치를 받는다 */
export function CloneHud() {
  const role = useCloneStore((s) => s.members.find((m) => m.id === s.selfId)?.role);
  const alive = role === 'playing';
  const left = useCloneStore((s) => s.members.filter((m) => m.role === 'playing').length);
  const eaten = useCloneStore((s) => s.eaten);

  return (
    <div data-testid="clone-hud" className="pointer-events-none relative h-full w-full select-none">
      <div className="absolute top-(--edge) left-(--edge) flex items-center gap-2">
        <IconButton
          data-ui
          label="마을로"
          className="pointer-events-auto"
          // 남아 있는 사람이 나가면 탈락이라 한 번 묻는다
          onClick={() => (alive ? setConfirmLeave(true) : void leaveClone())}
        >
          <DoorOpen aria-hidden />
        </IconButton>
        <HudChip>
          <Users aria-hidden />
          남은 사람 {left}
        </HudChip>
        {(alive || role === 'out') && (
          <HudChip aria-label={`북어 ${eaten}개, 4개를 모으면 승리`}>🐟 {eaten}/4</HudChip>
        )}
      </div>
      <BowlNotice />
      <Countdown />
      <SceneNote />
      {alive ? <Controls /> : <Spectator out={role === 'out'} />}
      <Reconnecting />
      <LeaveConfirm />
    </div>
  );
}

/** 누군가 북어를 챙긴 그릇. 가운데 위는 왼쪽 위 칩을 덮어 오른쪽 위에 띄운다 */
function BowlNotice() {
  const noticed = useCloneStore((s) => s.noticed);
  const map = useCloneStore((s) => s.map);
  // 화살표는 장면이 돌린다. 없으면 아무 데나 가리킨다
  const drawn = useCloneStore((s) => s.scene === 'ready');
  if (noticed.length === 0 || !map) return null;
  return (
    <div
      ref={bindBowlWays}
      role="status"
      data-testid="bowl-notice"
      className="absolute top-(--edge) right-(--edge) flex animate-fade-in flex-col gap-1 rounded-ui border border-line bg-glass-strong px-3 py-2 text-fg"
    >
      <p className="text-caption">🐟 누군가 북어를 챙겼다!</p>
      {noticed.map((bowl) => (
        <p key={bowl} className="flex items-center gap-2 text-body font-extrabold">
          {drawn && (
            <ArrowUp
              aria-hidden
              strokeWidth={3.5}
              className="size-5 shrink-0 text-accent"
              style={{ transform: `rotate(var(--bowl-${bowl}, 0rad))` }}
            />
          )}
          {CLONE_MAPS[map].bowls[bowl]?.name} 쪽 그릇
        </p>
      ))}
    </div>
  );
}

function Countdown() {
  const countdown = useCloneStore((s) => s.countdown);
  const scene = useCloneStore((s) => s.scene);
  // 끊긴 동안에는 틱이 멈춰 숫자가 굳는다
  const connected = useCloneStore((s) => s.connection === 'connected');
  // 장면이 실패하면 그 안내만 남긴다
  if (countdown === null || !connected || scene === 'error') return null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-10">
      <span
        key={countdown}
        role="status"
        className="inline-block origin-center scale-[3.4] animate-fade-in text-display font-extrabold text-fg text-shadow-scene"
      >
        {countdown > 0 ? countdown : '시작!'}
      </span>
      {countdown > 0 && (
        <p className="rounded-ui bg-glass-strong px-3 py-1 text-body text-fg">
          {scene === 'loading' ? '불러오는 중…' : '화면 가운데가 내 씅질이예요'}
        </p>
      )}
    </div>
  );
}

function SceneNote() {
  const scene = useCloneStore((s) => s.scene);
  // 세는 동안의 "불러오는 중"은 카운트다운이 함께 보인다
  const counting = useCloneStore((s) => s.countdown !== null);
  if (scene !== 'error' && (scene !== 'loading' || counting)) return null;
  return (
    <p className="absolute top-1/2 left-1/2 max-w-[80%] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line bg-glass-strong px-5 py-3 text-center text-title break-keep text-fg">
      {scene === 'loading' ? '불러오는 중…' : '장면을 그리지 못했어요. 나갔다가 다시 들어와 주세요'}
    </p>
  );
}

/**
 * 손을 뗄 때가 아니라 닿는 순간 하는 부채꼴 버튼. onUp을 주면 누르고 있는 동안만 켜진다.
 * 못 쓰는 때도 disabled로 만들지 않는다(누른 채 굳으면 손 뗀 것이 오지 않는다)
 */
function PressButton({
  onDown,
  onUp,
  ...props
}: Omit<FanButtonProps, 'onClick'> & { onDown: () => void; onUp?: () => void }) {
  const held = useRef(false);
  const release = () => {
    if (!held.current) return;
    held.current = false;
    onUp?.();
  };
  return (
    <FanButton
      {...props}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        onDown();
      }}
      onPointerUp={release}
      onLostPointerCapture={release}
      // 키보드·보조 기술의 누름(detail 0). 조이스틱을 쥔 채 누르면 multiTouchTap이 누르는 중에 click을 대신 낸다
      onClick={(e) => {
        if (e.detail === 0 && !held.current && !onUp) onDown();
      }}
    />
  );
}

const word = (text: string) => <span className="text-caption leading-none">{text}</span>;
/** 48px 버튼은 아이콘을 줄이고 올려야 글자와 겹치지 않는다 */
const SMALL_WORD_ICON = '[&_svg]:size-4.5 [&_svg]:-translate-y-[7px]';

/** 달리기 버튼 말고 Shift로도 달린다. 화면을 벗어나거나 버튼이 사라지면 걷는다 */
function useRunKeys(): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => RUN_KEYS.has(e.code) && !e.repeat && cloneRun(true);
    const off = (e: KeyboardEvent) => RUN_KEYS.has(e.code) && cloneRun(false);
    const stop = () => cloneRun(false);
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', off);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('keyup', off);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
      stop();
    };
  }, []);
}

function Controls() {
  const canAct = useCloneStore((s) => s.status?.canAct ?? false);
  const nearBowl = useCloneStore((s) => s.status != null && s.status.bowl !== null);
  const doing = useCloneStore((s) => s.doing);
  const canRun = useCloneStore((s) => s.eaten < CLONE_TUNING.move.runSpeeds.length);
  useRunKeys();
  const act = (name: CloneAct) => () => cloneAct(name);
  return (
    <>
      <PressButton
        slot="jump"
        label="냥펀치"
        accent
        keyHint="Space"
        badge={word('냥펀치')}
        aria-disabled={!canAct}
        onDown={act('punch')}
      >
        <PawPrint aria-hidden />
        <span
          ref={bindPunchWait}
          aria-hidden
          data-testid="punch-wait"
          className="absolute inset-0 rounded-full [background:conic-gradient(var(--color-scrim)_calc(var(--wait,0)*1turn),transparent_0)]"
        />
      </PressButton>
      <PressButton
        slot="left"
        className={SMALL_WORD_ICON}
        label={canRun ? '달리기' : '달리기(북어를 많이 먹어 못 달려요)'}
        keyHint="⇧"
        badge={word('달리기')}
        aria-disabled={!canRun}
        onDown={() => cloneRun(true)}
        onUp={() => cloneRun(false)}
      >
        <Wind aria-hidden />
      </PressButton>
      <PressButton
        slot="middle"
        className={SMALL_WORD_ICON}
        label="그루밍"
        keyHint="G"
        badge={word('그루밍')}
        aria-disabled={!canAct}
        onDown={act('groom')}
      >
        <Sparkles aria-hidden />
      </PressButton>
      <PressButton
        slot="top"
        className={SMALL_WORD_ICON}
        label="식빵 굽기"
        keyHint="B"
        badge={word('식빵')}
        aria-disabled={!canAct}
        onDown={act('loaf')}
      >
        <Croissant aria-hidden />
      </PressButton>
      {nearBowl && canAct && doing !== 'eat' && (
        <div
          data-ui
          className="pointer-events-auto absolute right-[calc(var(--fan-extent)+8px)] bottom-(--edge)"
        >
          <ActionButton label="먹기" icon={<Fish aria-hidden />} onPointerDown={act('eat')} />
        </div>
      )}
      {doing && <Doing key={doing} doing={doing} />}
    </>
  );
}

const DOING = {
  eat: { text: '냠냠… 움직이면 멈춰요', ms: CLONE_TUNING.bugeo.eatMs },
  stun: { text: '분신이었다! 잠깐 얼었어요', ms: CLONE_TUNING.punch.stunMs },
} as const;

/** 먹기·스턴의 남은 시간. 막대는 브라우저 애니메이션이 채워 React가 다시 그리지 않는다 */
function Doing({ doing }: { doing: keyof typeof DOING }) {
  const { text, ms } = DOING[doing];
  const bar = (el: HTMLSpanElement | null) => {
    // jsdom에는 animate가 없다
    el?.animate?.([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
      duration: ms,
      fill: 'forwards',
    });
  };
  return (
    <Banner>
      <p role="status">{text}</p>
      <span aria-hidden className="h-1.5 w-40 overflow-hidden rounded-full bg-fg/20">
        <span ref={bar} className="block h-full origin-left bg-accent" />
      </span>
    </Banner>
  );
}

/** 아래 가운데 안내. 왼쪽(조이스틱)과 오른쪽(부채꼴)은 비운다 */
function Banner({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-(--edge) flex justify-center">
      <div className="flex max-w-[min(20rem,48%)] flex-col items-center gap-1 rounded-ui bg-glass-strong px-4 py-2 text-center text-body break-keep text-fg">
        {children}
      </div>
    </div>
  );
}

function Spectator({ out }: { out: boolean }) {
  const camera = useCloneStore((s) => s.status?.camera);
  const watched = useCloneStore((s) =>
    s.status?.camera.kind === 'cat'
      ? s.identities.find((p) => s.status?.camera.kind === 'cat' && p.cat === s.status.camera.cat)
          ?.nickname
      : undefined,
  );
  return (
    <>
      <Banner>
        <p className="font-extrabold">
          {out ? '내 홀로그램이 꺼졌어요. 구경해요' : '구경 중이에요. 다음 판부터 함께해요'}
        </p>
        <p className="text-caption text-fg-dim">
          {!out && '누가 사람인지는 알 수 없어요'}
          {out && camera?.kind === 'free' && '자유시점'}
          {out && watched && `${watched} 님을 보는 중`}
        </p>
      </Banner>
      <div
        data-ui
        className="pointer-events-auto absolute right-(--edge) bottom-(--edge) flex flex-col gap-2"
      >
        <GameButton variant="hud" onClick={cloneWatchNext}>
          {out ? '다음 사람' : '다음 씅질이'}
        </GameButton>
        <GameButton variant="hud" onClick={cloneWatchFree}>
          자유시점
        </GameButton>
      </div>
    </>
  );
}

function Reconnecting() {
  const reconnecting = useCloneStore((s) => s.connection === 'reconnecting');
  if (!reconnecting) return null;
  return (
    <p
      role="status"
      className="absolute top-[calc(var(--edge)+52px)] left-(--edge) rounded-ui border border-accent/60 bg-glass-strong px-3 py-2 text-body text-fg"
    >
      다시 연결하는 중…
    </p>
  );
}

function LeaveConfirm() {
  const open = useCloneStore((s) => s.confirmLeave);
  return (
    <Dialog open={open} onOpenChange={setConfirmLeave}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>마을로 나갈까요?</DialogTitle>
          <DialogDescription>지금 나가면 이번 판은 탈락이에요.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <GameButton variant="secondary" onClick={() => setConfirmLeave(false)}>
            계속하기
          </GameButton>
          <GameButton variant="danger" onClick={() => void leaveClone()}>
            나가기
          </GameButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
