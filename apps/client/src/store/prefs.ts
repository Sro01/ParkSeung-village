import { create } from 'zustand';
import type { QualityChoice } from '@/render/quality';

export const PREFS_KEY = 'psv.prefs.v1';

interface Prefs {
  showBiteMarks: boolean;
  /** 3D 화면 위쪽의 fps 숫자 */
  showFps: boolean;
  /** 3D 화질. auto는 기기 속도에 맞춰 스스로 바뀐다 */
  quality: QualityChoice;
  /** 마지막 줌 거리(m). 범위 제한은 카메라 쪽이 한다 */
  cameraDistance: number;
  /** 마을을 1인칭으로 본다 */
  firstPerson: boolean;
  /** 최근 씅질이 찾기에서 숨었던 자리(map.hideSpots 인덱스) */
  recentHideSpots: number[];
  /** 이미 본 처음 안내의 id */
  seenHints: string[];
}

interface PrefsState extends Prefs {
  set<K extends keyof Prefs>(key: K, value: Prefs[K]): void;
}

const DEFAULTS: Prefs = {
  showBiteMarks: true,
  showFps: true,
  quality: 'auto',
  cameraDistance: 6.5,
  firstPerson: false,
  recentHideSpots: [],
  seenHints: [],
};

const VALID: { [K in keyof Prefs]: (v: unknown) => v is Prefs[K] } = {
  showBiteMarks: (v): v is boolean => typeof v === 'boolean',
  showFps: (v): v is boolean => typeof v === 'boolean',
  quality: (v): v is QualityChoice => v === 'auto' || v === 'low' || v === 'mid' || v === 'high',
  cameraDistance: (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
  firstPerson: (v): v is boolean => typeof v === 'boolean',
  recentHideSpots: (v): v is number[] =>
    Array.isArray(v) && v.every((i) => Number.isInteger(i) && (i as number) >= 0),
  seenHints: (v): v is string[] => Array.isArray(v) && v.every((i) => typeof i === 'string'),
};

const KEYS = Object.keys(DEFAULTS) as (keyof Prefs)[];

type Raw = Partial<Record<keyof Prefs, unknown>>;

/** 키마다 따로 읽는다: 손상·누락된 키만 기본값 */
function readPrefs(saved: Raw): Prefs {
  const out = { ...DEFAULTS };
  const keep = <K extends keyof Prefs>(key: K) => {
    const v = saved[key];
    if (VALID[key](v)) out[key] = v;
  };
  KEYS.forEach(keep);
  return out;
}

function loadPrefs(): Prefs {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) return readPrefs(parsed as Raw);
  } catch {
    // 손상된 값은 기본값으로 돌아간다
  }
  return readPrefs({});
}

export const usePrefsStore = create<PrefsState>()((set, get) => ({
  ...loadPrefs(),
  set(key, value) {
    set({ [key]: value } as Pick<Prefs, typeof key>);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(readPrefs(get())));
    } catch {
      // 저장소가 막힌 브라우저에서는 이번 접속 동안만 유지된다
    }
  },
}));

/** 1인칭 ↔ 3인칭 */
export function toggleView(): void {
  const { firstPerson, set } = usePrefsStore.getState();
  set('firstPerson', !firstPerson);
}
