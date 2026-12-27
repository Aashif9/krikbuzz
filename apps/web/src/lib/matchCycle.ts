import type { BallDto } from '@krikbuzz/types';

/**
 * Isolates deliveries belonging to the latest match simulation cycle
 * so completed/reset demo cycles do not leak old balls or overs into
 * the current match UI while preserving strictly increasing seq numbers.
 */
export function selectCurrentMatchCycleBalls(balls: BallDto[]): BallDto[] {
  if (balls.length <= 1) {
    return balls;
  }

  const sorted = [...balls].sort((a, b) => a.seq - b.seq);
  let cycleStartIndex = 0;

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (
      curr.innings < prev.innings ||
      (curr.innings === prev.innings && curr.over < prev.over)
    ) {
      cycleStartIndex = i;
    }
  }

  return sorted.slice(cycleStartIndex);
}
