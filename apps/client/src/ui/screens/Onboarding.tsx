import {
  checkNickname,
  NICKNAME_MAX_LENGTH,
  NICKNAME_MIN_LENGTH,
  type Gender,
  type NicknameProblem,
} from '@psv/shared';
import { Check, KeyRound } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { startNewProgress } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { Panel } from '@/ui/components/Panel';
import { TransferCodeDialog } from './TransferCode';

const LENGTH_HINT = `${NICKNAME_MIN_LENGTH}~${NICKNAME_MAX_LENGTH}자`;

const NICKNAME_MESSAGES: Record<NicknameProblem, string> = {
  tooShort: `닉네임은 ${LENGTH_HINT}로 지어 주세요`,
  tooLong: `닉네임은 ${LENGTH_HINT}로 지어 주세요`,
  invalidChar: '줄바꿈이나 보이지 않는 글자는 쓸 수 없어요',
  banned: '쓸 수 없는 말이 들어 있어요',
  impersonation: '이장님 이름은 쓸 수 없어요',
};

/** 닉네임 입력칸. 비어 있을 때는 길이 안내만, 입력이 있으면 검증 결과를 보여 준다 */
export function NicknameField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const problem = value === '' ? null : checkNickname(value);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-body font-semibold">
        닉네임
      </label>
      <GameInput
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`${LENGTH_HINT}, 예: 북어장인`}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-invalid={problem !== null}
        aria-describedby={`${id}-msg`}
      />
      {problem ? (
        <p id={`${id}-msg`} role="alert" className="min-h-4 text-caption font-semibold text-danger">
          {NICKNAME_MESSAGES[problem]}
        </p>
      ) : (
        <p id={`${id}-msg`} className="min-h-4 text-caption font-medium text-fg-mute">
          {LENGTH_HINT}, 다른 주민에게 보이는 이름이에요
        </p>
      )}
    </div>
  );
}

const GENDER_LABELS: Record<Gender, string> = { male: '남자', female: '여자' };

/** 선택 표시는 노란 테두리 + 체크(노란 채움은 주 행동 버튼 몫) */
export function GenderPicker({
  value,
  onChange,
}: {
  value: Gender | null;
  onChange: (gender: Gender) => void;
}) {
  return (
    <div role="group" aria-label="성별" className="grid grid-cols-2 gap-2">
      {(Object.keys(GENDER_LABELS) as Gender[]).map((g) => {
        const selected = value === g;
        return (
          <GameButton
            key={g}
            variant="secondary"
            aria-pressed={selected}
            onClick={() => onChange(g)}
            className={cn(
              'border-2',
              selected ? 'border-accent bg-accent/15' : 'border-transparent text-fg-dim',
            )}
          >
            {selected && <Check className="text-accent" strokeWidth={3} aria-hidden />}
            {GENDER_LABELS[g]}
          </GameButton>
        );
      })}
    </div>
  );
}

export function Onboarding() {
  const goTo = useSessionStore((s) => s.goTo);
  const [nickname, setNickname] = useState('');
  const [gender, setGender] = useState<Gender | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const ready = gender !== null && checkNickname(nickname) === null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    startNewProgress(nickname, gender);
    goTo('lobby');
  };

  return (
    // 가상 키보드가 올라와 보이는 높이가 줄면 입력칸까지 굴려 볼 수 있게 이 상자만 세로 스크롤을 연다
    <div className="flex h-full touch-pan-y overflow-y-auto overscroll-contain">
      {/* 폭 740px 이하(작은 폰 가로)에서는 두 열을 좁혀 가로 스크롤 없이 들어오게 한다 */}
      <div className="m-auto flex w-full max-w-3xl items-center justify-center gap-8 p-3 max-[740px]:gap-4">
        <div className="flex w-64 min-w-0 shrink flex-col items-center gap-2 text-center max-[740px]:w-56">
          <img
            src="/icons/icon-192.png"
            alt=""
            className="size-20 rounded-panel shadow-sheet max-[740px]:size-16 [@media(max-height:340px)]:hidden"
          />
          <h1 className="text-outline text-display font-extrabold text-white">박승마을</h1>
          <p className="text-body font-medium text-fg-dim break-keep">
            박씅질 이장님이 기다리고 있어요
          </p>
          <GameButton
            variant="ghost"
            onClick={() => setTransferOpen(true)}
            className="px-2 font-medium text-fg-dim underline underline-offset-4"
          >
            <KeyRound aria-hidden />
            이미 하던 진행이 있어요
          </GameButton>
          <p className="text-caption font-medium text-fg-mute break-keep">
            브라우저 데이터를 지우면 진행이 사라져요. 설정에서 이전 코드를 발급해 두세요.
          </p>
        </div>

        <Panel
          title="주민 등록"
          className="w-[22rem] min-w-0 shrink gap-2 p-4 max-[740px]:w-[17rem] max-[740px]:p-3"
        >
          <form onSubmit={submit} className="flex flex-col gap-2">
            <NicknameField value={nickname} onChange={setNickname} />
            <GenderPicker value={gender} onChange={setGender} />
            <p className="text-caption font-medium text-fg-mute break-keep [@media(max-height:340px)]:hidden">
              처음엔 기본 긴팔·긴바지를 입어요. 옷은 북어로 바꿀 수 있어요.
            </p>
            <GameButton type="submit" size="lg" disabled={!ready} className="mt-1">
              시작하기
            </GameButton>
          </form>
        </Panel>
      </div>

      <TransferCodeDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        onApplied={() => goTo('lobby')}
      />
    </div>
  );
}
