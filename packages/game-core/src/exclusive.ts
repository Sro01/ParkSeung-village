export interface ExclusiveRequest {
  playerId: string;
  level: number;
}

export function pickExclusiveWinner(
  requests: readonly ExclusiveRequest[],
  rand: () => number,
): string | null {
  const weights = new Map<string, number>();
  for (const { playerId, level } of requests) {
    if (!weights.has(playerId)) weights.set(playerId, 1 + Math.max(0, level));
  }
  if (weights.size === 0) return null;
  let total = 0;
  for (const w of weights.values()) total += w;
  let r = rand() * total;
  let last: string | null = null;
  for (const [id, w] of weights) {
    if (r < w) return id;
    r -= w;
    last = id;
  }
  return last;
}
