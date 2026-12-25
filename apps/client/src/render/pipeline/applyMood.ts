import { Vector3 } from 'three';
import { installChunks } from './chunks';
import { MAX_LAMPS, writeDisplay, writeLight, type Mood } from './mood';
import { values } from './uniforms';

const sun = new Vector3();
let shownMood: Mood | null = null;

/** 분위기를 셰이더 값으로 옮긴다. 이미 걸린 분위기면 아무 일도 하지 않는다 */
export function applyMood(mood: Mood): void {
  if (mood === shownMood) return;
  shownMood = mood;
  // 카메라 맞은편 위(뷰 공간). 카메라가 어디를 보든 윤곽 쪽이 밝게 남는다
  values.rimDir.set([0, 0.5, -0.866]);
  sun.fromArray(mood.sun.dir).normalize().toArray(values.sunDir);
  writeLight(values.sunColor, 0, mood.sun.color, mood.sun.power);
  writeLight(values.sky, 0, mood.sky.color, mood.sky.power);
  writeLight(values.bounce, 0, mood.bounce.color, mood.bounce.power);
  writeLight(values.rim, 0, mood.rim.color, mood.rim.power);
  writeLight(values.fill, 0, mood.fill.color, mood.fill.power);
  writeLight(values.fur, 0, mood.fur.color, mood.fur.power);
  writeLight(values.people, 0, mood.people.color, mood.people.power);
  values.people[3] = mood.leaf;
  const count = Math.min(mood.lamps.length, MAX_LAMPS);
  values.grade.set([count, mood.grade.exposure, mood.grade.saturation, mood.grade.knee]);
  for (let i = 0; i < MAX_LAMPS; i++) {
    const l = mood.lamps[i];
    const at = (i >> 2) * 16 + (i & 3);
    values.lampAt[at] = l?.x ?? 0;
    // 네 등 묶음의 빈자리는 빛이 닿지 않게 멀리 둔다
    values.lampAt[at + 4] = l?.y ?? 1000;
    values.lampAt[at + 8] = l?.z ?? 0;
    values.lampAt[at + 12] = l ? 1 / (l.radius * l.radius) : 1;
  }
  values.world[1] = mood.wind;
  values.world[2] = mood.sparkle;
  values.world[3] = mood.glow.power;
  values.air.set([mood.glow.halo, mood.air.clouds, mood.air.stars, mood.air.glowPower]);
  writeDisplay(values.zenith, 0, mood.air.zenith);
  writeDisplay(values.horizon, 0, mood.air.horizon);
  writeDisplay(values.airGlow, 0, mood.air.glow);
  writeDisplay(values.cloud, 0, mood.air.cloudColor);
  writeDisplay(values.disc, 0, mood.air.disc);
  values.disc[3] = mood.air.discSize;
}

/** 본 화면과 따로 그리는 그림(가구 썸네일). 그림자 지도 없이 이 빛으로 그리고 본 화면의 값을 되돌린다 */
export function withStandaloneLight(mood: Mood, draw: () => void): void {
  installChunks();
  const before = shownMood;
  const texel = values.texel.slice();
  applyMood(mood);
  values.texel.fill(0);
  try {
    draw();
  } finally {
    values.texel.set(texel);
    if (before) applyMood(before);
  }
}
