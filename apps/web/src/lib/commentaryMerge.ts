import type { BallCommentaryDto } from '@krikbuzz/types';

export function mergeMatchCommentary(
  existing: Record<number, BallCommentaryDto>,
  incoming: BallCommentaryDto[],
  targetMatchId?: string,
): Record<number, BallCommentaryDto> {
  if (incoming.length === 0) {
    return existing;
  }

  let changed = false;
  const next: Record<number, BallCommentaryDto> = { ...existing };

  const ordered = [...incoming].sort((a, b) => a.seq - b.seq);
  for (const item of ordered) {
    if (targetMatchId && item.matchId !== targetMatchId) {
      continue;
    }
    const current = next[item.seq];
    if (!current || (current.id !== item.id && item.source !== 'FALLBACK')) {
      next[item.seq] = item;
      changed = true;
    }
  }

  return changed ? next : existing;
}
