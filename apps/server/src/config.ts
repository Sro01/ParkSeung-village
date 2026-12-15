export interface Config {
  port: number;
  dbPath: string;
  // 비어 있으면 모든 출처 허용(개발: 같은 와이파이의 폰이 http://<맥 IP>:5173에서 붙는다)
  corsOrigins: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT || 2567);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT 값이 올바르지 않습니다: ${env.PORT}`);
  }
  return {
    port,
    dbPath: env.DB_PATH || './data/psv.sqlite',
    corsOrigins: (env.CORS_ORIGIN ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  };
}

// 허용되지 않은 출처에는 허용 목록의 첫 출처를 돌려줘 브라우저가 응답을 막게 한다.
export function allowedOrigin(
  origin: string | null | undefined,
  allowed: readonly string[],
): string {
  if (allowed.length === 0 || allowed.includes('*')) return origin || '*';
  return origin && allowed.includes(origin) ? origin : (allowed[0] ?? '');
}
