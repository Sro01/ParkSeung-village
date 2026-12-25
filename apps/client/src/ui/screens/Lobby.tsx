import { EVENT_MAP, normalizeCode, VILLAGE_CODE_LENGTH, type MapId } from '@psv/shared';
import {
  BookOpen,
  Building2,
  Copy,
  Home,
  Plus,
  Settings as SettingsIcon,
  Shirt,
  TreePine,
  Trophy,
  Users,
} from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import type { ApiError } from '@/net/api';
import { useXmasOpen } from '@/platform/xmasEvent';
import { useProgressStore } from '@/store/progress';
import { createVillage, enterRoom, useRoomStore, type JoinFailure } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { IconButton } from '@/ui/components/IconButton';
import { ListRow } from '@/ui/components/ListRow';
import { Panel } from '@/ui/components/Panel';
import { SectionTitle } from '@/ui/components/SectionTitle';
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
  NO_HOME: '그 집을 찾지 못했어요',
  BAD_OPTIONS: '입장 정보가 올바르지 않아요. 설정의 내 정보를 확인해 주세요',
  NOT_REVEALED: '아직 101동이 열리지 않은 마을이에요',
  EVENT_ENDED: '크리스마스 이벤트가 끝났어요',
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

const CLOSE_NOTICES = {
  replaced: '다른 곳에서 같은 주민으로 접속해 연결이 끊겼어요',
  eventEnded: '크리스마스 이벤트가 끝났어요. 놀러 와 줘서 고마워요',
  lost: '연결이 끊겼어요. 다시 들어가 주세요',
} as const;

/** 보기 좋게 3자리씩 끊는다(ABC-234). 입력은 하이픈을 무시한다 */
const formatCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export function Lobby() {
  const nickname = useProgressStore((s) => s.progress?.nickname);
  const villageCodes = useProgressStore((s) => s.progress?.villageCodes);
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
  const xmas = useXmasOpen();

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-3 p-(--edge)">
      <header className="flex items-center gap-3">
        <h1 className="shrink-0 text-title font-extrabold text-fg">박승마을</h1>
        <p className="min-w-0 flex-1 truncate text-body font-medium text-fg-dim">
          {nickname}님, 어서 와요!
        </p>
        {busy && (
          <p role="status" className="text-caption font-medium text-fg-dim">
            들어가는 중…
          </p>
        )}
        <nav aria-label="보조 메뉴" className="flex gap-2">
          <IconButton label="옷장" variant="solid" onClick={openWardrobe}>
            <Shirt />
          </IconButton>
          <IconButton label="도감" variant="solid" onClick={openCollection}>
            <BookOpen />
          </IconButton>
          <IconButton label="랭킹" variant="solid" onClick={openRankings}>
            <Trophy />
          </IconButton>
          <IconButton label="설정" variant="solid" onClick={() => openSettings(true)}>
            <SettingsIcon />
          </IconButton>
        </nav>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[1.1fr_1fr] gap-3 max-[740px]:grid-cols-2 [@media(min-height:560px)]:content-center [@media(min-height:560px)]:items-start">
        <Panel
          title="공개 채널"
          className="max-h-full min-h-0 min-w-0 justify-center p-4 max-[740px]:p-3"
        >
          <p className="text-body font-medium text-fg-dim break-keep">
            누구나 함께 노는 곳. 정해진 말과 이모티콘으로 이야기해요.
          </p>
          <GameButton
            size="lg"
            disabled={busy}
            onClick={() => void join('public', 'parkseung')}
            className="h-20 w-full"
          >
            <Users aria-hidden />
            공개 채널 입장
          </GameButton>
          <div className="flex gap-2">
            <GameButton
              variant="secondary"
              disabled={busy}
              onClick={() => void join('public', 'dong101')}
              className="min-w-0 flex-1 px-2"
            >
              <Building2 aria-hidden />
              101동 앞마당
            </GameButton>
            {xmas && (
              <GameButton
                variant="secondary"
                disabled={busy}
                onClick={() => void join('public', EVENT_MAP)}
                className="min-w-0 flex-[1.2] border-accent/50 bg-linear-to-br from-[#16245a] to-[#4a1f45] px-2 hover:brightness-110"
              >
                <TreePine aria-hidden className="text-good" />
                <span className="flex flex-col items-start leading-tight">
                  크리스마스 마을
                  <span className="text-caption text-accent">12월 31일까지</span>
                </span>
              </GameButton>
            )}
          </div>
          {closeReason && (
            <p
              role="status"
              className="rounded-ui bg-danger/15 px-3 py-2 text-caption font-semibold text-danger break-keep"
            >
              {CLOSE_NOTICES[closeReason]}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-ui bg-danger/15 px-3 py-2 text-caption font-semibold text-danger break-keep"
            >
              {error}
            </p>
          )}
        </Panel>

        <Panel title="친구 마을" className="max-h-full min-h-0 min-w-0 gap-2 p-4 max-[740px]:p-3">
          <GameButton variant="secondary" disabled={busy} onClick={() => void create()}>
            <Plus aria-hidden />
            마을 만들기
          </GameButton>
          <CodeForm
            busy={busy}
            requestError={codeError}
            onTyping={() => setCodeError(null)}
            onSubmit={(code) => void join('friend', 'parkseung', code)}
          />
          <SectionTitle>내 마을</SectionTitle>
          {recent.length === 0 ? (
            <p className="text-caption font-medium text-fg-mute break-keep">
              아직 들어간 마을이 없어요. 친구에게 코드를 받아 보세요.
            </p>
          ) : (
            <ul className="-mt-1 flex min-h-0 flex-col gap-1 overflow-y-auto overscroll-contain touch-pan-y">
              {recent.map((code) => (
                <li key={code}>
                  <ListRow
                    icon={<Home aria-hidden />}
                    disabled={busy}
                    aria-label={`마을 ${code}로 입장`}
                    className="rounded-ui bg-panel-item font-mono tracking-[0.15em] hover:bg-panel-hover"
                    onClick={() => void join('friend', 'parkseung', code)}
                  >
                    {formatCode(code)}
                  </ListRow>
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
      <label htmlFor={id} className="sr-only">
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
          className="font-mono tracking-[0.15em] uppercase placeholder:tracking-normal"
        />
        <GameButton
          type="submit"
          variant="secondary"
          disabled={!code || busy}
          aria-label="코드로 입장"
          className="shrink-0"
        >
          입장
        </GameButton>
      </div>
      <p
        id={`${id}-msg`}
        role={message ? 'alert' : undefined}
        className="text-caption font-semibold text-danger empty:hidden"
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
          className="rounded-ui border border-line bg-panel-item py-3 text-center font-mono text-display font-extrabold tracking-[0.2em]"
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
