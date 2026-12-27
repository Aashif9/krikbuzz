import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { createRedisClient } from '../utils/redis';
import type Redis from 'ioredis';

export type AiFeature =
  | 'CHAT_MODERATION'
  | 'ASK_MATCH'
  | 'COMMENTARY'
  | 'SUMMARY';

export const FEATURE_PRIORITY: Record<AiFeature, number> = {
  CHAT_MODERATION: 1,
  ASK_MATCH: 2,
  COMMENTARY: 3,
  SUMMARY: 4,
};

export interface AiFeatureMetrics {
  requests: number;
  successes: number;
  failures: number;
  retries: number;
  droppedStale: number;
  errorCodes: Record<string, number>;
  totalLatencyMs: number;
  avgLatencyMs: number;
  activeCount: number;
  queueDepth: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface AiWorkloadMetricsSnapshot {
  globalActive: number;
  globalQueueDepth: number;
  byFeature: Record<AiFeature, AiFeatureMetrics>;
}

export interface AiWorkloadManagerOptions {
  globalMaxConcurrency?: number;
  featureMaxConcurrency?: Partial<Record<AiFeature, number>>;
  featureMaxQueueSize?: Partial<Record<AiFeature, number>>;
  featureMaxRetries?: Partial<Record<AiFeature, number>>;
  baseBackoffMs?: number;
  redisUrl?: string;
}

export class AiProviderCallError extends Error {
  readonly httpStatus?: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { httpStatus?: number; retryable: boolean },
  ) {
    super(message);
    this.name = 'AiProviderCallError';
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable;
  }
}

export function isTransientHttpStatus(status: number): boolean {
  // Retry 5xx server errors; never repeatedly retry 429 quota-exceeded responses.
  return status >= 500;
}

interface QueuedTask<T> {
  feature: AiFeature;
  priority: number;
  model: string;
  matchId?: string;
  enqueuedAt: number;
  maxRetries: number;
  fn: (attempt: number) => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

const DEFAULT_GLOBAL_MAX_CONCURRENCY = 3;
const DEFAULT_FEATURE_CONCURRENCY: Record<AiFeature, number> = {
  CHAT_MODERATION: 2,
  ASK_MATCH: 2,
  COMMENTARY: 1,
  SUMMARY: 1,
};
const DEFAULT_FEATURE_QUEUE_SIZE: Record<AiFeature, number> = {
  CHAT_MODERATION: 20,
  ASK_MATCH: 15,
  COMMENTARY: 5,
  SUMMARY: 3,
};
const DEFAULT_FEATURE_MAX_RETRIES: Record<AiFeature, number> = {
  CHAT_MODERATION: 2,
  ASK_MATCH: 1,
  COMMENTARY: 0,
  SUMMARY: 0,
};
const DEFAULT_BASE_BACKOFF_MS = 250;
const REDIS_SLOT_TTL_SECONDS = 30;

const ACQUIRE_SLOT_LUA = `
local globalKey = KEYS[1]
local featureKey = KEYS[2]
local globalLimit = tonumber(ARGV[1])
local featureLimit = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])

local g = tonumber(redis.call('GET', globalKey) or '0')
local f = tonumber(redis.call('GET', featureKey) or '0')
if g >= globalLimit or f >= featureLimit then
  return 0
end

local newG = redis.call('INCR', globalKey)
if newG == 1 then redis.call('EXPIRE', globalKey, ttl) end
local newF = redis.call('INCR', featureKey)
if newF == 1 then redis.call('EXPIRE', featureKey, ttl) end
return 1
`;

const RELEASE_SLOT_LUA = `
local globalKey = KEYS[1]
local featureKey = KEYS[2]
local g = tonumber(redis.call('GET', globalKey) or '0')
if g > 0 then redis.call('DECR', globalKey) end
local f = tonumber(redis.call('GET', featureKey) or '0')
if f > 0 then redis.call('DECR', featureKey) end
return 1
`;

function createEmptyFeatureMetrics(): AiFeatureMetrics {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    retries: 0,
    droppedStale: 0,
    errorCodes: {},
    totalLatencyMs: 0,
    avgLatencyMs: 0,
    activeCount: 0,
    queueDepth: 0,
    lastSuccessAt: null,
    lastError: null,
    lastErrorAt: null,
  };
}

export class AiWorkloadManager {
  private readonly globalMaxConcurrency: number;
  private readonly featureMaxConcurrency: Record<AiFeature, number>;
  private readonly featureMaxQueueSize: Record<AiFeature, number>;
  private readonly featureMaxRetries: Record<AiFeature, number>;
  private readonly baseBackoffMs: number;
  private readonly redis: Redis | null;

  private globalActive = 0;
  private readonly featureActive: Record<AiFeature, number> = {
    CHAT_MODERATION: 0,
    ASK_MATCH: 0,
    COMMENTARY: 0,
    SUMMARY: 0,
  };
  private readonly queue: Array<QueuedTask<unknown>> = [];
  private readonly metrics: Record<AiFeature, AiFeatureMetrics> = {
    CHAT_MODERATION: createEmptyFeatureMetrics(),
    ASK_MATCH: createEmptyFeatureMetrics(),
    COMMENTARY: createEmptyFeatureMetrics(),
    SUMMARY: createEmptyFeatureMetrics(),
  };

  constructor(options: AiWorkloadManagerOptions = {}) {
    this.globalMaxConcurrency =
      options.globalMaxConcurrency ?? DEFAULT_GLOBAL_MAX_CONCURRENCY;
    this.featureMaxConcurrency = {
      ...DEFAULT_FEATURE_CONCURRENCY,
      ...options.featureMaxConcurrency,
    };
    this.featureMaxQueueSize = {
      ...DEFAULT_FEATURE_QUEUE_SIZE,
      ...options.featureMaxQueueSize,
    };
    this.featureMaxRetries = {
      ...DEFAULT_FEATURE_MAX_RETRIES,
      ...options.featureMaxRetries,
    };
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.redis = options.redisUrl
      ? createRedisClient(options.redisUrl, 'AiWorkloadManager')
      : null;
  }

  async execute<T>(
    feature: AiFeature,
    model: string,
    fn: (attempt: number) => Promise<T>,
    options: { matchId?: string } = {},
  ): Promise<T> {
    const featureQueued = this.queue.filter((t) => t.feature === feature).length;
    const maxQueue = this.featureMaxQueueSize[feature];

    if (featureQueued >= maxQueue) {
      if (feature === 'COMMENTARY' || feature === 'SUMMARY') {
        const oldestIdx = this.queue.findIndex((t) => t.feature === feature);
        if (oldestIdx !== -1) {
          const [dropped] = this.queue.splice(oldestIdx, 1);
          this.metrics[feature].droppedStale += 1;
          logger.warn(
            {
              feature,
              model: dropped?.model ?? model,
              queueDepth: this.queue.length,
              outcome: 'dropped_stale',
            },
            'ai_request_dropped_stale',
          );
          dropped?.reject(
            new AppError(503, `${feature} queue full; stale request discarded`),
          );
        }
      } else {
        throw new AppError(503, 'AI service is busy; please try again shortly');
      }
    }

    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask<T> = {
        feature,
        priority: FEATURE_PRIORITY[feature],
        model,
        matchId: options.matchId,
        enqueuedAt: Date.now(),
        maxRetries: this.featureMaxRetries[feature],
        fn,
        resolve,
        reject,
      };
      this.queue.push(task as QueuedTask<unknown>);
      this.queue.sort((a, b) => {
        if (a.priority !== b.priority) {
          return a.priority - b.priority;
        }
        return a.enqueuedAt - b.enqueuedAt;
      });
      this.drainQueue();
    });
  }

  cancelQueuedTasks(feature: AiFeature, matchId?: string): number {
    let cancelled = 0;
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const task = this.queue[i];
      if (!task) continue;
      if (task.feature === feature && (!matchId || task.matchId === matchId)) {
        this.queue.splice(i, 1);
        cancelled += 1;
        task.reject(new AppError(503, `${feature} queued task cancelled`));
      }
    }
    return cancelled;
  }

  getMetrics(): AiWorkloadMetricsSnapshot {
    const byFeature = {} as Record<AiFeature, AiFeatureMetrics>;
    for (const feature of Object.keys(this.metrics) as AiFeature[]) {
      const m = this.metrics[feature];
      const queueDepth = this.queue.filter((t) => t.feature === feature).length;
      byFeature[feature] = {
        ...m,
        errorCodes: { ...m.errorCodes },
        avgLatencyMs:
          m.requests > 0 ? Math.round(m.totalLatencyMs / m.requests) : 0,
        activeCount: this.featureActive[feature],
        queueDepth,
      };
    }

    return {
      globalActive: this.globalActive,
      globalQueueDepth: this.queue.length,
      byFeature,
    };
  }

  resetMetrics(): void {
    for (const feature of Object.keys(this.metrics) as AiFeature[]) {
      this.metrics[feature] = createEmptyFeatureMetrics();
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
    }
  }

  private drainQueue(): void {
    while (this.globalActive < this.globalMaxConcurrency && this.queue.length > 0) {
      const nextIdx = this.queue.findIndex(
        (task) =>
          this.featureActive[task.feature] <
          this.featureMaxConcurrency[task.feature],
      );

      if (nextIdx === -1) {
        break;
      }

      const [task] = this.queue.splice(nextIdx, 1);
      if (!task) {
        break;
      }

      this.globalActive += 1;
      this.featureActive[task.feature] += 1;
      void this.runTask(task);
    }
  }

  private async runTask(task: QueuedTask<unknown>): Promise<void> {
    const startedAt = Date.now();
    const m = this.metrics[task.feature];
    m.requests += 1;

    let retriesUsed = 0;
    let lastHttpStatus: number | undefined;
    let redisAcquired = false;

    try {
      if (this.redis) {
        redisAcquired = await this.acquireRedisSlot(task.feature);
      }

      for (let attempt = 0; attempt <= task.maxRetries; attempt += 1) {
        try {
          const result = await task.fn(attempt);
          const latencyMs = Date.now() - startedAt;
          m.successes += 1;
          m.totalLatencyMs += latencyMs;
          m.lastSuccessAt = new Date().toISOString();

          logger.info(
            {
              feature: task.feature,
              model: task.model,
              httpStatus: 200,
              latencyMs,
              retries: retriesUsed,
              queueDepth: this.queue.length,
              outcome: 'success',
            },
            'ai_request_completed',
          );

          task.resolve(result);
          return;
        } catch (error) {
          const status =
            error instanceof AiProviderCallError
              ? error.httpStatus
              : error instanceof AppError
                ? error.statusCode
                : undefined;
          lastHttpStatus = status;

          const retryable =
            error instanceof AiProviderCallError
              ? error.retryable
              : error instanceof DOMException && error.name === 'TimeoutError';

          if (!retryable || attempt >= task.maxRetries) {
            const latencyMs = Date.now() - startedAt;
            m.failures += 1;
            m.totalLatencyMs += latencyMs;
            const codeKey = String(lastHttpStatus ?? 'UNKNOWN');
            m.errorCodes[codeKey] = (m.errorCodes[codeKey] ?? 0) + 1;
            m.lastError =
              error instanceof Error ? error.message : 'AI provider failed';
            m.lastErrorAt = new Date().toISOString();

            logger.warn(
              {
                feature: task.feature,
                model: task.model,
                httpStatus: lastHttpStatus ?? 503,
                latencyMs,
                retries: retriesUsed,
                queueDepth: this.queue.length,
                outcome: 'error',
              },
              'ai_request_failed',
            );

            if (error instanceof AppError) {
              task.reject(error);
            } else {
              task.reject(
                new AppError(
                  503,
                  error instanceof Error ? error.message : 'AI provider failed',
                ),
              );
            }
            return;
          }

          retriesUsed += 1;
          m.retries += 1;
          const jitter = Math.floor(Math.random() * 100);
          const delayMs = this.baseBackoffMs * Math.pow(2, attempt) + jitter;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    } finally {
      if (this.redis && redisAcquired) {
        await this.releaseRedisSlot(task.feature);
      }
      this.globalActive = Math.max(0, this.globalActive - 1);
      this.featureActive[task.feature] = Math.max(
        0,
        this.featureActive[task.feature] - 1,
      );
      this.drainQueue();
    }
  }

  private async acquireRedisSlot(feature: AiFeature): Promise<boolean> {
    if (!this.redis) {
      return false;
    }
    try {
      const ok = await this.redis.eval(
        ACQUIRE_SLOT_LUA,
        2,
        'krikbuzz:ai:slots:global',
        `krikbuzz:ai:slots:${feature}`,
        String(this.globalMaxConcurrency),
        String(this.featureMaxConcurrency[feature]),
        String(REDIS_SLOT_TTL_SECONDS),
      );
      return Number(ok) === 1;
    } catch (error) {
      logger.warn(
        { err: error, feature },
        'AiWorkloadManager: Redis slot acquisition failed; falling back to local concurrency',
      );
      return false;
    }
  }

  private async releaseRedisSlot(feature: AiFeature): Promise<void> {
    if (!this.redis) {
      return;
    }
    await this.redis
      .eval(
        RELEASE_SLOT_LUA,
        2,
        'krikbuzz:ai:slots:global',
        `krikbuzz:ai:slots:${feature}`,
      )
      .catch(() => undefined);
  }
}

export const sharedAiWorkloadManager = new AiWorkloadManager({
  redisUrl: env.redisUrl,
});
