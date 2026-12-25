import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { createRedisClient } from '../utils/redis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface SlidingWindowRateLimiter {
  consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  ping?(): Promise<boolean>;
  close(): Promise<void>;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfter = math.max(0, (oldestScore + window) - now)
  return {0, 0, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, 0}
`;

export class RedisSlidingWindowRateLimiter implements SlidingWindowRateLimiter {
  private readonly redis: Pick<Redis, 'eval' | 'quit'> & {
    ping?: () => Promise<string>;
  };
  private readonly ownsClient: boolean;

  constructor(
    redisUrlOrClient:
      | string
      | (Pick<Redis, 'eval' | 'quit'> & { ping?: () => Promise<string> }),
  ) {
    if (typeof redisUrlOrClient === 'string') {
      this.redis = createRedisClient(
        redisUrlOrClient,
        'RedisSlidingWindowRateLimiter',
      );
      this.ownsClient = true;
    } else {
      this.redis = redisUrlOrClient;
      this.ownsClient = false;
    }
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const member = `${now}:${randomUUID()}`;
    let raw: [number, number, number];
    try {
      raw = (await this.redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        `krikbuzz:ratelimit:${key}`,
        String(now),
        String(windowMs),
        String(limit),
        member,
      )) as [number, number, number];
    } catch (error) {
      logger.error(
        { err: error, key },
        'RedisSlidingWindowRateLimiter: Redis eval failed',
      );
      throw new AppError(
        503,
        'Rate limiting service is temporarily unavailable. Please try again shortly.',
      );
    }

    return {
      allowed: Number(raw[0]) === 1,
      remaining: Number(raw[1] ?? 0),
      retryAfterMs: Number(raw[2] ?? 0),
    };
  }

  async ping(): Promise<boolean> {
    if (!this.redis.ping) {
      return true;
    }
    const res = await this.redis.ping();
    return res === 'PONG';
  }

  async close(): Promise<void> {
    if (this.ownsClient) {
      await this.redis.quit().catch(() => undefined);
    }
  }
}

export class InMemorySlidingWindowRateLimiter implements SlidingWindowRateLimiter {
  private readonly timestampsByKey = new Map<string, number[]>();

  async consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = (this.timestampsByKey.get(key) ?? []).filter((ts) => ts > cutoff);

    if (existing.length >= limit) {
      const oldest = existing[0] ?? now;
      this.timestampsByKey.set(key, existing);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(0, oldest + windowMs - now),
      };
    }

    existing.push(now);
    this.timestampsByKey.set(key, existing);
    return {
      allowed: true,
      remaining: limit - existing.length,
      retryAfterMs: 0,
    };
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    this.timestampsByKey.clear();
  }
}

export function createRateLimiter(redisUrl?: string): SlidingWindowRateLimiter {
  if (redisUrl) {
    return new RedisSlidingWindowRateLimiter(redisUrl);
  }
  return new InMemorySlidingWindowRateLimiter();
}
