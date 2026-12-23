import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// 저장소·렌더링 모듈만 갈아 끼우면 방 상태가 비워져 3D 화면만 남고 UI가 사라진다. 컴포넌트(.tsx)가 아니면 새로 고친다
const reloadOnLogicChange: Plugin = {
  name: 'psv-reload-on-logic-change',
  handleHotUpdate({ file, modules, server }) {
    if (!file.endsWith('.ts') || modules.length === 0) return;
    server.ws.send({ type: 'full-reload' });
    return [];
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), reloadOnLogicChange],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // e2e는 켜 둔 개발 서버와 캐시 잠금이 겹치지 않게 따로 쓴다
  cacheDir: process.env.VITE_CACHE_DIR,
  // 같은 와이파이의 폰에서 접속해 확인할 수 있게 모든 주소에서 연다
  server: { host: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
