import {
  CHAT_INTERVAL_MS,
  clampChatText,
  cleanChatText,
  EMOTES,
  PRESET_PHRASES,
} from '@psv/shared';
import { ChevronUp, MessageCircle, Send, Smile, Type } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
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
import { PlayerMenu } from './PlayerMenu';

/** 서버는 이 간격에 1번만 받는다. 그동안 보내기 버튼을 막아 버려지는 글을 줄인다 */
const CHAT_COOLDOWN_MS = CHAT_INTERVAL_MS;

const CHIP = 'h-11 shrink-0 px-3 text-base';

/**
 * 샌드박스 채팅. 공개 채널은 정해진 문구·이모티콘 버튼만, 친구 마을은 자유 입력창도.
 * 위치는 부르는 쪽이 className으로 정한다(왼쪽 아래 조이스틱 자리를 가리지 않게 위쪽에 둔다).
 */
export function ChatPanel({ className }: { className?: string }) {
  const open = useSandboxHud((s) => s.chatOpen);
  const setOpen = useSandboxHud((s) => s.setChatOpen);
  const kind = useRoomStore((s) => s.kind);
  const chatLog = useRoomStore((s) => s.chatLog);
  const blocked = useRoomStore((s) => s.blocked);
  const visible = chatLog.filter((e) => !blocked.includes(e.from));
  const latest = visible.at(-1);
  const [menu, setMenu] = useState<{ id: string; name: string } | null>(null);

  return (
    <div
      data-ui
      className={cn('pointer-events-auto flex w-80 flex-col items-start gap-1.5', className)}
    >
      {!open && (
        <div className="flex max-w-full items-center gap-2">
          <GameButton
            variant="secondary"
            aria-label="채팅 펴기"
            aria-expanded={false}
            onClick={() => setOpen(true)}
            className="h-11 px-3 text-base"
          >
            <MessageCircle aria-hidden />
            채팅
          </GameButton>
          {latest && (
            <p className="min-w-0 truncate rounded-game bg-paper/85 px-2 py-1 text-sm font-bold">
              <span className="font-extrabold">{latest.name}</span> {latest.text}
            </p>
          )}
        </div>
      )}

      {open && (
        <section
          aria-label="채팅"
          className="relative flex w-full flex-col gap-1.5 rounded-game-lg border-3 border-ink bg-paper/95 p-2 shadow-[0_4px_0_0_var(--color-ink)]"
        >
          {/* 펼친 패널은 접기 버튼을 안에 둬 세로로 덜 내려오게 한다(왼쪽 아래는 조이스틱 자리) */}
          <GameButton
            variant="secondary"
            aria-label="채팅 접기"
            aria-expanded
            onClick={() => setOpen(false)}
            className="absolute top-1.5 right-1.5 z-10 h-11 px-2"
          >
            <ChevronUp aria-hidden />
          </GameButton>
          {menu && (
            <PlayerMenu
              playerId={menu.id}
              nickname={menu.name}
              onClose={() => setMenu(null)}
              className="mr-12"
            />
          )}
          <ChatLog entries={visible} onName={(e) => setMenu({ id: e.from, name: e.name })} />
          <BlockedList />
          <Picker />
          {kind === 'friend' && <ChatInput />}
        </section>
      )}
    </div>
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
      className="h-16 overflow-y-auto overscroll-contain pr-12 text-sm leading-snug font-bold touch-pan-y"
    >
      {entries.length === 0 && <li className="text-ink/50">아직 대화가 없어요</li>}
      {entries.map((e) => (
        <li key={e.key} className="break-words">
          <button
            type="button"
            className="cursor-pointer font-extrabold text-primary-deep underline-offset-2 hover:underline"
            onClick={() => onName(e)}
          >
            {e.name}
          </button>{' '}
          <span className={cn(e.kind === 'phrase' && 'text-ink/80')}>{e.text}</span>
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
        className="self-start text-xs font-extrabold text-ink/60 underline"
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
                  className="h-11 px-3 text-sm"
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
        className="h-11 shrink-0 px-2.5"
        onClick={() => setTab(tab === 'phrase' ? 'emote' : 'phrase')}
      >
        {tab === 'phrase' ? <Smile aria-hidden /> : <Type aria-hidden />}
      </GameButton>
      <div className="flex min-w-0 gap-1.5 overflow-x-auto overscroll-contain pb-1.5 touch-pan-x">
        {tab === 'phrase'
          ? PRESET_PHRASES.map((p) => (
              <GameButton
                key={p.id}
                variant="secondary"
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
                className={cn(CHIP, 'text-xl')}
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
        className="h-11 text-lg"
      />
      <GameButton
        type="submit"
        aria-label="보내기"
        disabled={!valid || cooling}
        className="h-11 shrink-0 px-3"
      >
        <Send aria-hidden />
      </GameButton>
    </form>
  );
}
