import {
  checkNickname,
  DEFAULT_OUTFIT,
  OUTFIT_ITEMS,
  type Gender,
  type Outfit,
  type PlayerProgress,
} from '@psv/shared';
import { Copy, Gauge, Info, KeyRound, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { getAudioSettings, setAudioSettings } from '@/audio/audio';
import { useXmasOpen } from '@/platform/xmasEvent';
import { usePrefsStore } from '@/store/prefs';
import { issueTransferCode, useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';
import { toast } from '@/ui/components/Toast';
import { HINTS } from '@/ui/hints/hints';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/shadcn/dialog';
import { Slider } from '@/ui/shadcn/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { NETWORK_ERROR_MESSAGE } from './codeInput';
import { GenderPicker, NicknameField } from './Onboarding';
import { TransferCodeDialog } from './TransferCode';

/** 어디서든 `useSessionStore.getState().setSettingsOpen(true)`로 연다. App이 한 번만 그린다 */
export function Settings() {
  const open = useSessionStore((s) => s.settingsOpen);
  const setOpen = useSessionStore((s) => s.setSettingsOpen);
  const [transferOpen, setTransferOpen] = useState(false);
  // 대화상자를 닫았다 열어도 방금 발급한 코드는 다시 보이게 여기 둔다
  const [issuedCode, setIssuedCode] = useState<string | null>(null);

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(40rem,calc(var(--app-w,100vw)-var(--safe-left)-var(--safe-right)-2rem))] gap-2 p-4">
          <DialogTitle>설정</DialogTitle>
          <DialogDescription className="sr-only">
            소리와 화면, 내 정보, 이전 코드, 도움말
          </DialogDescription>
          <Tabs defaultValue="sound" orientation="vertical" className="flex-row gap-4">
            <TabsList className="h-fit shrink-0 flex-col">
              <TabsTrigger value="sound">소리·화면</TabsTrigger>
              <TabsTrigger value="profile">내 정보</TabsTrigger>
              <TabsTrigger value="transfer">이전 코드</TabsTrigger>
              <TabsTrigger value="home">홈 화면</TabsTrigger>
              <TabsTrigger value="help">도움말</TabsTrigger>
            </TabsList>
            <div className="min-w-0 flex-1">
              <TabsContent value="sound">
                <SoundSettings />
                <FpsSetting />
              </TabsContent>
              <TabsContent value="profile">
                <ProfileSettings />
              </TabsContent>
              <TabsContent value="transfer">
                <TransferSettings
                  code={issuedCode}
                  onIssued={setIssuedCode}
                  onEnterCode={() => setTransferOpen(true)}
                />
              </TabsContent>
              <TabsContent value="home">
                <HomeScreenGuide />
              </TabsContent>
              <TabsContent value="help">
                <HelpList />
              </TabsContent>
            </div>
          </Tabs>
        </DialogContent>
      </Dialog>
      <TransferCodeDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        onApplied={() => setIssuedCode(null)}
      />
    </>
  );
}

function SoundSettings() {
  // 오디오 모듈이 설정의 주인이라 화면은 처음 값만 읽어 온다
  const [initial] = useState(getAudioSettings);
  const [muted, setMuted] = useState(initial.muted);
  const toggle = () => {
    setMuted(!muted);
    setAudioSettings({ muted: !muted });
  };
  return (
    <div className="flex flex-col gap-4">
      <GameButton
        variant="secondary"
        aria-pressed={!muted}
        onClick={toggle}
        className="self-start border-2 border-transparent aria-pressed:border-accent aria-pressed:bg-accent/15"
      >
        {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        {muted ? '소리 꺼짐' : '소리 켜짐'}
      </GameButton>
      <div className="flex flex-col gap-1">
        <span id="volume-label" className="text-body font-semibold">
          음량
        </span>
        <Slider
          aria-labelledby="volume-label"
          defaultValue={[Math.round(initial.volume * 100)]}
          onValueChange={([v]) => setAudioSettings({ volume: (v ?? 0) / 100 })}
          disabled={muted}
        />
      </div>
    </div>
  );
}

function FpsSetting() {
  const show = usePrefsStore((s) => s.showFps);
  const setPref = usePrefsStore((s) => s.set);
  return (
    <GameButton
      variant="secondary"
      aria-pressed={show}
      onClick={() => setPref('showFps', !show)}
      className="mt-4 border-2 border-transparent aria-pressed:border-accent aria-pressed:bg-accent/15"
    >
      <Gauge aria-hidden />
      {show ? 'FPS 표시 켜짐' : 'FPS 표시 꺼짐'}
    </GameButton>
  );
}

function fitOutfitToGender(outfit: Outfit, gender: Gender): Outfit {
  const fits = (id: string | null) => {
    const item = OUTFIT_ITEMS.find((i) => i.id === id);
    return !item || item.gender === 'any' || item.gender === gender;
  };
  return {
    top: fits(outfit.top) ? outfit.top : DEFAULT_OUTFIT.top,
    bottom: fits(outfit.bottom) ? outfit.bottom : DEFAULT_OUTFIT.bottom,
    hat: fits(outfit.hat) ? outfit.hat : DEFAULT_OUTFIT.hat,
  };
}

function ProfileSettings() {
  const progress = useProgressStore((s) => s.progress);
  const update = useProgressStore((s) => s.update);
  const [nickname, setNickname] = useState(progress?.nickname ?? '');
  if (!progress)
    return <p className="text-body font-medium text-fg-dim">아직 주민 등록 전이에요.</p>;

  const trimmed = nickname.trim();
  const canRename = trimmed !== progress.nickname && checkNickname(trimmed) === null;
  const rename = () => {
    update((p) => ({ ...p, nickname: trimmed }));
    toast.success('닉네임을 바꿨어요');
  };
  const changeGender = (gender: Gender) => {
    if (gender === progress.gender) return;
    update((p): PlayerProgress => ({ ...p, gender, outfit: fitOutfitToGender(p.outfit, gender) }));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <NicknameField value={nickname} onChange={setNickname} />
        </div>
        <GameButton disabled={!canRename} onClick={rename} className="mt-7 shrink-0">
          바꾸기
        </GameButton>
      </div>
      <span className="text-body font-semibold">성별</span>
      <GenderPicker value={progress.gender} onChange={changeGender} />
    </div>
  );
}

function TransferSettings({
  code,
  onIssued,
  onEnterCode,
}: {
  code: string | null;
  onIssued: (code: string) => void;
  onEnterCode: () => void;
}) {
  const hasProgress = useProgressStore((s) => s.progress !== null);
  const [busy, setBusy] = useState(false);

  const issue = async () => {
    setBusy(true);
    const res = await issueTransferCode();
    setBusy(false);
    if (res.ok) onIssued(res.data);
    else if (res.error === 'NETWORK') toast.error(NETWORK_ERROR_MESSAGE);
    else toast.error('코드를 발급하지 못했어요. 잠시 뒤 다시 해 주세요');
  };
  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success('코드를 복사했어요');
    } catch {
      toast.error('복사하지 못했어요. 코드를 적어 두세요');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-body font-medium text-fg-dim break-keep">
        다른 기기나 홈 화면 앱에서 이 코드를 넣으면 지금 진행을 그대로 이어 갈 수 있어요.
      </p>
      {code && (
        <div className="flex items-center gap-2">
          <output
            aria-label="발급한 이전 코드"
            className="flex h-12 flex-1 items-center justify-center rounded-ui border border-line bg-panel-item font-mono text-title font-extrabold tracking-[0.2em]"
          >
            {code.slice(0, 4)}-{code.slice(4)}
          </output>
          <GameButton variant="secondary" onClick={() => void copy()} className="shrink-0">
            <Copy aria-hidden />
            복사
          </GameButton>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <GameButton disabled={!hasProgress || busy} onClick={() => void issue()}>
          <RefreshCw aria-hidden />
          {busy ? '발급 중…' : code ? '재발급' : '코드 발급'}
        </GameButton>
        <GameButton variant="secondary" onClick={onEnterCode}>
          <KeyRound aria-hidden />
          코드 입력
        </GameButton>
      </div>
      <p className="text-caption font-medium text-danger">재발급하면 이전 코드는 못 써요.</p>
    </div>
  );
}

function HomeScreenGuide() {
  return (
    <div className="flex flex-col gap-2 text-body font-medium break-keep">
      <p>
        <b className="font-extrabold">아이폰</b>: 사파리 아래쪽 공유 버튼 →{' '}
        <b className="font-extrabold">홈 화면에 추가</b>
      </p>
      <p>
        <b className="font-extrabold">안드로이드</b>: 크롬 오른쪽 위 메뉴(⋮) →{' '}
        <b className="font-extrabold">홈 화면에 추가</b>
      </p>
      <p className="text-fg-dim">주소창 없이 전체 화면으로 즐길 수 있어요.</p>
      <p className="flex gap-2 rounded-ui border border-line bg-fg/8 px-3 py-2 text-caption text-fg-dim">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          홈 화면 앱은 사파리와 저장 공간이 달라요. 사파리에서 하던 진행을 옮기려면{' '}
          <b className="font-extrabold text-fg">이전 코드</b>를 쓰세요.
        </span>
      </p>
    </div>
  );
}

/** 마을에서 한 번씩 뜨는 안내를 다시 본다 */
function HelpList() {
  const eventOpen = useXmasOpen();
  return (
    <ul
      aria-label="도움말"
      className="flex max-h-60 touch-pan-y flex-col gap-1.5 overflow-y-auto overscroll-contain"
    >
      {HINTS.filter((h) => eventOpen || !h.event).map((h) => (
        <li
          key={h.id}
          className="rounded-ui border border-line px-3 py-1.5 text-body font-medium break-keep"
        >
          {h.text}
        </li>
      ))}
    </ul>
  );
}
