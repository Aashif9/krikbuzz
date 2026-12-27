import type { MatchDto } from '@krikbuzz/types';
import { HomeClient } from '@/components/HomeClient';
import { publicEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';

async function fetchInitialMatches(): Promise<MatchDto[]> {
  try {
    const response = await fetch(`${publicEnv.apiUrl}/api/matches`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) {
      return [];
    }
    const payload = (await response.json()) as { matches?: MatchDto[] };
    return Array.isArray(payload.matches) ? payload.matches : [];
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const initialMatches = await fetchInitialMatches();
  return <HomeClient initialMatches={initialMatches} />;
}
