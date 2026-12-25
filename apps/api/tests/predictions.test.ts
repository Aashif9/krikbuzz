import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ExtraType, MatchStatus, Role } from '@prisma/client';
import type { WsLeaderboardEvent } from '@krikbuzz/types';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import { completeCurrentInnings } from '../src/services/adminMatch.service';
import { recordDelivery } from '../src/services/cricketScoring.service';
import {
  RedisBallEventPublisher,
  type RedisPubSubClients,
} from '../src/services/eventPublisher.service';
import { OutboxWorker } from '../src/services/outboxWorker.service';
import {
  computeBucket,
  computePredictionPoints,
  scorePredictionsForOver,
} from '../src/services/prediction.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const MATCH_ID = 'test-pred-match';
const PASSWORD = 'StrongPassword123!';

async function signupFan(name: string, email: string): Promise<{
  token: string;
  userId: string;
}> {
  const res = await request(app).post('/api/auth/signup').send({
    name,
    email,
    password: PASSWORD,
  });
  return {
    token: res.body.token as string,
    userId: res.body.user.id as string,
  };
}

function createMockRedisBroker(): () => RedisPubSubClients {
  const bus = new EventEmitter();

  return () => {
    const localListeners = new Map<
      (...args: unknown[]) => void,
      (channel: string, message: string) => void
    >();

    return {
      pub: {
        publish: async (channel: string, message: string) => {
          bus.emit('message', channel, message);
          return 1;
        },
        quit: async () => 'OK',
      },
      sub: {
        psubscribe: async () => 1,
        punsubscribe: async () => 1,
        on: ((event: string, listener: (...args: unknown[]) => void) => {
          if (event === 'pmessage') {
            const wrapped = (channel: string, message: string) => {
              listener('krikbuzz:match:*:balls', channel, message);
            };
            localListeners.set(listener, wrapped);
            bus.on('message', wrapped);
          }
          return undefined as never;
        }) as RedisPubSubClients['sub']['on'],
        off: ((event: string, listener: (...args: unknown[]) => void) => {
          if (event === 'pmessage') {
            const wrapped = localListeners.get(listener);
            if (wrapped) {
              bus.off('message', wrapped);
              localListeners.delete(listener);
            }
          }
          return undefined as never;
        }) as RedisPubSubClients['sub']['off'],
        quit: async () => 'OK',
      },
    };
  };
}

describe('Over Predictions & Leaderboard', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.predictionScore.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        team1: 'India',
        team2: 'Australia',
        oversLimit: 20,
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.predictionScore.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  it('computes buckets and points for exact (10), adjacent (3), and miss (0)', () => {
    expect(computeBucket(0)).toBe('0-5');
    expect(computeBucket(5)).toBe('0-5');
    expect(computeBucket(6)).toBe('6-10');
    expect(computeBucket(10)).toBe('6-10');
    expect(computeBucket(11)).toBe('11+');

    expect(computePredictionPoints('0-5', '0-5')).toBe(10);
    expect(computePredictionPoints('0-5', '6-10')).toBe(3);
    expect(computePredictionPoints('6-10', '11+')).toBe(3);
    expect(computePredictionPoints('0-5', '11+')).toBe(0);
    expect(computePredictionPoints('11+', '0-5')).toBe(0);
  });

  it('allows first-over prediction before ball 1, enforces fan auth, rejects invalid inputs, and rejects duplicates', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: 'Admin User',
        email: 'admin@example.com',
        passwordHash,
        role: Role.ADMIN,
      },
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: PASSWORD,
    });
    const adminDenied = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(adminDenied.status).toBe(403);

    const fan = await signupFan('Asha', 'asha@example.com');
    const fan2 = await signupFan('Vikram', 'vikram@example.com');

    const invalidBucket = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '15-20' });
    expect(invalidBucket.status).toBe(400);

    const invalidOverZero = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(invalidOverZero.status).toBe(400);

    const invalidOverBeyondLimit = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 21, bucket: '6-10' });
    expect(invalidOverBeyondLimit.status).toBe(400);

    const created = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    expect(created.status).toBe(201);
    expect(created.body.prediction).toMatchObject({
      userId: fan.userId,
      matchId: MATCH_ID,
      innings: 1,
      over: 1,
      bucket: '6-10',
    });

    // Two different fans can predict the same over
    const created2 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(created2.status).toBe(201);

    // One fan cannot submit twice for the same over
    const duplicate = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(duplicate.status).toBe(409);

    // Simultaneous submissions cannot bypass the unique constraint
    const [simA, simB] = await Promise.all([
      request(app)
        .post(`/api/matches/${MATCH_ID}/predictions`)
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 2, bucket: '0-5' }),
      request(app)
        .post(`/api/matches/${MATCH_ID}/predictions`)
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 2, bucket: '11+' }),
    ]);
    const statuses = [simA.status, simB.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('locks predictions as soon as the target over begins (even on a wide or no-ball) and exposes status API', async () => {
    const fan = await signupFan('Ravi', 'ravi@example.com');

    const openStatus = await request(app).get(
      `/api/matches/${MATCH_ID}/predictions/status?innings=1&over=1`,
    );
    expect(openStatus.status).toBe(200);
    expect(openStatus.body).toMatchObject({
      matchId: MATCH_ID,
      innings: 1,
      over: 1,
      status: 'OPEN',
      actualRuns: null,
      actualBucket: null,
    });

    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    // Wide as first delivery of over 1
    await recordDelivery(MATCH_ID, {
      runs: 0,
      extras: 1,
      extraType: ExtraType.WIDE,
      wicket: false,
    });

    const lockedOver1 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(lockedOver1.status).toBe(409);

    const lockedStatus = await request(app).get(
      `/api/matches/${MATCH_ID}/predictions/status?innings=1&over=1`,
    );
    expect(lockedStatus.status).toBe(200);
    expect(lockedStatus.body.status).toBe('LOCKED');

    // Fan's prediction history shows LOCKED
    const myPreds = await request(app)
      .get(`/api/matches/${MATCH_ID}/predictions?innings=1&over=1`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(myPreds.status).toBe(200);
    expect(myPreds.body.predictions).toHaveLength(1);
    expect(myPreds.body.predictions[0]).toMatchObject({
      innings: 1,
      over: 1,
      bucket: '6-10',
      status: 'LOCKED',
      points: null,
    });

    // Finish over 1 (6 legal balls), then bowl a NO_BALL as first delivery of over 2
    for (let i = 0; i < 6; i += 1) {
      await recordDelivery(MATCH_ID, {
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    }
    await recordDelivery(MATCH_ID, {
      runs: 0,
      extras: 1,
      extraType: ExtraType.NO_BALL,
      wicket: false,
    });

    const lockedOver2 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(lockedOver2.status).toBe(409);

    const openOver3 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 3, bucket: '6-10' });
    expect(openOver3.status).toBe(201);
  });

  it('scores all three outcomes (10, 3, 0) including extras, requires 6 legal balls, and populates leaderboard', async () => {
    const fanExact = await signupFan('Exact Fan', 'exact@example.com');
    const fanAdjacent = await signupFan('Adjacent Fan', 'adj@example.com');
    const fanMiss = await signupFan('Miss Fan', 'miss@example.com');
    await signupFan('No Pred Fan', 'nopred@example.com');

    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });

    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanAdjacent.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanMiss.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    // 1 wide (1 run) + 1 single (1 run) + 4 dot balls = 5 legal balls (NOT complete yet!)
    await recordDelivery(MATCH_ID, {
      runs: 0,
      extras: 1,
      extraType: ExtraType.WIDE,
      wicket: false,
    });
    await recordDelivery(MATCH_ID, {
      runs: 1,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    for (let i = 0; i < 4; i += 1) {
      await recordDelivery(MATCH_ID, {
        runs: 0,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    }

    const midOverLeaderboard = await request(app).get(
      `/api/matches/${MATCH_ID}/leaderboard`,
    );
    expect(midOverLeaderboard.body.leaderboard).toEqual([]);

    // 6th legal ball completes the over (total = 2 runs -> "0-5")
    await recordDelivery(MATCH_ID, {
      runs: 0,
      extras: 0,
      extraType: null,
      wicket: false,
    });

    const scoredStatus = await request(app).get(
      `/api/matches/${MATCH_ID}/predictions/status?innings=1&over=1`,
    );
    expect(scoredStatus.status).toBe(200);
    expect(scoredStatus.body).toMatchObject({
      status: 'SCORED',
      actualRuns: 2,
      actualBucket: '0-5',
    });

    const exactHistory = await request(app)
      .get(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanExact.token}`);
    expect(exactHistory.status).toBe(200);
    expect(exactHistory.body.predictions[0]).toMatchObject({
      innings: 1,
      over: 1,
      bucket: '0-5',
      status: 'SCORED',
      actualRuns: 2,
      actualBucket: '0-5',
      points: 10,
    });

    const leaderboardRes = await request(app).get(
      `/api/matches/${MATCH_ID}/leaderboard`,
    );
    expect(leaderboardRes.status).toBe(200);
    expect(leaderboardRes.body.leaderboard).toEqual([
      {
        rank: 1,
        userId: fanExact.userId,
        name: 'Exact Fan',
        totalPoints: 10,
        totalPredictions: 1,
        correctPredictions: 1,
        predictionsScored: 1,
      },
      {
        rank: 2,
        userId: fanAdjacent.userId,
        name: 'Adjacent Fan',
        totalPoints: 3,
        totalPredictions: 1,
        correctPredictions: 0,
        predictionsScored: 1,
      },
      {
        rank: 3,
        userId: fanMiss.userId,
        name: 'Miss Fan',
        totalPoints: 0,
        totalPredictions: 1,
        correctPredictions: 0,
        predictionsScored: 1,
      },
    ]);
  });

  it('finalizes and scores mid-over predictions when innings ends by wickets or manual completion, and isolates innings', async () => {
    const fan = await signupFan('Innings Fan', 'innings@example.com');

    // Submit for Innings 1 Over 1 AND Innings 2 Over 1 — must never collide
    const p1 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    const p2 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 2, over: 1, bucket: '0-5' });
    expect(p1.status).toBe(201);
    expect(p2.status).toBe(201);

    // Bowl 2 deliveries totaling 7 runs in innings 1 over 1, then manually complete innings 1 mid-over
    await recordDelivery(MATCH_ID, {
      runs: 6,
      extras: 0,
      extraType: null,
      wicket: false,
    });
    await recordDelivery(MATCH_ID, {
      runs: 1,
      extras: 0,
      extraType: null,
      wicket: false,
    });

    await completeCurrentInnings(MATCH_ID);

    const preds = await request(app)
      .get(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(preds.status).toBe(200);
    expect(preds.body.predictions).toHaveLength(2);
    expect(preds.body.predictions[0]).toMatchObject({
      innings: 1,
      over: 1,
      status: 'SCORED',
      actualRuns: 7,
      actualBucket: '6-10',
      points: 10,
    });
    expect(preds.body.predictions[1]).toMatchObject({
      innings: 2,
      over: 1,
      status: 'OPEN',
      actualRuns: null,
      actualBucket: null,
      points: null,
    });
  });

  it('prevents duplicate scoring under concurrent scoring calls', async () => {
    const fan = await signupFan('Concurrent Fan', 'conc@example.com');
    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    // Manually insert 6 balls totaling 8 runs without triggering automatic scoring
    for (let i = 1; i <= 6; i += 1) {
      await prisma.ball.create({
        data: {
          matchId: MATCH_ID,
          innings: 1,
          seq: i,
          over: 1,
          ball: i,
          runs: i <= 2 ? 4 : 0,
          extras: 0,
          extraType: null,
          wicket: false,
        },
      });
    }

    const results = await Promise.all([
      scorePredictionsForOver(MATCH_ID, 1, 1),
      scorePredictionsForOver(MATCH_ID, 1, 1),
      scorePredictionsForOver(MATCH_ID, 1, 1),
      scorePredictionsForOver(MATCH_ID, 1, 1),
    ]);

    const totalInserted = results.reduce((sum, count) => sum + count, 0);
    expect(totalInserted).toBe(1);

    const scoreRows = await prisma.predictionScore.findMany();
    expect(scoreRows).toHaveLength(1);
    expect(scoreRows[0]?.points).toBe(10);
    expect(scoreRows[0]?.actualRuns).toBe(8);
    expect(scoreRows[0]?.actualBucket).toBe('6-10');
  });

  it('broadcasts leaderboard updates over Redis Pub/Sub and WebSocket when an over is scored', async () => {
    const fan = await signupFan('WS Fan', 'wsfan@example.com');
    await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });

    const createClient = createMockRedisBroker();
    const publisher = new RedisBallEventPublisher(createClient());
    const server = http.createServer(app);
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });
    const outboxWorker = new OutboxWorker({
      publisher,
      pollIntervalMs: 25,
    });
    outboxWorker.start();

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);

    const leaderboardEvents: WsLeaderboardEvent[] = [];
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'leaderboard') {
        leaderboardEvents.push(parsed as WsLeaderboardEvent);
      }
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    try {
      for (let i = 0; i < 6; i += 1) {
        await recordDelivery(MATCH_ID, {
          runs: 0,
          extras: 0,
          extraType: null,
          wicket: false,
        });
      }

      const deadline = Date.now() + 3000;
      while (leaderboardEvents.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }

      expect(leaderboardEvents).toHaveLength(1);
      expect(leaderboardEvents[0]).toMatchObject({
        type: 'leaderboard',
        matchId: MATCH_ID,
        leaderboard: [
          {
            rank: 1,
            userId: fan.userId,
            name: 'WS Fan',
            totalPoints: 10,
            totalPredictions: 1,
            correctPredictions: 1,
            predictionsScored: 1,
          },
        ],
      });
    } finally {
      ws.close();
      await outboxWorker.stop();
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
