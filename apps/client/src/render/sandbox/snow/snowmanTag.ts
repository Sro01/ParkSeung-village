import type { Snowman } from '@psv/shared';
import { Matrix4, Vector3, type Camera } from 'three';
import { shortName } from '@/text/shortName';
import { projectToScreen } from '../labels';

const NAMES_SHOWN = 3;
const NAME_MAX = 8;

/** "가람·나래의 눈사람". 많으면 뒤는 줄인다 */
export function makersText(builders: readonly string[]): string {
  const names = builders.slice(0, NAMES_SHOWN).map((n) => shortName(n, NAME_MAX));
  const rest = builders.length - names.length;
  return `${names.join('·')}${rest > 0 ? ` 외 ${rest}명` : ''}의 눈사람`;
}

export interface SnowmanTag {
  /** 이 눈사람 위에 이름표를 띄운다. null이면 숨긴다. topY = 머리 위 높이 */
  update(snowman: Snowman | null, topY: number, size: { width: number; height: number }): void;
  dispose(): void;
}

/** 가장 가까운 눈사람 하나에만 붙는 만든 사람 이름표 */
export function createSnowmanTag(container: HTMLElement, camera: Camera): SnowmanTag {
  const el = document.createElement('div');
  el.setAttribute('data-testid', 'snowman-tag');
  el.style.cssText =
    'position:absolute;left:0;top:0;display:none;padding:2px 8px;border-radius:10px;pointer-events:none;' +
    'background:var(--color-glass);border:1px solid var(--color-line);color:var(--color-fg);white-space:nowrap;' +
    'font:600 12px/16px var(--font-sans);text-shadow:0 1px 2px rgb(0 0 0 / 0.6);z-index:var(--z-labels, 0);will-change:transform;';
  container.append(el);
  const viewProj = new Matrix4();
  const world = new Vector3();
  const screen = { x: 0, y: 0, distance: 0 };
  let transform = '';
  let shown = false;

  return {
    update(snowman, topY, size) {
      let visible = snowman !== null;
      if (snowman) {
        viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        world.set(snowman.x, topY, snowman.z);
        visible = projectToScreen(
          world,
          viewProj,
          camera.position,
          size.width,
          size.height,
          screen,
        );
      }
      if (visible !== shown) {
        shown = visible;
        el.style.display = visible ? 'block' : 'none';
      }
      if (!visible || !snowman) return;
      const text = makersText(snowman.builders);
      if (el.textContent !== text) el.textContent = text;
      const next = `translate(${Math.round(screen.x)}px,${Math.round(screen.y)}px) translate(-50%,-100%)`;
      if (next !== transform) el.style.transform = transform = next;
    },
    dispose() {
      el.remove();
    },
  };
}
