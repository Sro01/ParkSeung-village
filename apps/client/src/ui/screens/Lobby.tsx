import { normalizeCode, VILLAGE_CODE_LENGTH, type MapId } from '@psv/shared';
import {
  BookOpen,
  Building2,
  Copy,
  Home,
  Plus,
  Settings as SettingsIcon,
  Shirt,
  Trophy,
  Users,
} from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import type { ApiError } from '@/net/api';
import { useProgressStore } from '@/store/progress';
import { createVillage, enterRoom, useRoomStore, type JoinFailure } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { Panel } from '@/ui/components/Panel';
import { toast } from '@/ui/components/Toast';
import { codeInputProblem, NETWORK_ERROR_MESSAGE } from './codeInput';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/shadcn/dialog';

const JOIN_ERRORS: Record<JoinFailure, string> = {
  NO_VILLAGE: '없는 마을이에요. 코드를 다시 확인해 주세요',
  BAD_OPTIONS: '입장 정보가 올바르지 않아요. 설정의 내 정보를 확인해 주세요',
  NOT_REVEALED: '아직 101동이 열리지 않은 마을이에요',
  VILLAGE_FULL: '마을이 꽉 찼어요',
  RATE_LIMITED: '코드를 너무 자주 넣었어요. 잠시 뒤 다시 해 주세요',
  NETWORK: NETWORK_ERROR_MESSAGE,
  OUTDATED: '새 버전이 나왔어요. 새로고침해 주세요',
  SERVER: '들어가지 못했어요. 잠시 뒤 다시 해 주세요',
};

const CREATE_ERRORS: Partial<Record<ApiError, string>> = {
  NETWORK: NETWORK_ERROR_MESSAGE,
  RATE_LIMITED: '마을을 너무 자주 만들었어요. 잠시 뒤 다시 해 주세요',
};

// 폭 740px 이하(작은 폰 가로)에서 상단 버튼 네 개와 제목이 한 줄에 들어오게 좁힌다
const HEADER_BUTTON = 'max-[740px]:gap-1 max-[740px]:px-2.5';

const CLOSE_NOTICES = {
  replaced: '다른 곳에서 같은 주민으로 접속해 연결이 끊겼어요',
  lost: '연결이 끊겼어요. 다시 들어가 주세요',
} as const;

/** 보기 좋게 3자리씩 끊는다(ABC-234). 입력은 하이픈을 무시한다 */
const formatCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export function Lobby() {
  const nickname = useProgressStore((s) => s.progress?.nickname);
  const villageCodes = useProgressStore((s) => s.progress?.villageCodes);
  const revealSeen = useProgressStore((s) => (s.progress?.revealSeen.length ?? 0) > 0);
  const closeReason = useRoomStore((s) => s.closeReason);
  const connecting = useRoomStore((s) => s.status === 'connecting');
  const openSettings = useSessionStore((s) => s.setSettingsOpen);
  const openRankings = useSessionStore((s) => s.openRankings);
  const openWardrobe = useSessionStore((s) => s.openWardrobe);
  const openCollection = useSessionStore((s) => s.openCollection);

  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const join = async (kind: 'public' | 'friend', map: MapId, code?: string) => {
    setError(null);
    setCodeError(null);
    const failure = await enterRoom({ kind, map, ...(code ? { code } : {}) });
    if (!failure) return;
    if (code !== undefined && failure === 'NO_VILLAGE') setCodeError(JOIN_ERRORS.NO_VILLAGE);
    else setError(JOIN_ERRORS[failure]);
  };

  const create = async () => {
    setCreating(true);
    setError(null);
    const res = await createVillage();
    setCreating(false);
    if (res.ok) setCreated(res.data.code);
    else setError(CREATE_ERRORS[res.error] ?? '마을을 만들지 못했어요. 잠시 뒤 다시 해 주세요');
  };

  const recent = [...(villageCodes ?? [])].reverse();
  const busy = connecting || creating;

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <header className="flex items-center gap-3 max-[740px]:gap-1.5">
        <h1 className="text-outline shrink-0 text-3xl font-black text-white max-[740px]:text-2xl">
          박승마을
        </h1>
        <p className="min-w-0 flex-1 truncate text-lg font-extrabold">{nickname}님, 어서 와요!</p>
        {busy && <p className="text-base font-extrabold text-ink/70">들어가는 중…</p>}
        <GameButton variant="secondary" onClick={openWardrobe} className={HEADER_BUTTON}>
          <Shirt aria-hidden />
          옷장
        </GameButton>
        <GameButton variant="secondary" onClick={openCollection} className={HEADER_BUTTON}>
          <BookOpen aria-hidden />
          도감
        </GameButton>
        <GameButton variant="secondary" onClick={openRankings} className={HEADER_BUTTON}>
          <Trophy aria-hidden />
          랭킹
        </GameButton>
        <GameButton
          variant="secondary"
          onClick={() => openSettings(true)}
          className={HEADER_BUTTON}
        >
          <SettingsIcon aria-hidden />
          설정
        </GameButton>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_1.15fr_0.85fr] items-start gap-3 pt-5 pb-2 max-[740px]:grid-cols-[1fr_1fr_0.9fr] max-[740px]:gap-2">
        <Panel
          title="공개 채널"
          className="max-h-full min-h-0 min-w-0 max-[740px]:p-2.5 max-[740px]:pt-6"
        >
          <p className="text-sm leading-snug font-bold text-ink/70 break-keep">
            누구나 함께 노는 곳. 정해진 말과 이모티콘으로 이야기해요.
          </p>
          <GameButton
            size="lg"
            disabled={busy}
            onClick={() => void join('public', 'parkseung')}
            className="max-[740px]:h-auto max-[740px]:min-h-12 max-[740px]:px-2 max-[740px]:py-1 max-[740px]:text-xl max-[740px]:leading-tight max-[740px]:whitespace-normal max-[740px]:break-keep"
          >
            <Users aria-hidden />
            공개 채널 입장
          </GameButton>
          {revealSeen && (
            <GameButton
              variant="secondary"
              disabled={busy}
              onClick={() => void join('public', 'dong101')}
            >
              <Building2 aria-hidden />
              101동 앞마당
            </GameButton>
          )}
          {closeReason && (
            <p role="status" className="text-sm leading-snug font-extrabold text-danger-deep">
              {CLOSE_NOTICES[closeReason]}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm leading-snug font-extrabold text-danger-deep">
              {error}
            </p>
          )}
        </Panel>

        <Panel
          title="친구 마을"
          className="max-h-full min-h-0 min-w-0 max-[740px]:p-2.5 max-[740px]:pt-6"
        >
          <GameButton
            variant="secondary"
            disabled={busy}
            onClick={() => void create()}
            className="max-[740px]:px-2 max-[740px]:text-base"
          >
            <Plus aria-hidden />
            마을 만들기
          </GameButton>
          <CodeForm
            busy={busy}
            requestError={codeError}
            onTyping={() => setCodeError(null)}
            onSubmit={(code) => void join('friend', 'parkseung', code)}
          />
        </Panel>

        <Panel
          title="내 마을"
          className="max-h-full min-h-0 min-w-0 max-[740px]:p-2.5 max-[740px]:pt-6"
        >
          {recent.length === 0 ? (
            <p className="text-sm leading-snug font-bold text-ink/60 break-keep">
              아직 들어간 마을이 없어요. 친구에게 코드를 받아 보세요.
            </p>
          ) : (
            <ul className="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain px-1 pb-1 touch-pan-y">
              {recent.map((code) => (
                <li key={code}>
                  <GameButton
                    variant="secondary"
                    disabled={busy}
                    aria-label={`마을 ${code}로 입장`}
                    className="w-full justify-start font-mono tracking-[0.15em] max-[740px]:px-2 max-[740px]:text-base max-[740px]:tracking-[0.05em]"
                    onClick={() => void join('friend', 'parkseung', code)}
                  >
                    <Home aria-hidden />
                    {formatCode(code)}
                  </GameButton>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <VillageCreatedDialog
        code={created}
        onClose={() => setCreated(null)}
        onEnter={(code) => {
          setCreated(null);
          void join('friend', 'parkseung', code);
        }}
      />
    </div>
  );
}

function CodeForm({
  busy,
  requestError,
  onTyping,
  onSubmit,
}: {
  busy: boolean;
  requestError: string | null;
  onTyping: () => void;
  onSubmit: (code: string) => void;
}) {
  const id = useId();
  const [input, setInput] = useState('');
  const problem = codeInputProblem(input, VILLAGE_CODE_LENGTH, '마을 코드');
  const code = normalizeCode(input, VILLAGE_CODE_LENGTH);
  const message = problem ?? requestError;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code && !busy) onSubmit(code);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-extrabold">
        마을 코드
      </label>
      <div className="flex gap-2">
        <GameInput
          id={id}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            onTyping();
          }}
          placeholder="예: ABC-234"
          maxLength={VILLAGE_CODE_LENGTH + 4}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={message !== null}
          aria-describedby={`${id}-msg`}
          className="font-mono tracking-[0.2em] uppercase max-[740px]:px-2 max-[740px]:tracking-[0.1em]"
        />
        <GameButton
          type="submit"
          disabled={!code || busy}
          aria-label="코드로 입장"
          className="shrink-0 max-[740px]:px-3"
        >
          입장
        </GameButton>
      </div>
      <p
        id={`${id}-msg`}
        role={message ? 'alert' : undefined}
        className="min-h-5 text-sm leading-snug font-extrabold text-danger-deep"
      >
        {message}
      </p>
    </form>
  );
}

function VillageCreatedDialog({
  code,
  onClose,
  onEnter,
}: {
  code: string | null;
  onClose: () => void;
  onEnter: (code: string) => void;
}) {
  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success('코드를 복사했어요');
    } catch {
      toast('복사하지 못했어요. 코드를 직접 알려 주세요');
    }
  };

  return (
    <Dialog open={code !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>마을을 만들었어요</DialogTitle>
          <DialogDescription>
            친구에게 코드를 알려 주세요. 다음에도 같은 코드로 모여요.
          </DialogDescription>
        </DialogHeader>
        <p
          data-testid="village-code"
          className="rounded-game border-3 border-ink bg-secondary py-2 text-center font-mono text-4xl font-black tracking-[0.25em]"
        >
          {code ? formatCode(code) : ''}
        </p>
        <DialogFooter>
          <GameButton variant="secondary" onClick={() => void copy()}>
            <Copy aria-hidden />
            복사
          </GameButton>
          <GameButton onClick={() => code && onEnter(code)}>이 마을로 입장</GameButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
