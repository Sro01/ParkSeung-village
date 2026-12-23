import { useEffect, useState } from 'react';
import { affinityProgress } from '@psv/game-core';
import { AFFINITY_LEVELS } from '@psv/shared';
import { UI_ATTR, ZOOM_INPUT_TUNING } from '@/input/actions';
import { CAMERA_TUNING, clampZoom } from '@/render/followCamera';
import { usePrefsStore } from '@/store/prefs';
import { useProgressStore } from '@/store/progress';

// 개발 모드 전용 조정 창(F9). 바꾼 값은 이 브라우저에만 남는다
const STORAGE_KEY = 'psv.devTuning.v1';

interface Field {
  target: Record<string, number>;
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
}

const FIELDS: Field[] = [
  { target: CAMERA_TUNING, key: 'zoomMin', label: '최소 거리(m)', min: 0.5, max: 6, step: 0.1 },
  { target: CAMERA_TUNING, key: 'zoomMax', label: '최대 거리(m)', min: 6, max: 40, step: 0.5 },
  {
    target: CAMERA_TUNING,
    key: 'nearZoomFrom',
    label: '시선 낮추기 시작(m)',
    min: 1,
    max: 8,
    step: 0.1,
  },
  {
    target: CAMERA_TUNING,
    key: 'nearLookHeight',
    label: '가장 가까울 때 시선 높이(m)',
    min: 0.2,
    max: 1.6,
    step: 0.05,
  },
  {
    target: ZOOM_INPUT_TUNING,
    key: 'trackpadPerPx',
    label: '트랙패드 핀치 감도',
    min: 0.001,
    max: 0.05,
    step: 0.001,
  },
  {
    target: ZOOM_INPUT_TUNING,
    key: 'wheelPerPx',
    label: '마우스 휠 감도',
    min: 0.0002,
    max: 0.01,
    step: 0.0002,
  },
  {
    target: ZOOM_INPUT_TUNING,
    key: 'touchPower',
    label: '터치 핀치 배수',
    min: 0.5,
    max: 4,
    step: 0.1,
  },
];

const id = (f: Field) => `${f.target === CAMERA_TUNING ? 'camera' : 'input'}.${f.key}`;
const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [id(f), f.target[f.key]!]));

function snapshot(): Record<string, number> {
  return Object.fromEntries(FIELDS.map((f) => [id(f), f.target[f.key]!]));
}

function apply(values: Record<string, unknown>) {
  for (const f of FIELDS) {
    const v = values[id(f)];
    if (typeof v === 'number' && Number.isFinite(v)) f.target[f.key] = v;
  }
  // 범위가 바뀌면 지금 거리도 새 범위 안으로 옮긴다(카메라가 저장값 변화를 다음 프레임에 따른다)
  const prefs = usePrefsStore.getState();
  const clamped = clampZoom(prefs.cameraDistance);
  if (clamped !== prefs.cameraDistance) prefs.set('cameraDistance', clamped);
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
  } catch {
    // 저장소가 막혀 있으면 이번 접속 동안만 유지된다
  }
}

function loadSaved() {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) apply(parsed as Record<string, unknown>);
  } catch {
    // 손상된 값은 무시한다
  }
}

// 이 모듈은 앱 시작 때 한 번 불려 오므로, 저장해 둔 값을 바로 적용한다
loadSaved();

const MAX_LEVEL = AFFINITY_LEVELS.at(-1)!;

/** 마지막 단계로 올린다. 건너뛴 단계의 씅코인 보너스는 주지 않고, 나중에도 다시 나오지 않게 받은 것으로 둔다 */
function maxAffinity() {
  useProgressStore.getState().update((p) => ({
    ...p,
    affinityPoints: Math.max(p.affinityPoints, MAX_LEVEL.minPoints),
    affinityBonusLevel: MAX_LEVEL.level,
  }));
}

export default function DevTuningPanel() {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(snapshot);
  const [copied, setCopied] = useState(false);
  const distance = usePrefsStore((s) => s.cameraDistance);

  const points = useProgressStore((s) => s.progress?.affinityPoints);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'F9') return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!open) return null;

  const change = (next: Record<string, number>) => {
    apply(next);
    save();
    setValues(snapshot());
    setCopied(false);
  };

  const copy = () => {
    void navigator.clipboard
      .writeText(JSON.stringify(snapshot(), null, 2))
      .then(() => setCopied(true));
  };

  return (
    <div
      {...{ [UI_ATTR]: '' }}
      className="pointer-events-auto fixed top-2 left-2 z-[1000] w-80 rounded-lg border border-white/20 bg-black/80 p-3 text-xs text-white shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between">
        <strong>조정 (F9)</strong>
        <span className="tabular-nums opacity-80">지금 거리 {distance.toFixed(2)}m</span>
      </div>
      {FIELDS.map((f) => {
        const key = id(f);
        const v = values[key]!;
        return (
          <label key={key} className="mb-2 block">
            <span className="flex justify-between">
              <span>{f.label}</span>
              <span className="tabular-nums">{Number(v.toFixed(4))}</span>
            </span>
            <input
              type="range"
              className="w-full"
              min={f.min}
              max={f.max}
              step={f.step}
              value={v}
              onChange={(e) => change({ ...values, [key]: Number(e.target.value) })}
            />
          </label>
        );
      })}
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded bg-white/15 px-2 py-1"
          onClick={() => change(DEFAULTS)}
        >
          기본값
        </button>
        <button type="button" className="rounded bg-white/15 px-2 py-1" onClick={copy}>
          {copied ? '복사됨' : '값 복사'}
        </button>
      </div>
      {points !== undefined && (
        <div className="mt-3 flex items-center justify-between border-t border-white/20 pt-2">
          <span className="tabular-nums">
            친밀도 {points} · {affinityProgress(points).level.name}
          </span>
          <button
            type="button"
            className="rounded bg-white/15 px-2 py-1 disabled:opacity-40"
            disabled={points >= MAX_LEVEL.minPoints}
            onClick={maxAffinity}
          >
            친밀도 MAX
          </button>
        </div>
      )}
    </div>
  );
}
