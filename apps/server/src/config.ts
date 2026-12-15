export interface Config {
  port: number;
  dbPath: string;
  // 비어 있으면 모든 출처 허용(개발: 같은 와이파이의 폰이 http://<맥 IP>:5173에서 붙는다)
  corsOrigins: string[];
  // 프록시(Railway)가 덮어쓰는 X-Real-IP를 클라이언트 주소로 믿을지. 프록시 없이 직접 받으면 꺼 둔다(위조 가능)
  trustProxy: boolean;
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
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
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
