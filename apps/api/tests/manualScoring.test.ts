import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import type { WsMatchEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import type { AiProvider } from '../src/services/aiProvider.service';
import { CommentaryService } from '../src/services/commentary.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import { MatchSimulator } from '../src/services/matchSimulator.service';
import { OutboxWorker } from '../src/services/outboxWorker.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Manual Live Scoring & Undo (Phase B)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  async function createAuthToken(role: Role, email: string): Promise<string> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: role === Role.ADMIN ? 'Scorer Admin' : 'Cricket Fan',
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

  it('enforces ADMIN authorization and prevents manual scoring on simulated matches', async () => {
    const app = createApp();
    const fanToken = await createAuthToken(Role.FAN, 'fan-scorer@example.com');
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-scorer@example.com');

    await prisma.match.create({
      data: {
        id: 'sim-only-match',
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        isSimulated: true,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    const unauth = await request(app)
      .post('/api/admin/matches/sim-only-match/balls')
      .send({ runs: 1 });
    expect(unauth.status).toBe(401);

    const fanDenied = await request(app)
      .post('/api/admin/matches/sim-only-match/balls')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ runs: 1 });
    expect(fanDenied.status).toBe(403);

    const manualOnSim = await request(app)
      .post('/api/admin/matches/sim-only-match/balls')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 1 });
    expect(manualOnSim.status).toBe(409);

    await prisma.match.create({
      data: {
        id: 'manual-only-match',
        team1: 'India',
        team2: 'England',
        status: MatchStatus.LIVE,
        isSimulated: false,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    const sim = new MatchSimulator({ matchId: 'manual-only-match', intervalMs: 50 });
    const simStarted = await sim.start();
    expect(simStarted).toBe(false);
    expect(sim.isRunning()).toBe(false);
  });

  it('tracks striker rotation, bowler changes, extras, wickets, AI commentary, WebSocket events, and undo', async () => {
    const publisher = new InMemoryBallEventPublisher();
    const outboxWorker = new OutboxWorker({ publisher, pollIntervalMs: 25 });
    const publishedEvents: WsMatchEvent[] = [];
    const unsubscribe = await publisher.subscribe((_matchId, event) => {
      publishedEvents.push(event);
    });

    const mockAiProvider: AiProvider = {
      async generateText(): Promise<string> {
        return 'Crisp stroke through the covers for a run.';
      },
    };
    const commentaryService = new CommentaryService({
      publisher,
      aiProvider: mockAiProvider,
      requireActiveViewers: false,
    });

    const app = createApp({ publisher, commentaryService });
    const adminToken = await createAuthToken(Role.ADMIN, 'scorer@example.com');

    try {
      const createRes = await request(app)
        .post('/api/admin/matches')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          team1: 'India',
          team2: 'New Zealand',
          format: 'T20',
          oversLimit: 2,
          venue: 'Wankhede Stadium',
          scheduledAt: '2026-12-26T14:00:00.000Z',
        });
      expect(createRes.status).toBe(201);
      const matchId = createRes.body.match.id as string;

      await request(app)
        .post(`/api/admin/matches/${matchId}/start`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // Set initial striker, non-striker, and bowler
      const playersRes = await request(app)
        .patch(`/api/admin/matches/${matchId}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          strikerName: 'R. Sharma',
          nonStrikerName: 'S. Gill',
          bowlerName: 'T. Boult',
        });
      expect(playersRes.status).toBe(200);
      expect(playersRes.body.match.innings[0]).toMatchObject({
        strikerName: 'R. Sharma',
        nonStrikerName: 'S. Gill',
        bowlerName: 'T. Boult',
      });

      // Ball 1: 1 run -> striker and non-striker swap
      const b1 = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 1 });
      expect(b1.status).toBe(201);
      expect(b1.body.ball).toMatchObject({
        seq: 1,
        over: 1,
        ball: 1,
        strikerName: 'R. Sharma',
        nonStrikerName: 'S. Gill',
        bowlerName: 'T. Boult',
      });
      expect(b1.body.innings).toMatchObject({
        runs: 1,
        legalBalls: 1,
        strikerName: 'S. Gill',
        nonStrikerName: 'R. Sharma',
        bowlerName: 'T. Boult',
      });

      // Ball 2: Wide (1 extra) -> legalBalls stays 1
      const b2 = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 0, extras: 1, extraType: 'WIDE' });
      expect(b2.status).toBe(201);
      expect(b2.body.innings.legalBalls).toBe(1);
      expect(b2.body.innings.runs).toBe(2);

      // Ball 3: Leg-bye (2 extras, legal) -> legalBalls becomes 2
      const b3 = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 0, extras: 2, extraType: 'LEG_BYE' });
      expect(b3.status).toBe(201);
      expect(b3.body.innings.legalBalls).toBe(2);
      expect(b3.body.innings.runs).toBe(4);

      // Ball 4: Wicket with nextBatterName
      const b4 = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          runs: 0,
          wicket: true,
          dismissalType: 'bowled',
          nextBatterName: 'V. Kohli',
        });
      expect(b4.status).toBe(201);
      expect(b4.body.innings.wickets).toBe(1);
      expect(b4.body.innings.strikerName).toBe('V. Kohli');
      expect(b4.body.innings.legalBalls).toBe(3);

      // Balls 5, 6, 7 (dot balls) -> completes over 1, swaps strike, clears bowlerName
      await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 0 })
        .expect(201);
      await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 0 })
        .expect(201);
      const b7 = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 4 });
      expect(b7.status).toBe(201);
      expect(b7.body.innings.legalBalls).toBe(6);
      expect(b7.body.innings.overs).toBe('1.0');
      expect(b7.body.innings.strikerName).toBe('R. Sharma');
      expect(b7.body.innings.nonStrikerName).toBe('V. Kohli');
      expect(b7.body.innings.bowlerName).toBeNull();

      // Wait briefly for async commentary to persist and drain outbox events
      await new Promise((resolve) => setTimeout(resolve, 100));
      while ((await outboxWorker.processPendingBatch()) > 0) {
        // Drain all queued outbox events for this match
      }
      const commCount = await prisma.ballCommentary.count({ where: { matchId } });
      expect(commCount).toBeGreaterThan(0);

      // Undo last ball (seq 7) -> reverts runs by 4, legalBalls back to 5, restores bowlerName
      const undoRes = await request(app)
        .delete(`/api/admin/matches/${matchId}/balls/last`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(undoRes.status).toBe(200);
      expect(undoRes.body.undoneSeq).toBe(7);
      expect(undoRes.body.match.innings[0]).toMatchObject({
        runs: 4,
        wickets: 1,
        legalBalls: 5,
        overs: '0.5',
        strikerName: 'V. Kohli',
        nonStrikerName: 'R. Sharma',
        bowlerName: 'T. Boult',
      });

      while ((await outboxWorker.processPendingBatch()) > 0) {
        // Drain the BALL_UNDONE outbox event
      }

      expect(publishedEvents.some((e) => e.type === 'ball')).toBe(true);
      expect(
        publishedEvents.some(
          (e) => e.type === 'ball_undone' && e.undoneSeq === 7,
        ),
      ).toBe(true);
    } finally {
      await unsubscribe();
      await publisher.close();
    }
  });
});
