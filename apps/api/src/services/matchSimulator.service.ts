import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type Redis from 'ioredis';
import { createRedisClient } from '../utils/redis';
import { ExtraType, InningsStatus, MatchFormat, MatchStatus, Prisma } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger';
import {
  ensureDemoSquads,
  resolveSimulatedPlayerOutcome,
} from './demoSquad.service';
import {
  recordDelivery,
  type DeliveryOutcome,
  type RecordedDeliveryResult,
} from './cricketScoring.service';
import type { BallEventPublisher } from './eventPublisher.service';
import type { CommentaryService } from './commentary.service';

export const DEMO_MATCH_ID = 'demo';
const DEFAULT_INTERVAL_MS = 2800;
const REDIS_LEASE_TTL_MS = 10000;
const REDIS_LEASE_RENEW_MS = 4000;

interface WeightedOutcome {
  weight: number;
  outcome: DeliveryOutcome;
}

const DELIVERY_TABLE: readonly WeightedOutcome[] = [
  { weight: 32, outcome: { runs: 0, extras: 0, extraType: null, wicket: false } },
  { weight: 28, outcome: { runs: 1, extras: 0, extraType: null, wicket: false } },
  { weight: 12, outcome: { runs: 2, extras: 0, extraType: null, wicket: false } },
  { weight: 3, outcome: { runs: 3, extras: 0, extraType: null, wicket: false } },
  { weight: 10, outcome: { runs: 4, extras: 0, extraType: null, wicket: false } },
  { weight: 5, outcome: { runs: 6, extras: 0, extraType: null, wicket: false } },
  { weight: 4, outcome: { runs: 0, extras: 1, extraType: ExtraType.WIDE, wicket: false } },
  { weight: 2, outcome: { runs: 0, extras: 1, extraType: ExtraType.NO_BALL, wicket: false } },
  { weight: 4, outcome: { runs: 0, extras: 0, extraType: null, wicket: true } },
];

const TOTAL_WEIGHT = DELIVERY_TABLE.reduce((sum, entry) => sum + entry.weight, 0);

function pickDeliveryOutcome(): DeliveryOutcome {
  let roll = Math.random() * TOTAL_WEIGHT;
  for (const entry of DELIVERY_TABLE) {
    roll -= entry.weight;
    if (roll <= 0) {
      return entry.outcome;
    }
  }
  return DELIVERY_TABLE[0]!.outcome;
}

function hashMatchIdToLockKey(matchId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < matchId.length; i += 1) {
    hash ^= matchId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

export async function resetDemoMatch(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${DEMO_MATCH_ID} FOR UPDATE
    `;
    if (locked.length === 0) {
      return;
    }

    const existing = await tx.match.findUnique({
      where: { id: DEMO_MATCH_ID },
      select: { id: true, status: true },
    });
    if (!existing || existing.status !== MatchStatus.COMPLETED) {
      return;
    }

    // Preserve historical balls and commentary so sequence numbers remain strictly increasing.
    await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
        },
      },
      update: {
        status: InningsStatus.IN_PROGRESS,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        strikerId: null,
        nonStrikerId: null,
        bowlerId: null,
        strikerName: null,
        nonStrikerName: null,
        bowlerName: null,
      },
      create: {
        matchId: DEMO_MATCH_ID,
        inningsNumber: 1,
        status: InningsStatus.IN_PROGRESS,
      },
    });

    await tx.innings.updateMany({
      where: { matchId: DEMO_MATCH_ID, inningsNumber: 2 },
      data: {
        status: InningsStatus.NOT_STARTED,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        strikerId: null,
        nonStrikerId: null,
        bowlerId: null,
        strikerName: null,
        nonStrikerName: null,
        bowlerName: null,
      },
    });

    // Delete fan chat messages for the completed match cycle.
    await tx.chatMessage.deleteMany({
      where: { matchId: DEMO_MATCH_ID },
    });

    await tx.match.update({
      where: { id: DEMO_MATCH_ID },
      data: {
        status: MatchStatus.LIVE,
        currentInnings: 1,
        resultType: null,
        winnerTeam: null,
        resultText: null,
        isSimulated: true,
      },
    });
  });

  await ensureDemoSquads(DEMO_MATCH_ID);
}

export async function ensureDemoMatch(
  options: { resetIfCompleted?: boolean } = {},
): Promise<void> {
  const existing = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
  });

  if (existing) {
    if (existing.status === MatchStatus.COMPLETED && options.resetIfCompleted) {
      await resetDemoMatch();
      return;
    }
    if (!existing.isSimulated) {
      await prisma.match.update({
        where: { id: DEMO_MATCH_ID },
        data: { isSimulated: true },
      });
    }
    if (!existing.team1Id || !existing.team2Id) {
      await ensureDemoSquads(DEMO_MATCH_ID);
    }
    return;
  }

  try {
    await prisma.match.create({
      data: {
        id: DEMO_MATCH_ID,
        team1: 'India',
        team2: 'Australia',
        format: MatchFormat.T20,
        venue: 'Wankhede Stadium, Mumbai',
        oversLimit: 20,
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: true,
        innings: {
          create: {
            inningsNumber: 1,
          },
        },
      },
    });
    await ensureDemoSquads(DEMO_MATCH_ID);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return;
    }
    throw error;
  }
}

interface SimulatorLease {
  acquire(): Promise<boolean>;
  release(): Promise<void>;
}

export function isPooledPostgresUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname.includes('-pooler.') ||
      parsed.searchParams.get('pgbouncer') === 'true'
    );
  } catch {
    return (
      connectionString.includes('-pooler.') ||
      connectionString.includes('pgbouncer=true')
    );
  }
}

class PostgresAdvisoryLockLease implements SimulatorLease {
  private readonly matchId: string;
  private client: Client | null = null;

  constructor(matchId: string) {
    this.matchId = matchId;
  }

  async acquire(): Promise<boolean> {
    const connectionString = env.directDatabaseUrl ?? env.databaseUrl;
    if (isPooledPostgresUrl(connectionString)) {
      logger.error(
        { matchId: this.matchId },
        'MatchSimulator: session-level pg_try_advisory_lock cannot be used safely with a pooled Postgres URL; configure REDIS_URL or DIRECT_DATABASE_URL',
      );
      return false;
    }

    // Session-level advisory lock stays held for the simulator's lifetime and releases if the process exits.
    const client = new Client({ connectionString });
    await client.connect();

    const lockKey = hashMatchIdToLockKey(this.matchId);
    const result = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS acquired',
      [lockKey],
    );

    const acquired = result.rows[0]?.acquired ?? false;
    if (!acquired) {
      await client.end();
      return false;
    }

    this.client = client;
    return true;
  }

  async release(): Promise<void> {
    if (this.client) {
      const client = this.client;
      this.client = null;
      await client.end().catch((error) => {
        console.error('MatchSimulator: error closing advisory lock client:', error);
      });
    }
  }
}

export type SimulatorRedisClient = Pick<Redis, 'set' | 'eval' | 'quit'>;

export class RedisSimulatorLease implements SimulatorLease {
  private readonly key: string;
  private readonly token = randomUUID();
  private readonly redisUrl: string;
  private readonly clientFactory: (redisUrl: string, component: string) => SimulatorRedisClient;
  private redis: SimulatorRedisClient | null = null;
  private renewTimer: NodeJS.Timeout | null = null;

  constructor(
    matchId: string,
    redisUrl: string,
    clientFactory: (redisUrl: string, component: string) => SimulatorRedisClient = createRedisClient,
  ) {
    this.key = `krikbuzz:sim:lease:${matchId}`;
    this.redisUrl = redisUrl;
    this.clientFactory = clientFactory;
  }

  async acquire(): Promise<boolean> {
    if (this.redis) {
      return true;
    }

    const client = this.clientFactory(this.redisUrl, 'RedisSimulatorLease');
    let result: string | null = null;
    try {
      result = await client.set(
        this.key,
        this.token,
        'PX',
        REDIS_LEASE_TTL_MS,
        'NX',
      );
    } catch (error) {
      await client.quit().catch(() => undefined);
      throw error;
    }

    if (result !== 'OK') {
      await client.quit().catch(() => undefined);
      return false;
    }

    this.redis = client;
    this.renewTimer = setInterval(() => {
      void this.renew();
    }, REDIS_LEASE_RENEW_MS);

    return true;
  }

  async release(): Promise<void> {
    if (this.renewTimer) {
      clearInterval(this.renewTimer);
      this.renewTimer = null;
    }

    const client = this.redis;
    if (!client) {
      return;
    }
    this.redis = null;

    const releaseScript = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    await client.eval(releaseScript, 1, this.key, this.token).catch(() => undefined);
    await client.quit().catch(() => undefined);
  }

  private async renew(): Promise<void> {
    const client = this.redis;
    if (!client) {
      return;
    }

    const renewScript = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("pexpire", KEYS[1], ARGV[2])
      else
        return 0
      end
    `;
    await client
      .eval(renewScript, 1, this.key, this.token, String(REDIS_LEASE_TTL_MS))
      .catch((error) => {
        console.error('RedisSimulatorLease: failed to renew lease:', error);
      });
  }
}

export interface MatchSimulatorOptions {
  matchId?: string;
  intervalMs?: number;
  maxOvers?: number;
  outcomeGenerator?: () => DeliveryOutcome;
  publisher?: BallEventPublisher;
  redisUrl?: string;
  commentaryService?: CommentaryService;
  autoResetDemoOnComplete?: boolean;
  retryOnLockMs?: number;
}

export class MatchSimulator {
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly maxOvers?: number;
  private readonly outcomeGenerator: () => DeliveryOutcome;
  private readonly publisher?: BallEventPublisher;
  private readonly lease: SimulatorLease;
  private readonly commentaryService?: CommentaryService;
  private readonly autoResetDemoOnComplete: boolean;
  private readonly retryOnLockMs?: number;

  private timer: NodeJS.Timeout | null = null;
  private standbyTimer: NodeJS.Timeout | null = null;
  private inFlightTick: Promise<RecordedDeliveryResult | null> | null = null;
  private running = false;
  private stoppedExplicitly = false;

  constructor(options: MatchSimulatorOptions = {}) {
    this.matchId = options.matchId ?? DEMO_MATCH_ID;
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.maxOvers = options.maxOvers;
    this.outcomeGenerator = options.outcomeGenerator ?? pickDeliveryOutcome;
    this.publisher = options.publisher;
    this.commentaryService = options.commentaryService;
    this.autoResetDemoOnComplete = options.autoResetDemoOnComplete ?? false;
    this.retryOnLockMs = options.retryOnLockMs;
    this.lease = options.redisUrl
      ? new RedisSimulatorLease(this.matchId, options.redisUrl)
      : new PostgresAdvisoryLockLease(this.matchId);
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }

  isRunning(): boolean {
    return this.running;
  }

  getMatchId(): string {
    return this.matchId;
  }

  private scheduleStandbyRetry(): void {
    if (
      this.stoppedExplicitly ||
      this.running ||
      !this.retryOnLockMs ||
      this.retryOnLockMs <= 0 ||
      this.standbyTimer
    ) {
      return;
    }
    this.standbyTimer = setTimeout(() => {
      this.standbyTimer = null;
      void this.start().catch((error) => {
        logger.error(
          { err: error, matchId: this.matchId },
          'MatchSimulator standby retry failed; rescheduling',
        );
        this.scheduleStandbyRetry();
      });
    }, this.retryOnLockMs);
    this.standbyTimer.unref();
  }

  async start(): Promise<boolean> {
    this.stoppedExplicitly = false;
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = null;
    }

    if (this.running) {
      return true;
    }

    const acquired = await this.lease.acquire();
    if (!acquired) {
      console.log(
        `MatchSimulator: another instance holds the lock for match "${this.matchId}".`,
      );
      this.scheduleStandbyRetry();
      return false;
    }

    if (this.matchId === DEMO_MATCH_ID) {
      await ensureDemoMatch({
        resetIfCompleted: this.autoResetDemoOnComplete,
      });
    }

    const targetMatch = await prisma.match.findUnique({
      where: { id: this.matchId },
      select: { id: true, status: true, isSimulated: true },
    });

    if (
      !targetMatch ||
      targetMatch.status !== MatchStatus.LIVE ||
      !targetMatch.isSimulated
    ) {
      logger.warn(
        {
          matchId: this.matchId,
          status: targetMatch?.status ?? null,
          isSimulated: targetMatch?.isSimulated ?? null,
        },
        'MatchSimulator skipped start because match is not LIVE/simulated',
      );
      await this.lease.release();
      return false;
    }

    this.running = true;
    logger.info({ matchId: this.matchId }, 'MatchSimulator started');
    this.timer = setInterval(() => {
      void this.runTickSafely();
    }, this.intervalMs);

    return true;
  }

  async tick(): Promise<RecordedDeliveryResult | null> {
    const baseOutcome = this.outcomeGenerator();
    const outcome =
      this.matchId === DEMO_MATCH_ID
        ? await resolveSimulatedPlayerOutcome(this.matchId, baseOutcome)
        : baseOutcome;
    const result = await recordDelivery(this.matchId, outcome, {
      maxOvers: this.maxOvers,
    });

    if (result === null) {
      if (this.matchId === DEMO_MATCH_ID && this.autoResetDemoOnComplete) {
        await ensureDemoMatch({ resetIfCompleted: true });
        return null;
      }
      this.running = false;
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      await this.lease.release();
      return null;
    }

    // Ball events are persisted atomically to outbox_events inside recordDelivery
    // and published asynchronously by OutboxWorker.
    // Generate commentary asynchronously so AI latency or failures never block ball delivery.
    if (this.commentaryService) {
      void this.commentaryService
        .generateAndPublishForBall(this.matchId, result.ball, {
          inningsCompleted: result.innings.status === 'COMPLETED',
          matchCompleted: result.match.status === 'COMPLETED',
        })
        .catch((error) => {
          console.error('Commentary generation failed:', error);
        });
    }

    return result;
  }

  async stop(): Promise<void> {
    this.stoppedExplicitly = true;
    this.running = false;
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.inFlightTick) {
      await this.inFlightTick;
    }

    await this.lease.release();
  }

  private async runTickSafely(): Promise<void> {
    if (!this.running || this.inFlightTick) {
      return;
    }

    this.inFlightTick = this.tick().catch((error) => {
      console.error(`MatchSimulator tick error for match "${this.matchId}":`, error);
      return null;
    });

    try {
      await this.inFlightTick;
    } finally {
      this.inFlightTick = null;
    }
  }
}
