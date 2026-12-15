import { describe, expect, it } from 'vitest';
import { SHARED_VERSION } from './index';

describe('@psv/shared', () => {
  it('공개 진입점이 버전을 내보낸다', () => {
    expect(SHARED_VERSION).toBe(1);
  });
});
