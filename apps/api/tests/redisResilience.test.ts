import { describe, expect, it, vi } from 'vitest';
import { AiWorkloadManager } from '../src/services/aiWorkloadManager.service';
import {
  RedisSimulatorLease,
  type SimulatorRedisClient,
} from '../src/services/matchSimulator.service';
import { RedisSlidingWindowRateLimiter } from '../src/services/rateLimiter.service';
import { AppError } from '../src/utils/errors';
import { logger } from '../src/utils/logger';
import { createRedisClient } from '../src/utils/redis';

describe('Redis Resilience & Distributed AI Workload Manager', () => {
  it('attaches an error listener to Redis clients and logs errors instead of crashing', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    const client = createRedisClient('redis://127.0.0.1:6399', 'TestComponent');

    // Prevent automatic reconnect attempts during test cleanup
    client.disconnect();

    expect(() => {
      client.emit('error', new Error('ECONNREFUSED'));
    }).not.toThrow();

    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'TestComponent',
      }),
      'Redis client connection error',
    );

    errorSpy.mockRestore();
  });

  it('fails closed with AppError(503) when Redis rate limiter fails and recovers when Redis returns', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    let redisAvailable = false;

    const mockRedis = {
      eval: vi.fn(async () => {
        if (!redisAvailable) {
          throw new Error('Connection is closed');
        }
        return [1, 4, 0];
      }),
      quit: vi.fn(async () => 'OK' as const),
    };

    const limiter = new RedisSlidingWindowRateLimiter(mockRedis);

    await expect(limiter.consume('chat:user-1', 5, 10_000)).rejects.toMatchObject({
      statusCode: 503,
    });
    await expect(limiter.consume('chat:user-1', 5, 10_000)).rejects.toBeInstanceOf(
      AppError,
    );
    expect(errorSpy).toHaveBeenCalled();

    redisAvailable = true;
    const recovered = await limiter.consume('chat:user-1', 5, 10_000);
    expect(recovered).toEqual({
      allowed: true,
      remaining: 4,
      retryAfterMs: 0,
    });

    errorSpy.mockRestore();
  });

  it('uses distributed Redis concurrency slots when available, falls back when Redis is unavailable, and recovers when Redis returns', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    let redisAvailable = true;
    let acquiredSlots = 0;
    let releasedSlots = 0;

    const workload = new AiWorkloadManager({
      globalMaxConcurrency: 2,
      featureMaxConcurrency: { ASK_MATCH: 2 },
      baseBackoffMs: 5,
    });

    // Inject mock Redis client to test distributed slot acquisition, failure fallback, and recovery
    (workload as unknown as { redis: { eval: (...args: unknown[]) => Promise<unknown> } }).redis = {
      eval: async (_script: unknown, _numKeys: unknown, ...args: unknown[]) => {
        if (!redisAvailable) {
          throw new Error('Redis timeout');
        }
        // ACQUIRE_SLOT_LUA passes 5 args after keys; RELEASE_SLOT_LUA passes 0 args after keys
        if (args.length > 2) {
          acquiredSlots += 1;
          return 1;
        }
        releasedSlots += 1;
        return 1;
      },
    };

    // 1. Distributed slot acquisition & release works when Redis is healthy
    const res1 = await workload.execute('ASK_MATCH', 'mock-model', async () => 'ok-1');
    expect(res1).toBe('ok-1');
    expect(acquiredSlots).toBe(1);
    expect(releasedSlots).toBe(1);

    // 2. Redis unavailable -> falls back to local concurrency without throwing
    redisAvailable = false;
    const res2 = await workload.execute('ASK_MATCH', 'mock-model', async () => 'ok-2');
    expect(res2).toBe('ok-2');
    expect(warnSpy).toHaveBeenCalled();

    // 3. Redis recovers -> resumes distributed slot acquisition & release
    redisAvailable = true;
    const res3 = await workload.execute('ASK_MATCH', 'mock-model', async () => 'ok-3');
    expect(res3).toBe('ok-3');
    expect(acquiredSlots).toBe(2);
    expect(releasedSlots).toBe(2);

    warnSpy.mockRestore();
  });

  it('recreates Redis client on RedisSimulatorLease after lock contention and release', async () => {
    let lockHeldByOther = true;
    const createdClients: Array<{
      quitCalls: number;
      closed: boolean;
    }> = [];

    const clientFactory = (): SimulatorRedisClient => {
      const state = { quitCalls: 0, closed: false };
      createdClients.push(state);
      return {
        set: vi.fn(async () => {
          if (state.closed) {
            throw new Error('Connection is closed');
          }
          return lockHeldByOther ? null : 'OK';
        }),
        eval: vi.fn(async () => {
          if (state.closed) {
            throw new Error('Connection is closed');
          }
          return 1;
        }),
        quit: vi.fn(async () => {
          state.closed = true;
          state.quitCalls += 1;
          return 'OK' as const;
        }),
      } as unknown as SimulatorRedisClient;
    };

    const lease = new RedisSimulatorLease('demo', 'rediss://localhost:6379', clientFactory);

    // 1. Initial acquire fails because another instance holds the lock; client is quit
    await expect(lease.acquire()).resolves.toBe(false);
    expect(createdClients).toHaveLength(1);
    expect(createdClients[0]?.closed).toBe(true);

    // 2. Lock becomes free; subsequent acquire creates a fresh client and succeeds
    lockHeldByOther = false;
    await expect(lease.acquire()).resolves.toBe(true);
    expect(createdClients).toHaveLength(2);
    expect(createdClients[1]?.closed).toBe(false);

    // 3. Release quits the active client
    await lease.release();
    expect(createdClients[1]?.closed).toBe(true);

    // 4. Subsequent acquire creates a third fresh client and succeeds again
    await expect(lease.acquire()).resolves.toBe(true);
    expect(createdClients).toHaveLength(3);
    expect(createdClients[2]?.closed).toBe(false);

    await lease.release();
  });
});
