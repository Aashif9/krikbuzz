import type { OutboxDiagnosticsResponse, WsMatchEvent } from '@krikbuzz/types';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger';
import type { BallEventPublisher } from './eventPublisher.service';

export interface OutboxWorkerOptions {
  publisher: BallEventPublisher;
  pollIntervalMs?: number;
  maxIdlePollIntervalMs?: number;
  batchSize?: number;
  claimLeaseMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxAttempts?: number;
  workerId?: string;
}

interface ClaimedOutboxRow {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  attempts: number;
  createdAt: Date;
}

const DEFAULT_ACTIVE_POLL_INTERVAL_MS = 100;
const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_CLAIM_LEASE_MS = 15_000;
const DEFAULT_BASE_BACKOFF_MS = 250;
const DEFAULT_MAX_BACKOFF_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 10;

export class OutboxWorker {
  private readonly publisher: BallEventPublisher;
  private readonly pollIntervalMs: number;
  private readonly maxIdlePollIntervalMs: number;
  private readonly batchSize: number;
  private readonly claimLeaseMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxAttempts: number;
  private readonly workerId: string;

  private timer: NodeJS.Timeout | null = null;
  private inFlightPoll: Promise<number> | null = null;
  private running = false;
  private currentIdlePollIntervalMs: number;
  private lastPollAt: string | null = null;
  private lastPublishedAt: string | null = null;
  private lastError: string | null = null;

  constructor(options: OutboxWorkerOptions) {
    this.publisher = options.publisher;
    this.pollIntervalMs = options.pollIntervalMs ?? env.outboxPollIntervalMs;
    this.maxIdlePollIntervalMs =
      options.maxIdlePollIntervalMs ??
      (options.pollIntervalMs !== undefined
        ? options.pollIntervalMs
        : Math.max(this.pollIntervalMs, env.outboxMaxIdlePollIntervalMs));
    this.currentIdlePollIntervalMs = this.pollIntervalMs;
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.claimLeaseMs = options.claimLeaseMs ?? DEFAULT_CLAIM_LEASE_MS;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.workerId = options.workerId ?? `outbox-${process.pid}`;
  }

  isRunning(): boolean {
    return this.running;
  }

  getHealth(): OutboxDiagnosticsResponse['worker'] {
    return {
      running: this.running,
      lastPollAt: this.lastPollAt,
      lastPublishedAt: this.lastPublishedAt,
      lastError: this.lastError,
    };
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.currentIdlePollIntervalMs = this.pollIntervalMs;
    logger.info(
      {
        workerId: this.workerId,
        pollIntervalMs: this.pollIntervalMs,
        maxIdlePollIntervalMs: this.maxIdlePollIntervalMs,
        batchSize: this.batchSize,
      },
      'outbox_worker_started',
    );
    this.scheduleNextPoll(this.pollIntervalMs);
  }

  async stop(): Promise<void> {
    if (!this.running && !this.timer && !this.inFlightPoll) {
      return;
    }
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlightPoll) {
      await this.inFlightPoll;
    }
    logger.info({ workerId: this.workerId }, 'outbox_worker_stopped');
  }

  /**
   * Claims up to batchSize pending events (at most one head event per aggregate_id
   * to preserve strict per-match ordering), closes the DB transaction, then publishes
   * each event to Redis/PubSub before marking it published.
   */
  async processPendingBatch(): Promise<number> {
    this.lastPollAt = new Date().toISOString();
    const claimed = await this.claimBatch();
    if (claimed.length === 0) {
      return 0;
    }

    let publishedCount = 0;

    for (const row of claimed) {
      logger.info(
        {
          workerId: this.workerId,
          outboxEventId: row.id,
          aggregateId: row.aggregateId,
          eventType: row.eventType,
          attempts: row.attempts,
        },
        'outbox_event_claimed',
      );

      try {
        const eventPayload = row.payload as WsMatchEvent;
        await this.publisher.publish(row.aggregateId, eventPayload);

        const now = new Date();
        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            publishedAt: now,
            lastError: null,
            nextRetryAt: null,
          },
        });

        this.lastPublishedAt = now.toISOString();
        publishedCount += 1;

        logger.info(
          {
            workerId: this.workerId,
            outboxEventId: row.id,
            aggregateId: row.aggregateId,
            eventType: row.eventType,
          },
          'outbox_event_published',
        );
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        this.lastError = errorMessage;

        const nextAttempts = row.attempts + 1;
        const backoffMs = Math.min(
          this.maxBackoffMs,
          this.baseBackoffMs * Math.pow(2, row.attempts),
        );
        const nextRetryAt = new Date(Date.now() + backoffMs);

        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            attempts: nextAttempts,
            lastError: errorMessage,
            nextRetryAt,
          },
        });

        if (nextAttempts >= this.maxAttempts) {
          logger.error(
            {
              workerId: this.workerId,
              outboxEventId: row.id,
              aggregateId: row.aggregateId,
              eventType: row.eventType,
              attempts: nextAttempts,
              error: errorMessage,
            },
            'outbox_retry_exhausted',
          );
        } else {
          logger.warn(
            {
              workerId: this.workerId,
              outboxEventId: row.id,
              aggregateId: row.aggregateId,
              eventType: row.eventType,
              attempts: nextAttempts,
              nextRetryAt: nextRetryAt.toISOString(),
              error: errorMessage,
            },
            'outbox_publish_failed_retry_scheduled',
          );
        }
      }
    }

    return publishedCount;
  }

  private async claimBatch(): Promise<ClaimedOutboxRow[]> {
    const leaseUntil = new Date(Date.now() + this.claimLeaseMs);

    return prisma.$transaction(async (tx) => {
      // Claim only the earliest unpublished event per aggregate_id so concurrent
      // workers never publish two events for the same match out of order.
      const rows = await tx.$queryRaw<ClaimedOutboxRow[]>`
        WITH head_per_match AS (
          SELECT DISTINCT ON (aggregate_id) id
          FROM outbox_events
          WHERE published_at IS NULL
            AND (next_retry_at IS NULL OR next_retry_at <= NOW())
          ORDER BY aggregate_id, created_at ASC, id ASC
        )
        SELECT
          oe.id,
          oe.aggregate_id AS "aggregateId",
          oe.event_type AS "eventType",
          oe.payload,
          oe.attempts,
          oe.created_at AS "createdAt"
        FROM outbox_events oe
        INNER JOIN head_per_match h ON oe.id = h.id
        ORDER BY oe.created_at ASC, oe.id ASC
        LIMIT ${this.batchSize}
        FOR UPDATE OF oe SKIP LOCKED
      `;

      if (rows.length === 0) {
        return [];
      }

      const ids = rows.map((row) => row.id);
      await tx.outboxEvent.updateMany({
        where: { id: { in: ids } },
        data: { nextRetryAt: leaseUntil },
      });

      return rows;
    });
  }

  private scheduleNextPoll(delayMs: number): void {
    if (!this.running) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runPollSafely();
    }, delayMs);
  }

  private async runPollSafely(): Promise<void> {
    if (!this.running || this.inFlightPoll) {
      return;
    }

    this.inFlightPoll = this.processPendingBatch().catch((error) => {
      const msg = error instanceof Error ? error.message : String(error);
      this.lastError = msg;
      logger.error({ workerId: this.workerId, error: msg }, 'outbox_poll_error');
      return 0;
    });

    let processedCount = 0;
    try {
      processedCount = await this.inFlightPoll;
    } finally {
      this.inFlightPoll = null;
    }

    if (!this.running) {
      return;
    }

    if (processedCount > 0) {
      this.currentIdlePollIntervalMs = this.pollIntervalMs;
      const activeDelay = Math.min(
        this.pollIntervalMs,
        DEFAULT_ACTIVE_POLL_INTERVAL_MS,
      );
      this.scheduleNextPoll(activeDelay);
    } else {
      const nextDelay = this.currentIdlePollIntervalMs;
      this.currentIdlePollIntervalMs = Math.min(
        this.maxIdlePollIntervalMs,
        this.currentIdlePollIntervalMs * 2,
      );
      this.scheduleNextPoll(nextDelay);
    }
  }
}

export async function getOutboxDiagnostics(
  worker?: OutboxWorker,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): Promise<OutboxDiagnosticsResponse> {
  const [
    pendingCount,
    publishedCount,
    failedRetriedCount,
    exhaustedCount,
    oldestPending,
  ] = await Promise.all([
    prisma.outboxEvent.count({ where: { publishedAt: null } }),
    prisma.outboxEvent.count({ where: { publishedAt: { not: null } } }),
    prisma.outboxEvent.count({
      where: { publishedAt: null, attempts: { gt: 0 } },
    }),
    prisma.outboxEvent.count({
      where: { publishedAt: null, attempts: { gte: maxAttempts } },
    }),
    prisma.outboxEvent.findFirst({
      where: { publishedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
  ]);

  const oldestPendingAgeMs = oldestPending
    ? Math.max(0, Date.now() - oldestPending.createdAt.getTime())
    : null;

  return {
    pendingCount,
    oldestPendingAgeMs,
    publishedCount,
    failedRetriedCount,
    exhaustedCount,
    worker: worker
      ? worker.getHealth()
      : {
          running: false,
          lastPollAt: null,
          lastPublishedAt: null,
          lastError: null,
        },
  };
}
