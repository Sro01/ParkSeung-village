import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'server',
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // @colyseus/testing의 boot()가 고정 포트(기본 2568)를 쓰므로 파일을 동시에 돌리지 않는다
    fileParallelism: false,
  },
});
