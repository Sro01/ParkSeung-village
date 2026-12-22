import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { UI_ATTR } from '@/input/actions';
import { createLabelLayer, labelScale, projectToScreen, titleFor } from './labels';

function camera() {
  const cam = new PerspectiveCamera(50, 844 / 390, 0.1, 300);
  cam.position.set(0, 2, 10);
  cam.lookAt(0, 2, 0);
  cam.updateMatrixWorld();
  return cam;
}

function viewProj(cam: PerspectiveCamera) {
  return new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
}

describe('projectToScreen', () => {
  const cam = camera();
  const vp = viewProj(cam);
  const out = { x: 0, y: 0, distance: 0 };

  it('정면 점은 화면 가운데', () => {
    expect(projectToScreen(new Vector3(0, 2, 0), vp, cam.position, 844, 390, out)).toBe(true);
    expect(out.x).toBeCloseTo(422);
    expect(out.y).toBeCloseTo(195);
    expect(out.distance).toBeCloseTo(10);
  });

  it('위쪽 점은 화면 위(y가 작다)', () => {
    projectToScreen(new Vector3(0, 3, 0), vp, cam.position, 844, 390, out);
    expect(out.y).toBeLessThan(195);
  });

  it('카메라 뒤는 숨김', () => {
    expect(projectToScreen(new Vector3(0, 2, 20), vp, cam.position, 844, 390, out)).toBe(false);
  });

  it('화면 밖(옆으로 멀리)은 숨김', () => {
    expect(projectToScreen(new Vector3(100, 2, 0), vp, cam.position, 844, 390, out)).toBe(false);
  });
});

describe('labelScale', () => {
  it('가까우면 1, 멀수록 작아지고 상한 밖은 0', () => {
    expect(labelScale(5)).toBe(1);
    expect(labelScale(20)).toBeLessThan(1);
    expect(labelScale(20)).toBeGreaterThan(0);
    expect(labelScale(40)).toBe(0);
  });
});

describe('titleFor', () => {
  it('친밀도 단계 이름, 7단계는 집사', () => {
    expect(titleFor(1)).toEqual({ name: '낯선 주민', top: false });
    expect(titleFor(7)).toEqual({ name: '집사', top: true });
    expect(titleFor(99).name).toBe('집사');
  });
});

describe('createLabelLayer', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('채팅 문구는 글자로만 들어간다(HTML 주입 없음)', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const layer = createLabelLayer(container, camera());
    layer.upsert('a', { nickname: '<b>철수</b>', level: 1 });
    layer.say('a', '<img src=x onerror=alert(1)>', 'chat', 0);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.textContent).toContain('<b>철수</b>');
    layer.dispose();
    expect(container.childElementCount).toBe(0);
  });

  it('이름표에 data-ui, 탭하면 onTapName(id)', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const layer = createLabelLayer(container, camera());
    const onTap = vi.fn();
    layer.onTapName(onTap);
    layer.upsert('a', { nickname: '영희', level: 7 });
    const tag = container.querySelector(`[${UI_ATTR}]`);
    expect(tag).not.toBeNull();
    tag?.dispatchEvent(new Event('click', { bubbles: true }));
    expect(onTap).toHaveBeenCalledWith('a');
    expect(container.textContent).toContain('집사');
    layer.dispose();
  });

  it('말풍선은 시간이 지나면 사라지고, 보이지 않는 주민의 표는 숨긴다', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const cam = camera();
    const layer = createLabelLayer(container, cam);
    layer.upsert('a', { nickname: '영희', level: 2 });
    layer.say('a', '애옹', 'phrase', 1000);
    const at = new Vector3(0, 2, 0);
    layer.update((id, out) => (id === 'a' ? (out.copy(at), true) : false), 1500, {
      width: 844,
      height: 390,
    });
    const bubble = container.querySelector<HTMLElement>('[data-bubble]');
    expect(bubble?.style.display).not.toBe('none');
    layer.update((_, out) => (out.copy(at), true), 1000 + 60_000, { width: 844, height: 390 });
    expect(bubble?.style.display).toBe('none');
    layer.update(() => false, 1000 + 60_001, { width: 844, height: 390 });
    const label = container.querySelector<HTMLElement>('[data-label]');
    expect(label?.style.display).toBe('none');
    layer.dispose();
  });

  it('가까이 확대해 머리가 화면 위로 나가도 내 이름표와 말풍선은 남고, 먼 주민 것은 숨긴다', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const layer = createLabelLayer(container, camera());
    layer.upsert('me', { nickname: '나', level: 2 });
    layer.upsert('near', { nickname: '옆', level: 2 });
    layer.upsert('far', { nickname: '멀리', level: 2 });
    layer.say('me', '안녕', 'phrase', 0);
    const at: Record<string, Vector3> = {
      me: new Vector3(0, 4, 9),
      near: new Vector3(0, 4, 8),
      far: new Vector3(0, 9, 0),
    };
    const show = () => {
      layer.update((id, out) => (out.copy(at[id]!), true), 100, { width: 844, height: 390 }, 'me');
      return [...container.querySelectorAll<HTMLElement>('[data-label]')].map(
        (e) => e.style.display !== 'none',
      );
    };
    expect(show()).toEqual([true, true, false]);
    expect(container.querySelector<HTMLElement>('[data-bubble]')?.style.display).toBe('block');
    // 바짝 당겨 내려다보면 머리가 카메라 뒤로 넘어간다: 내 것만 남는다
    at.me!.z = 10.5;
    at.near!.z = 10.5;
    expect(show()).toEqual([true, false, false]);
    layer.dispose();
  });

  it('badge를 주면 이름표 아래에 한 줄 붙고, 빼면 사라진다', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const layer = createLabelLayer(container, camera());
    layer.upsert('a', { nickname: '영희', level: 2, badge: '쫓기는 중' });
    const badge = container.querySelector<HTMLElement>('[data-badge]');
    expect(badge?.textContent).toBe('쫓기는 중');
    expect(badge?.style.display).not.toBe('none');
    layer.upsert('a', { nickname: '영희', level: 2 });
    expect(badge?.style.display).toBe('none');
    layer.dispose();
  });

  it('setVisible(false)면 층 전체를 숨긴다(미니게임이 위에 떠 프레임 갱신이 멈춘 동안)', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const layer = createLabelLayer(container, camera());
    layer.upsert('a', { nickname: '영희', level: 2 });
    const root = container.firstElementChild as HTMLElement;
    layer.setVisible(false);
    expect(root.style.display).toBe('none');
    layer.setVisible(true);
    expect(root.style.display).not.toBe('none');
    layer.dispose();
  });
});
