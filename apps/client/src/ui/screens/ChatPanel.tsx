import {
  CHAT_INTERVAL_MS,
  clampChatText,
  cleanChatText,
  EMOTES,
  PRESET_PHRASES,
} from '@psv/shared';
import { MessageCircle, Send, Smile, Type, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useVisualViewportSize } from '@/platform/viewport';
import { useCatStore } from '@/store/cat';
import { registerChatEl, useSandboxHud } from '@/store/hud';
import {
  sendChat,
  sendEmote,
  sendPhrase,
  toggleBlocked,
  useRoomStore,
  type ChatEntry,
} from '@/store/room';
import { cn } from '@/ui/cn';
import { BUTTON_BASE, GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { IconButton } from '@/ui/components/IconButton';
import { PlayerMenu } from './PlayerMenu';

/** 서버는 이 간격에 1번만 받는다. 그동안 보내기 버튼을 막아 버려지는 글을 줄인다 */
const CHAT_COOLDOWN_MS = CHAT_INTERVAL_MS;

/** 화면이 이보다 낮으면 키보드가 올라온 것으로 보고 대화와 입력창만 남긴다 */
const KEYBOARD_UP_PX = 240;

/** 보이는 높이는 32px, 누르는 높이는 위아래로 6px씩 넓혀 44px */
const CHIP = cn(
  'relative h-8 min-h-0 shrink-0 rounded-full border-0 bg-fg/12 text-caption font-medium hover:bg-fg/20',
  'before:absolute before:inset-x-0 before:-inset-y-1.5',
);

/**
 * 샌드박스 채팅: 왼쪽 위 칩 아래의 버튼이 같은 자리에서 패널로 펼쳐진다.
 * 걷기·카메라·씅질이 메뉴·맵 이동에도 그대로 남고, 닫기 버튼으로만 닫힌다. 아래쪽은 조이스틱 엄지 자리로 비운다.
 * 공개 채널은 정해진 문구·이모티콘 칩만, 친구 마을은 자유 입력창도.
 */
export function ChatPanel() {
  const open = useSandboxHud((s) => s.chatOpen);
  const setOpen = useSandboxHud((s) => s.setChatOpen);
  // 쫓기거나 연타하는 동안은 상시 버튼을 줄인다. 펼쳐 둔 패널은 그대로 둔다
  const busy = useCatStore((s) => s.chasedSince !== null || s.patMash !== null);
  if (open) return <OpenChat onClose={() => setOpen(false)} />;
  if (busy) return null;
  return (
    <IconButton
      label="이모티콘·채팅"
      data-ui
      aria-expanded={false}
      className="pointer-events-auto"
      onClick={() => setOpen(true)}
    >
      <MessageCircle />
    </IconButton>
  );
}

function OpenChat({ onClose }: { onClose: () => void }) {
  const kind = useRoomStore((s) => s.kind);
  const chatLog = useRoomStore((s) => s.chatLog);
  const blocked = useRoomStore((s) => s.blocked);
  const visible = chatLog.filter((e) => !blocked.includes(e.from));
  const [menu, setMenu] = useState<{ id: string; name: string } | null>(null);
  const typing = useVisualViewportSize().height < KEYBOARD_UP_PX;
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    registerChatEl(ref.current);
    // 캔버스는 누름의 기본 동작을 막아 포커스가 저절로 빠지지 않는다. 그대로 두면 걷는 키가 입력창으로 간다
    const release = (e: PointerEvent) => {
      const { activeElement: el } = document;
      if (!(el instanceof HTMLElement) || !ref.current?.contains(el)) return;
      if (!(e.target instanceof Node) || !ref.current.contains(e.target)) el.blur();
    };
    document.addEventListener('pointerdown', release, true);
    return () => {
      registerChatEl(null);
      document.removeEventListener('pointerdown', release, true);
    };
  }, []);

  return (
    <section
      ref={ref}
      data-ui
      aria-label="채팅"
      className={cn(
        'pointer-events-auto relative flex min-h-0 flex-1 flex-col rounded-panel bg-panel/92 p-2 text-body text-fg shadow-sheet',
        'max-h-80 w-[min(300px,calc(var(--app-w,100vw)*0.36))] animate-fade-in touch-pan-y overflow-y-auto overscroll-contain',
        // 조이스틱을 잡는 엄지 자리
        !typing && 'mb-18',
      )}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.target instanceof HTMLElement) e.target.blur();
      }}
      // 누른 문구 버튼에 포커스가 남으면 스페이스를 누를 때마다 또 보낸다(detail 0은 키보드로 누른 것)
      onClick={(e) => {
        const { activeElement: el } = document;
        if (e.detail > 0 && el instanceof HTMLButtonElement) el.blur();
      }}
    >
      <IconButton
        label="채팅 접기"
        variant="ghost"
        // 흐림 마스크를 건 대화 목록이 뒤에 그려져 버튼을 덮지 않게 위로 올린다
        className="absolute top-0 right-0 z-1 text-fg-dim [&_svg]:size-4"
        onClick={onClose}
      >
        <X />
      </IconButton>
      {menu && (
        <PlayerMenu
          playerId={menu.id}
          nickname={menu.name}
          onClose={() => setMenu(null)}
          className="mr-9 mb-1.5 bg-panel-item shadow-none"
        />
      )}
      <ChatLog entries={visible} onName={(e) => setMenu({ id: e.from, name: e.name })} />
      {!typing && <BlockedList />}
      {!typing && <Picker />}
      {kind === 'friend' && <ChatInput />}
    </section>
  );
}

function ChatLog({
  entries,
  onName,
}: {
  entries: readonly ChatEntry[];
  onName: (entry: ChatEntry) => void;
}) {
  const selfId = useRoomStore((s) => s.selfId);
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
      className="flex min-h-5 flex-1 basis-16 touch-pan-y flex-col gap-1 overflow-y-auto overscroll-contain mask-t-from-[calc(100%-10px)] pt-2 pr-9 pl-1 text-body font-medium"
    >
      {entries.length === 0 && <li className="mt-auto text-fg-dim">아직 대화가 없어요</li>}
      {entries.map((e) => (
        <li key={e.key} className="break-words first:mt-auto">
          <button
            type="button"
            className={cn(
              'focus-ring relative cursor-pointer rounded-chip text-caption font-semibold',
              'before:absolute before:-inset-x-1 before:-inset-y-1',
              e.from === selfId ? 'text-accent' : 'text-fg-dim',
            )}
            onClick={() => onName(e)}
          >
            {e.name}
          </button>{' '}
          <span>{e.text}</span>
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
        className={cn(...BUTTON_BASE, 'self-start px-2 text-caption text-fg-dim underline')}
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
      <IconButton
        variant="ghost"
        label={tab === 'phrase' ? '이모티콘' : '문구'}
        className={cn(CHIP, 'w-11 [&_svg]:size-4.5')}
        onClick={() => setTab(tab === 'phrase' ? 'emote' : 'phrase')}
      >
        {tab === 'phrase' ? <Smile aria-hidden /> : <Type aria-hidden />}
      </IconButton>
      <div className="flex min-w-0 touch-pan-x [scrollbar-width:none] gap-1.5 overflow-x-auto overscroll-contain mask-r-from-[calc(100%-20px)] py-1.5 pr-5">
        {tab === 'phrase'
          ? PRESET_PHRASES.map((p) => (
              <GameButton
                key={p.id}
                variant="secondary"
                size="sm"
                className={cn(CHIP, 'px-3')}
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
                className={cn(CHIP, 'px-2.5 text-title')}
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
    <form onSubmit={submit} className="relative">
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
        className="h-11 border-0 bg-fg/12 pr-11 font-medium"
      />
      <IconButton
        type="submit"
        variant="ghost"
        label="보내기"
        disabled={!valid || cooling}
        className="absolute top-0 right-0 text-accent"
      >
        <Send aria-hidden />
      </IconButton>
    </form>
  );
}
