import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BallCommentaryDto, WsVoiceCommentaryEvent } from '@krikbuzz/types';
import { mergeMatchCommentary } from '../../web/src/lib/commentaryMerge';
import {
  MatchViewerRegistry,
  type ViewerRegistryRedisClient,
} from '../src/services/aiControl.service';
import { LocalDiskAudioStorage } from '../src/services/audioStorage.service';
import type { BallEventPublisher } from '../src/services/eventPublisher.service';
import type { TtsProvider } from '../src/services/ttsProvider.service';
import {
  VoiceCommentaryService,
  type VoiceRedisClient,
} from '../src/services/voiceCommentary.service';

function createInMemorySortedSetRedis(nowFn: () => number): {
  client: ViewerRegistryRedisClient;
  zsets: Map<string, Map<string, number>>;
} {
  const zsets = new Map<string, Map<string, number>>();
  const sets = new Map<string, Set<string>>();

  const client: ViewerRegistryRedisClient = {
    multi() {
      const ops: Array<() => unknown> = [];
      const chain = {
        zremrangebyscore(key: string, _min: string | number, max: string | number) {
          ops.push(() => {
            const map = zsets.get(key);
            if (!map) return 0;
            const maxNum = Number(max);
            let removed = 0;
            for (const [member, score] of map.entries()) {
              if (score <= maxNum) {
                map.delete(member);
                removed += 1;
              }
            }
            return removed;
          });
          return chain;
        },
        zadd(key: string, score: number, member: string) {
          ops.push(() => {
            let map = zsets.get(key);
            if (!map) {
              map = new Map();
              zsets.set(key, map);
            }
            map.set(member, score);
            return 1;
          });
          return chain;
        },
        zrem(key: string, member: string) {
          ops.push(() => {
            const map = zsets.get(key);
            return map?.delete(member) ? 1 : 0;
          });
          return chain;
        },
        zcard(key: string) {
          ops.push(() => zsets.get(key)?.size ?? 0);
          return chain;
        },
        expire() {
          ops.push(() => 1);
          return chain;
        },
        sadd(key: string, member: string) {
          ops.push(() => {
            let set = sets.get(key);
            if (!set) {
              set = new Set();
              sets.set(key, set);
            }
            set.add(member);
            return 1;
          });
          return chain;
        },
        async exec() {
          void nowFn();
          return ops.map((fn) => [null, fn()] as [null, unknown]);
        },
      };
      return chain as unknown as ReturnType<ViewerRegistryRedisClient['multi']>;
    },
    async smembers(key: string) {
      return Array.from(sets.get(key) ?? []);
    },
    async srem(key: string, ...members: string[]) {
      const set = sets.get(key);
      if (!set) return 0;
      let count = 0;
      for (const m of members) {
        if (set.delete(m)) count += 1;
      }
      return count;
    },
    async quit() {
      return 'OK' as const;
    },
  };

  return { client, zsets };
}

function createInMemoryKvRedis(nowFn: () => number): {
  client: VoiceRedisClient;
  keys: Map<string, { value: string; expiresAt: number }>;
} {
  const keys = new Map<string, { value: string; expiresAt: number }>();

  const client = {
    async set(
      key: string,
      value: string,
      _pxMode: 'PX',
      ttlMs: number,
      _nxMode: 'NX',
    ) {
      const now = nowFn();
      const existing = keys.get(key);
      if (existing && existing.expiresAt > now) {
        return null;
      }
      keys.set(key, { value, expiresAt: now + ttlMs });
      return 'OK' as const;
    },
    async quit() {
      return 'OK' as const;
    },
  } as unknown as VoiceRedisClient;

  return { client, keys };
}

describe('Audit Fixes: Redis Viewer Tracking, Commentary Reconnect & Shared Fallback Throttle', () => {
  describe('Phase 1: MatchViewerRegistry Redis Sorted Set per-connection expiration', () => {
    it('tracks normal connect/disconnect, multiple connections, and prunes crashed-instance expired connections while keeping active ones valid', async () => {
      let now = 1_000_000;
      const { client } = createInMemorySortedSetRedis(() => now);

      const instanceA = new MatchViewerRegistry({
        redisClient: client,
        ttlMs: 10_000,
        nowFn: () => now,
      });
      const instanceB = new MatchViewerRegistry({
        redisClient: client,
        ttlMs: 10_000,
        nowFn: () => now,
      });

      expect(instanceA.registerViewer('m1', 'conn-a1')).toEqual({
        count: 1,
        isFirstViewer: true,
      });
      expect(instanceB.registerViewer('m1', 'conn-b-crashed')).toEqual({
        count: 1,
        isFirstViewer: true,
      });
      // Wait one microtask for async multi().exec()
      await Promise.resolve();

      expect(await instanceA.getSharedViewerCount('m1')).toBe(2);

      // Advance time by 6s and refresh ONLY conn-a1 (instanceB crashed and stopped refreshing)
      now += 6_000;
      instanceA.refreshViewer('m1', 'conn-a1');
      await Promise.resolve();
      expect(await instanceA.getSharedViewerCount('m1')).toBe(2);

      // Advance time by another 5s (total 11s since conn-b-crashed, 5s since conn-a1 refresh)
      now += 5_000;
      // Crashed connection is pruned by ZREMRANGEBYSCORE, active connection remains valid
      expect(await instanceA.getSharedViewerCount('m1')).toBe(1);
      expect(await instanceA.hasActiveViewersShared('m1')).toBe(true);

      // Disconnect conn-a1 -> count drops to 0
      expect(instanceA.unregisterViewer('m1', 'conn-a1')).toEqual({
        count: 0,
        wasLastViewer: true,
      });
      await Promise.resolve();
      expect(await instanceA.getSharedViewerCount('m1')).toBe(0);
      expect(await instanceA.hasActiveViewersShared('m1')).toBe(false);
    });

    it('falls back safely to local viewer tracking when Redis is unavailable', async () => {
      const brokenRedis: ViewerRegistryRedisClient = {
        multi() {
          throw new Error('Redis connection lost');
        },
        async smembers() {
          throw new Error('Redis connection lost');
        },
        async srem() {
          throw new Error('Redis connection lost');
        },
        async quit() {
          return 'OK' as const;
        },
      };

      const registry = new MatchViewerRegistry({ redisClient: brokenRedis });
      expect(() => registry.registerViewer('m-err', 'c1')).not.toThrow();
      expect(await registry.getSharedViewerCount('m-err')).toBe(1);
      expect(await registry.getSharedSummary()).toEqual({
        totalActiveViewers: 1,
        byMatch: { 'm-err': 1 },
      });
    });

    it('handles concurrent viewer updates across instances without corrupting counts', async () => {
      let now = 5_000_000;
      const { client } = createInMemorySortedSetRedis(() => now);
      const regA = new MatchViewerRegistry({
        redisClient: client,
        ttlMs: 30_000,
        nowFn: () => now,
      });
      const regB = new MatchViewerRegistry({
        redisClient: client,
        ttlMs: 30_000,
        nowFn: () => now,
      });

      await Promise.all([
        Promise.resolve(regA.registerViewer('m-conc', 'a1')),
        Promise.resolve(regA.registerViewer('m-conc', 'a2')),
        Promise.resolve(regB.registerViewer('m-conc', 'b1')),
        Promise.resolve(regB.registerViewer('m-conc', 'b2')),
      ]);

      expect(await regA.getSharedViewerCount('m-conc')).toBe(4);
      regA.unregisterViewer('m-conc', 'a1');
      regB.unregisterViewer('m-conc', 'b1');
      await Promise.resolve();
      expect(await regB.getSharedViewerCount('m-conc')).toBe(2);
    });
  });

  describe('Phase 2: Frontend commentary reconnect merge helper', () => {
    const makeItem = (
      seq: number,
      matchId = 'demo',
      source: BallCommentaryDto['source'] = 'GEMINI',
    ): BallCommentaryDto => ({
      id: `c-${matchId}-${seq}`,
      matchId,
      seq,
      text: `Ball ${seq} commentary`,
      source,
      createdAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
    });

    it('merges missed commentary during disconnect, preserves existing items, deduplicates WS/HTTP overlaps, and keeps chronological order', () => {
      const existing: Record<number, BallCommentaryDto> = {
        1: makeItem(1),
        4: makeItem(4),
      };

      const missedFromHttp: BallCommentaryDto[] = [
        makeItem(3),
        makeItem(1),
        makeItem(2),
        makeItem(4),
        makeItem(5, 'other-match'),
      ];

      const merged = mergeMatchCommentary(existing, missedFromHttp, 'demo');
      expect(Object.keys(merged).map(Number).sort((a, b) => a - b)).toEqual([
        1, 2, 3, 4,
      ]);
      expect(merged[1]?.text).toBe('Ball 1 commentary');
      expect(merged[2]?.text).toBe('Ball 2 commentary');
      expect(merged[3]?.text).toBe('Ball 3 commentary');
      expect(merged[4]?.text).toBe('Ball 4 commentary');
    });

    it('handles repeated reconnects and empty/failed fetches without losing displayed commentary', () => {
      const existing: Record<number, BallCommentaryDto> = {
        1: makeItem(1),
      };
      const sameReference = mergeMatchCommentary(existing, [], 'demo');
      expect(sameReference).toBe(existing);

      const reconnect1 = mergeMatchCommentary(existing, [makeItem(2)], 'demo');
      const reconnect2 = mergeMatchCommentary(
        reconnect1,
        [makeItem(2), makeItem(3)],
        'demo',
      );
      expect(Object.keys(reconnect2).map(Number)).toEqual([1, 2, 3]);
    });
  });

  describe('Phase 3: VoiceCommentaryService shared Redis fallback throttling', () => {
    it('allows first instance fallback, throttles second instance, expires after TTL, isolates matches, and falls back safely on Redis errors', async () => {
      let now = 2_000_000;
      const realDateNow = Date.now;
      Date.now = () => now;

      try {
        const { client } = createInMemoryKvRedis(() => now);
        const events: WsVoiceCommentaryEvent[] = [];
        const publisher: BallEventPublisher = {
          async publish(_m, event) {
            if (event.type === 'voice_commentary') {
              events.push(event);
            }
          },
          subscribe() {
            return () => undefined;
          },
          async close() {},
        };

        const unconfiguredProvider: TtsProvider = {
          providerId: 'GOOGLE_TTS',
          isConfigured: () => false,
          async synthesize() {
            throw new Error('not configured');
          },
        };

        const storage = new LocalDiskAudioStorage(
          path.join(os.tmpdir(), 'krikbuzz-audit-fix-voice'),
        );

        const serviceA = new VoiceCommentaryService({
          ttsProvider: unconfiguredProvider,
          storage,
          publisher,
          redisClient: client,
          fallbackThrottleMs: 45_000,
        });
        const serviceB = new VoiceCommentaryService({
          ttsProvider: unconfiguredProvider,
          storage,
          publisher,
          redisClient: client,
          fallbackThrottleMs: 45_000,
        });

        // 1. First fallback succeeds on instance A
        const first = await serviceA.handleCommentaryGenerated({
          matchId: 'match-1',
          innings: 1,
          seq: 1,
          text: 'FOUR!',
          eventType: 'FOUR',
        });
        expect(first?.isFallback).toBe(true);
        expect(events).toHaveLength(1);

        // 2. Second instance is throttled for the same match
        const secondInstanceAttempt = await serviceB.handleCommentaryGenerated({
          matchId: 'match-1',
          innings: 1,
          seq: 2,
          text: 'SIX!',
          eventType: 'SIX',
        });
        expect(secondInstanceAttempt).toBeNull();
        expect(events).toHaveLength(1);

        // 3. Independent match is NOT throttled
        const otherMatch = await serviceB.handleCommentaryGenerated({
          matchId: 'match-2',
          innings: 1,
          seq: 1,
          text: 'WICKET!',
          eventType: 'WICKET',
        });
        expect(otherMatch?.isFallback).toBe(true);
        expect(events).toHaveLength(2);

        // 4. After TTL expires, fallback becomes available again
        now += 46_000;
        const afterExpiry = await serviceB.handleCommentaryGenerated({
          matchId: 'match-1',
          innings: 1,
          seq: 3,
          text: 'FOUR!',
          eventType: 'FOUR',
        });
        expect(afterExpiry?.isFallback).toBe(true);
        expect(events).toHaveLength(3);

        // 5. Redis error falls back safely to local throttle without crashing
        const failingRedis: VoiceRedisClient = {
          async set() {
            throw new Error('Redis down');
          },
          async quit() {
            return 'OK' as const;
          },
        };
        const resilientService = new VoiceCommentaryService({
          ttsProvider: unconfiguredProvider,
          storage,
          publisher,
          redisClient: failingRedis,
          fallbackThrottleMs: 45_000,
        });
        const localOk = await resilientService.handleCommentaryGenerated({
          matchId: 'match-redis-down',
          innings: 1,
          seq: 1,
          text: 'FOUR!',
          eventType: 'FOUR',
        });
        expect(localOk?.isFallback).toBe(true);
        const localThrottled = await resilientService.handleCommentaryGenerated({
          matchId: 'match-redis-down',
          innings: 1,
          seq: 2,
          text: 'SIX!',
          eventType: 'SIX',
        });
        expect(localThrottled).toBeNull();

        await serviceA.close();
        await serviceB.close();
        await resilientService.close();
      } finally {
        Date.now = realDateNow;
      }
    });
  });
});
