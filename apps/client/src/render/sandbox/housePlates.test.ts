import { MAPS, type HouseResident } from '@psv/shared';
import { BufferGeometry, Matrix4, MeshBasicMaterial, type InstancedMesh, type Mesh } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHousePlates, plateText } from './housePlates';

const live = (house: number, nickname: string): HouseResident => ({
  homeId: `${house}${nickname}`,
  house,
  nickname,
  visitors: 0,
});

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => vi.restoreAllMocks());

it.each([
  [['츄르'], '츄르네 집'],
  [['고양이집사님들'], '고양이집사님…네 집'],
  [['츄르', '고양이집사'], '츄르네 · 고양이집…네'],
  [['고양이집사', '츄르', '나'], '고양이집…네 외 2명'],
])('%j → %s', (names, text) => {
  expect(plateText(names)).toBe(text);
});

it('주인이 생기고 떠나면 문패·판·문 앞 표시가 함께 바뀌고, 바뀐 집의 글자만 다시 그린다', () => {
  const marker = { geometry: new BufferGeometry(), material: new MeshBasicMaterial() };
  const plates = createHousePlates(MAPS.parkseung, marker, 1);
  const mesh = (name: string) => plates.root.getObjectByName(name) as InstancedMesh;
  const faces = () =>
    plates.root.getObjectsByProperty('name', 'HousePlate') as Mesh<
      BufferGeometry,
      MeshBasicMaterial
    >[];
  const m = new Matrix4();
  /** 크기가 0이 아닌 자리 */
  const owned = (name: string) =>
    MAPS.parkseung.houses.flatMap((_, i) => {
      mesh(name).getMatrixAt(i, m);
      return m.determinant() === 0 ? [] : [i];
    });
  expect(owned('HouseBoards')).toEqual([]);
  // 빈집에는 아무것도 없고 텍스처도 만들지 않는다
  expect(faces()).toEqual([]);
  expect([mesh('HouseBoards').visible, mesh('HouseMarkers').visible]).toEqual([false, false]);

  plates.setResidents([live(3, '츄르'), live(5, '나')]);
  for (const name of ['HouseBoards', 'HouseMarkers']) expect(owned(name)).toEqual([3, 5]);
  const [third, fifth] = faces();
  const version = (f?: Mesh<BufferGeometry, MeshBasicMaterial>) => f?.material.map?.version ?? 0;
  const [thirdDrawn, fifthDrawn] = [version(third), version(fifth)];
  plates.setResidents([live(3, '츄르'), live(5, '나'), live(5, '집사')]);
  expect(faces()).toHaveLength(2);
  expect(version(fifth)).toBeGreaterThan(fifthDrawn);
  expect(version(third)).toBe(thirdDrawn);
  // 이사 가면 아무 표시도 남지 않고, 다시 주인이 생기면 있던 것을 쓴다
  plates.setResidents([live(5, '나')]);
  expect(third?.visible).toBe(false);
  for (const name of ['HouseBoards', 'HouseMarkers']) expect(owned(name)).toEqual([5]);
  plates.setResidents([live(3, '새 주인'), live(5, '나')]);
  expect(faces()).toHaveLength(2);
  expect(third?.visible).toBe(true);

  const disposed = vi.fn();
  const all = [
    ...[third!, fifth!].flatMap((f) => [f.material, f.material.map!]),
    third!.geometry,
    mesh('HouseBoards'),
    mesh('HouseBoards').geometry,
    mesh('HouseBoards').material as MeshBasicMaterial,
    mesh('HouseMarkers'),
  ];
  for (const o of all) (o as MeshBasicMaterial).addEventListener('dispose', disposed);
  const shared = vi.fn();
  marker.geometry.addEventListener('dispose', shared);
  marker.material.addEventListener('dispose', shared);
  plates.dispose();
  expect(disposed).toHaveBeenCalledTimes(all.length);
  // 포털과 같이 쓰는 것은 맵이 해제한다
  expect(shared).not.toHaveBeenCalled();
});
