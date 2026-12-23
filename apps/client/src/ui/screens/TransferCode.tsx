import { normalizeCode, TRANSFER_CODE_LENGTH } from '@psv/shared';
import { useId, useState, type FormEvent } from 'react';
import type { ApiError } from '@/net/api';
import { applyTransferCode, useProgressStore } from '@/store/progress';
import { GameButton } from '@/ui/components/GameButton';
import { GameInput } from '@/ui/components/GameInput';
import { toast } from '@/ui/components/Toast';
import { codeInputProblem, NETWORK_ERROR_MESSAGE } from './codeInput';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/shadcn/dialog';

const REQUEST_ERRORS: Partial<Record<ApiError, string>> = {
  INVALID_CODE: '없는 코드예요. 다시 확인해 주세요',
  NETWORK: NETWORK_ERROR_MESSAGE,
  RATE_LIMITED: '코드를 너무 자주 넣었어요. 잠시 뒤 다시 해 주세요',
};

export function TransferCodeDialog({
  open,
  onOpenChange,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* 닫았다 다시 열면 입력이 비도록 내용은 열릴 때마다 새로 만든다 */}
        <TransferCodeForm
          onApplied={() => {
            onOpenChange(false);
            onApplied?.();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function TransferCodeForm({ onApplied }: { onApplied: () => void }) {
  const id = useId();
  const hasLocal = useProgressStore((s) => s.progress !== null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const problem = codeInputProblem(input, TRANSFER_CODE_LENGTH, '코드');
  const code = normalizeCode(input, TRANSFER_CODE_LENGTH);
  const message = problem ?? requestError;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code || busy) return;
    setBusy(true);
    setRequestError(null);
    const res = await applyTransferCode(code);
    setBusy(false);
    if (res.ok) {
      toast.success(`${res.data.nickname}님의 진행을 불러왔어요!`);
      onApplied();
    } else {
      setRequestError(REQUEST_ERRORS[res.error] ?? '불러오지 못했어요. 잠시 뒤 다시 해 주세요');
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <DialogHeader>
        <DialogTitle>이전 코드 입력</DialogTitle>
        <DialogDescription>
          다른 기기나 브라우저의 설정에서 발급한 {TRANSFER_CODE_LENGTH}자리 코드를 넣어 주세요.
        </DialogDescription>
      </DialogHeader>
      {hasLocal && (
        <p className="rounded-ui border border-line bg-fg/8 px-3 py-2 text-caption font-medium text-fg-dim">
          지금 기기의 진행과 합쳐집니다. 씅코인·친밀도는 큰 쪽을, 도감·옷은 모두 남겨요.
        </p>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="sr-only">
          이전 코드
        </label>
        <div className="flex gap-2">
          <GameInput
            id={id}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setRequestError(null);
            }}
            placeholder="예: ABCD-2345"
            maxLength={TRANSFER_CODE_LENGTH + 4}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="go"
            aria-invalid={message !== null}
            aria-describedby={`${id}-msg`}
            className="font-mono tracking-[0.2em] uppercase"
          />
          <GameButton type="submit" disabled={!code || busy} className="shrink-0">
            {busy ? '불러오는 중…' : '불러오기'}
          </GameButton>
        </div>
        <p
          id={`${id}-msg`}
          role={message ? 'alert' : undefined}
          className={
            message
              ? 'min-h-4 text-caption font-semibold text-danger'
              : 'min-h-4 text-caption font-medium text-fg-mute'
          }
        >
          {message ?? '소문자·띄어쓰기·하이픈은 그대로 넣어도 돼요'}
        </p>
      </div>
    </form>
  );
}
