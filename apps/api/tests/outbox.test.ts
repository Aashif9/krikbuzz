import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import type { WsMatchEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import {
  correctLastBall,
  recordManualBall,
  undoManualBall,
} from '../src/services/adminMatch.service';
import {
  recordDelivery,
  undoLastDelivery,
} from '../src/services/cricketScoring.service';
import {
  InMemoryBallEventPublisher,
  type BallEventPublisher,
} from '../src/services/eventPublisher.service';
import { MatchSimulator } from '../src/services/matchSimulator.service';
import { OutboxWorker } from '../src/services/outboxWorker.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Transactional Outbox Pattern (Reliable Live Ball Delivery)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  async function createMatch(id: string, isSimulated = false): Promise<string> {
    await prisma.match.create({
      data: {
        id,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated,
        innings: { create: { inningsNumber: 1 } },
      },
    });
    return id;
  }

  async function createAuthToken(role: Role, email: string): Promise<string> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: role === Role.ADMIN ? 'Outbox Admin' : 'Outbox Fan',
        email,
        passwordHash,
        role,
      },
    });

    const app = createApp();
    const res = await request(app).post('/api/auth/login').send({
      email,
      password: TEST_PASSWORD,
    });
    return res.body.token as string;
  }

  it('atomically creates Ball + OutboxEvent in the same transaction and rolls back both on failure', async () => {
    const matchId = await createMatch('outbox-atomic');

    const result = await recordDelivery(matchId, {
      runs: 4,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    expect(result).not.toBeNull();

    const outboxRows = await prisma.outboxEvent.findMany({
      where: { aggregateId: matchId },
    });
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]).toMatchObject({
      aggregateId: matchId,
      eventType: 'BALL_RECORDED',
      publishedAt: null,
      attempts: 0,
    });
    const payload = outboxRows[0]!.payload as unknown as WsMatchEvent & {
      eventId?: string;
    };
    expect(payload.type).toBe('ball');
    expect(payload.eventId).toBe(outboxRows[0]!.id);

    // Simulate a database failure mid-transaction (e.g. invalid FK strikerId)
    await expect(
      recordDelivery(matchId, {
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
        strikerId: '00000000-0000-0000-0000-000000000000',
      }),
    ).rejects.toThrow();

    // Neither a second Ball nor a second OutboxEvent should exist after rollback.
    expect(await prisma.ball.count({ where: { matchId } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: matchId } })).toBe(
      1,
    );
  });

  it('handles Redis failures with exponential backoff and recovers pending events on restart', async () => {
    const matchId = await createMatch('outbox-retry');
    await recordDelivery(matchId, {
      runs: 6,
      extras: 0,
      extraType: null,
      wicket: false,
    });

    let shouldFail = true;
    const published: WsMatchEvent[] = [];
    const flakyPublisher: BallEventPublisher = {
      async publish(_id, event) {
        if (shouldFail) {
          throw new Error('Redis connection refused');
        }
        published.push(event);
      },
      async subscribe() {
        return async () => undefined;
      },
      async close() {
        return undefined;
      },
    };

    const worker1 = new OutboxWorker({
      publisher: flakyPublisher,
      baseBackoffMs: 50,
      maxBackoffMs: 500,
    });

    const firstAttemptCount = await worker1.processPendingBatch();
    expect(firstAttemptCount).toBe(0);

    const failedRow = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: matchId },
    });
    expect(failedRow.publishedAt).toBeNull();
    expect(failedRow.attempts).toBe(1);
    expect(failedRow.lastError).toBe('Redis connection refused');
    expect(failedRow.nextRetryAt).not.toBeNull();

    // Immediately polling before backoff elapses must not claim the event prematurely.
    expect(await worker1.processPendingBatch()).toBe(0);

    // Simulate process restart + Redis recovery after backoff window
    await new Promise((resolve) => setTimeout(resolve, 65));
    shouldFail = false;

    const restartedWorker = new OutboxWorker({
      publisher: flakyPublisher,
      baseBackoffMs: 50,
      maxBackoffMs: 500,
    });
    const recoveredCount = await restartedWorker.processPendingBatch();
    expect(recoveredCount).toBe(1);
    expect(published).toHaveLength(1);

    const publishedRow = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: failedRow.id },
    });
    expect(publishedRow.publishedAt).not.toBeNull();
    expect(publishedRow.lastError).toBeNull();
  });

  it('prevents concurrent workers from double-claiming and preserves per-match ordering', async () => {
    const matchA = await createMatch('outbox-order-a');
    const matchB = await createMatch('outbox-order-b');

    await recordDelivery(matchA, {
      runs: 1,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    await recordDelivery(matchA, {
      runs: 2,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    await recordDelivery(matchA, {
      runs: 4,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    await recordDelivery(matchB, {
      runs: 6,
      extras: 0,
      extraType: null,
      wicket: false,
    });

    const delivered: Array<{ matchId: string; seq: number; eventId?: string }> =
      [];
    const publisher = new InMemoryBallEventPublisher();
    const unsubscribe = await publisher.subscribe((matchId, event) => {
      if (event.type === 'ball') {
        delivered.push({ matchId, seq: event.seq, eventId: event.eventId });
      }
    });

    const worker1 = new OutboxWorker({ publisher, workerId: 'w1', batchSize: 10 });
    const worker2 = new OutboxWorker({ publisher, workerId: 'w2', batchSize: 10 });

    try {
      // Run 3 rounds of concurrent worker polling until all 4 events drain.
      for (let i = 0; i < 4; i += 1) {
        await Promise.all([
          worker1.processPendingBatch(),
          worker2.processPendingBatch(),
        ]);
      }

      const matchASeqs = delivered
        .filter((d) => d.matchId === matchA)
        .map((d) => d.seq);
      const matchBSeqs = delivered
        .filter((d) => d.matchId === matchB)
        .map((d) => d.seq);

      expect(matchASeqs).toEqual([1, 2, 3]);
      expect(matchBSeqs).toEqual([1]);

      const uniqueEventIds = new Set(delivered.map((d) => d.eventId));
      expect(uniqueEventIds.size).toBe(4);
    } finally {
      await unsubscribe();
      await publisher.close();
    }
  });

  it('integrates with manual scoring, simulator, undo, and correction flows without direct publishing', async () => {
    const manualMatch = await createMatch('outbox-manual', false);
    const simMatch = await createMatch('outbox-sim', true);

    const publisher = new InMemoryBallEventPublisher();
    const published: WsMatchEvent[] = [];
    const unsubscribe = await publisher.subscribe((_id, event) => {
      published.push(event);
    });

    try {
      // Manual ball writes outbox event without publishing directly
      await recordManualBall(manualMatch, { runs: 1 }, { publisher });
      expect(published).toHaveLength(0);

      // Simulator tick writes outbox event without publishing directly
      const sim = new MatchSimulator({
        matchId: simMatch,
        publisher,
        outcomeGenerator: () => ({
          runs: 4,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });
      await sim.tick();
      expect(published).toHaveLength(0);

      // Correct last ball on manual match atomically creates BALL_UNDONE + BALL_CORRECTED
      const corrected = await correctLastBall(manualMatch, {
        reason: 'Umpire signaled boundary instead of single',
        replacement: { runs: 4 },
      });
      expect(corrected.ball.runs).toBe(4);
      expect(corrected.match.innings[0]!.runs).toBe(4);

      // Undo last delivery creates BALL_UNDONE
      await undoManualBall(manualMatch);
      expect(await prisma.ball.count({ where: { matchId: manualMatch } })).toBe(0);

      // Verify outbox rows for manual match: BALL_RECORDED, BALL_UNDONE, BALL_CORRECTED, BALL_UNDONE
      const manualOutbox = await prisma.outboxEvent.findMany({
        where: { aggregateId: manualMatch },
        orderBy: { createdAt: 'asc' },
      });
      expect(manualOutbox.map((e) => e.eventType)).toEqual([
        'BALL_RECORDED',
        'BALL_UNDONE',
        'BALL_CORRECTED',
        'BALL_UNDONE',
      ]);

      // Drain all pending events through OutboxWorker
      const worker = new OutboxWorker({ publisher, batchSize: 10 });
      while ((await worker.processPendingBatch()) > 0) {
        // drain
      }
      expect(published).toHaveLength(5);
    } finally {
      await unsubscribe();
      await publisher.close();
    }
  });

  it('exposes ADMIN-only outbox diagnostics at GET /api/admin/outbox/diagnostics', async () => {
    const matchId = await createMatch('outbox-diag');
    await recordDelivery(matchId, {
      runs: 2,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    await undoLastDelivery(matchId);

    const publisher = new InMemoryBallEventPublisher();
    const outboxWorker = new OutboxWorker({ publisher });
    const app = createApp({ publisher, outboxWorker });

    const fanToken = await createAuthToken(Role.FAN, 'diag-fan@example.com');
    const adminToken = await createAuthToken(Role.ADMIN, 'diag-admin@example.com');

    const unauth = await request(app).get('/api/admin/outbox/diagnostics');
    expect(unauth.status).toBe(401);

    const fanDenied = await request(app)
      .get('/api/admin/outbox/diagnostics')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanDenied.status).toBe(403);

    const beforeDrain = await request(app)
      .get('/api/admin/outbox/diagnostics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(beforeDrain.status).toBe(200);
    expect(beforeDrain.body.pendingCount).toBe(2);
    expect(beforeDrain.body.publishedCount).toBe(0);
    expect(beforeDrain.body.oldestPendingAgeMs).toBeGreaterThanOrEqual(0);
    expect(beforeDrain.body.worker.running).toBe(false);

    while ((await outboxWorker.processPendingBatch()) > 0) {
      // drain
    }

    const afterDrain = await request(app)
      .get('/api/admin/outbox/diagnostics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterDrain.status).toBe(200);
    expect(afterDrain.body.pendingCount).toBe(0);
    expect(afterDrain.body.publishedCount).toBe(2);

    await publisher.close();
  });
});
