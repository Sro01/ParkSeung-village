export interface PresetPhrase {
  id: string;
  text: string;
}

export const PRESET_PHRASES: readonly PresetPhrase[] = [
  { id: 'meow', text: '애옹' },
  { id: 'hi', text: '안녕!' },
  { id: 'thanks', text: '고마워' },
  { id: 'lol', text: 'ㅋㅋㅋ' },
  { id: 'askBugeo', text: '북어 있음?' },
  { id: 'patTogether', text: '같이 팡팡하자' },
  { id: 'whereCat', text: '씅질이 어딨어?' },
  { id: 'catHere', text: '이장님 여기 계심!' },
  { id: 'help', text: '살려줘 쫓기는 중' },
  { id: 'followMe', text: '따라와!' },
  { id: 'cute', text: '귀여워 ㅠㅠ' },
  { id: 'sorry', text: '미안!' },
  { id: 'wow', text: '대박' },
  { id: 'playGame', text: '미니게임 하자' },
  { id: 'bye', text: '잘 가~' },
];

export type EmoteClip = 'wave' | 'sit' | 'cheer' | 'pat';

export interface EmoteDef {
  id: string;
  glyph: string;
  clip?: EmoteClip;
}

export const EMOTES: readonly EmoteDef[] = [
  { id: 'laugh', glyph: '😹' },
  { id: 'fish', glyph: '🐟' },
  { id: 'angry', glyph: '💢' },
  { id: 'heart', glyph: '❤️' },
  { id: 'meow', glyph: '애옹' },
  { id: 'sleepy', glyph: '💤' },
  { id: 'wave', glyph: '👋', clip: 'wave' },
  { id: 'sit', glyph: '🪑', clip: 'sit' },
  { id: 'cheer', glyph: '🎉', clip: 'cheer' },
  { id: 'pangpang', glyph: '🍑', clip: 'pat' },
];
