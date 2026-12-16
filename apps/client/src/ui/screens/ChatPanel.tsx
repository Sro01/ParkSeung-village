import {
  CHAT_INTERVAL_MS,
  clampChatText,
  cleanChatText,
  EMOTES,
  PRESET_PHRASES,
} from '@psv/shared';
import { ChevronDown, Send, Smile, Type } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { closeCatMenu } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import {
  sendChat,
  sendEmote,
  sendPhrase,
  toggleBlocked,
  useRoomStore,
  type ChatEntry,
} from '@/store/room';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { IconButton } from '@/ui/components/IconButton';
import { Sheet, SheetContent } from '@/ui/components/Sheet';
import { PlayerMenu } from './PlayerMenu';

/** 서버는 이 간격에 1번만 받는다. 그동안 보내기 버튼을 막아 버려지는 글을 줄인다 */
const CHAT_COOLDOWN_MS = CHAT_INTERVAL_MS;

const CHIP = 'shrink-0';
const CHAT_BUTTON = '[aria-label="이모티콘·채팅"]';

/**
 * 샌드박스 채팅: 💬 버튼으로 여는 작은 아래 스트립(오른쪽 아래 행동 묶음 왼쪽, 조이스틱과 가운데를 피한다).
 * 공개 채널은 정해진 문구·이모티콘 칩만, 친구 마을은 자유 입력창도. 닫혀 있으면 아무것도 그리지 않는다.
 * 자리는 이 패널이 정한다(부르는 쪽 className은 받지 않는다).
 */
export function ChatPanel(_props: { className?: string }) {
  const open = useSandboxHud((s) => s.chatOpen);
  const setOpen = useSandboxHud((s) => s.setChatOpen);
  const kind = useRoomStore((s) => s.kind);
  const chatLog = useRoomStore((s) => s.chatLog);
  const blocked = useRoomStore((s) => s.blocked);
  const visible = chatLog.filter((e) => !blocked.includes(e.from));
  const [menu, setMenu] = useState<{ id: string; name: string } | null>(null);

  // 패널 둘이 겹치지 않게: 채팅을 열면 씅질이 메뉴를 접는다
  useEffect(() => {
    if (open) closeCatMenu();
  }, [open]);

  if (!open) return null;
  return (
    <Sheet open onOpenChange={setOpen}>
      <SheetContent
        side="bottom"
        title="채팅"
        showCloseButton={false}
        className="right-[calc(var(--safe-right)+var(--edge)+190px)] left-auto max-h-48 w-[min(340px,calc(var(--app-w,100vw)-var(--safe-left)-var(--safe-right)-214px))] gap-1.5 overflow-y-auto"
        // 💬 버튼을 다시 눌러 접을 때 바깥 탭으로 먼저 닫혔다가 다시 열리지 않게
        onInteractOutside={(e) => {
          if (e.target instanceof Element && e.target.closest(CHAT_BUTTON)) e.preventDefault();
        }}
      >
        <IconButton
          label="채팅 접기"
          variant="ghost"
          aria-expanded
          className="absolute top-1 right-1"
          onClick={() => setOpen(false)}
        >
          <ChevronDown />
        </IconButton>
        {menu && (
          <PlayerMenu
            playerId={menu.id}
            nickname={menu.name}
            onClose={() => setMenu(null)}
            className="mr-12 bg-panel-item shadow-none"
          />
        )}
        <ChatLog entries={visible} onName={(e) => setMenu({ id: e.from, name: e.name })} />
        <BlockedList />
        <Picker />
        {kind === 'friend' && <ChatInput />}
      </SheetContent>
    </Sheet>
  );
}

function ChatLog({
  entries,
  onName,
}: {
  entries: readonly ChatEntry[];
  onName: (entry: ChatEntry) => void;
}) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <ol
      ref={ref}
      role="log"
      aria-label="최근 대화"
      className="h-10 shrink-0 touch-pan-y overflow-y-auto overscroll-contain pr-12 text-body"
    >
      {entries.length === 0 && <li className="text-fg-mute">아직 대화가 없어요</li>}
      {entries.map((e) => (
        <li key={e.key} className="break-words">
          <button
            type="button"
            className="focus-ring cursor-pointer font-extrabold text-fg underline underline-offset-2"
            onClick={() => onName(e)}
          >
            {e.name}
          </button>{' '}
          <span className={cn(e.kind === 'phrase' && 'text-fg-dim')}>{e.text}</span>
        </li>
      ))}
    </ol>
  );
}

function BlockedList() {
  const blocked = useRoomStore((s) => s.blocked);
  const residents = useRoomStore((s) => s.residents);
  const [open, setOpen] = useState(false);
  if (blocked.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="focus-ring min-h-11 self-start text-caption font-semibold text-fg-dim underline"
      >
        숨긴 주민 {blocked.length}명
      </button>
      {open && (
        <ul className="flex flex-wrap gap-1">
          {blocked.map((id) => {
            const name = residents[id] ?? '나간 주민';
            return (
              <li key={id}>
                <GameButton
                  variant="secondary"
                  aria-label={`${name} 다시 보기`}
                  size="sm"
                  onClick={() => toggleBlocked(id)}
                >
                  {name}
                </GameButton>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Picker() {
  const [tab, setTab] = useState<'phrase' | 'emote'>('phrase');
  return (
    <div className="flex items-center gap-1.5">
      <GameButton
        variant="secondary"
        aria-label={tab === 'phrase' ? '이모티콘' : '문구'}
        size="icon"
        className="shrink-0"
        onClick={() => setTab(tab === 'phrase' ? 'emote' : 'phrase')}
      >
        {tab === 'phrase' ? <Smile aria-hidden /> : <Type aria-hidden />}
      </GameButton>
      <div className="flex min-w-0 touch-pan-x gap-1.5 overflow-x-auto overscroll-contain">
        {tab === 'phrase'
          ? PRESET_PHRASES.map((p) => (
              <GameButton
                key={p.id}
                variant="secondary"
                size="sm"
                className={CHIP}
                onClick={() => sendPhrase(p.id)}
              >
                {p.text}
              </GameButton>
            ))
          : EMOTES.map((e) => (
              <GameButton
                key={e.id}
                variant="secondary"
                aria-label={`이모티콘 ${e.glyph}`}
                className={cn(CHIP, 'text-title')}
                onClick={() => sendEmote(e.id)}
              >
                {e.glyph}
              </GameButton>
            ))}
      </div>
    </div>
  );
}

function ChatInput() {
  const id = useId();
  const [text, setText] = useState('');
  const [cooling, setCooling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const valid = cleanChatText(text) !== null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || cooling || !sendChat(text)) return;
    setText('');
    setCooling(true);
    timer.current = setTimeout(() => setCooling(false), CHAT_COOLDOWN_MS);
  };

  return (
    <form onSubmit={submit} className="flex gap-1.5">
      <label htmlFor={id} className="sr-only">
        채팅 입력
      </label>
      <GameInput
        id={id}
        value={text}
        // maxLength(UTF-16)는 이모지 중간에서 자르므로 서버와 같은 기준(글자 묶음 60자)으로 자른다
        onChange={(e) => setText(clampChatText(e.target.value))}
        placeholder="친구에게 한마디"
        autoComplete="off"
        enterKeyHint="send"
      />
      <GameButton
        type="submit"
        aria-label="보내기"
        variant="secondary"
        size="icon"
        disabled={!valid || cooling}
        className="shrink-0"
      >
        <Send aria-hidden />
      </GameButton>
    </form>
  );
}
