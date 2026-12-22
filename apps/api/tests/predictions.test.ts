import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ExtraType, MatchStatus, Role } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import { recordDelivery } from '../src/services/cricketScoring.service';
import {
  computeBucket,
  computePredictionPoints,
  scorePredictionsForOver,
} from '../src/services/prediction.service';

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

describe('Over Predictions & Leaderboard', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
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
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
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

  it('allows first-over prediction before ball 1, enforces fan auth, and rejects duplicates', async () => {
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

    const duplicate = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(duplicate.status).toBe(409);
  });

  it('locks predictions as soon as the target over begins (even on a wide)', async () => {
    const fan = await signupFan('Ravi', 'ravi@example.com');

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

    const openOver2 = await request(app)
      .post(`/api/matches/${MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(openOver2.status).toBe(201);
  });

  it('scores all three outcomes (10, 3, 0) including extras and populates leaderboard', async () => {
    const fanExact = await signupFan('Exact Fan', 'exact@example.com');
    const fanAdjacent = await signupFan('Adjacent Fan', 'adj@example.com');
    const fanMiss = await signupFan('Miss Fan', 'miss@example.com');

    // Actual over 1 total will be 7 runs (6 off bat + 1 wide = "6-10"):
    // Exact ("6-10") -> 10 pts, Adjacent ("0-5") -> 3 pts, Miss ("0-5" vs "11+" tested in over 2).
    // Wait: for "0-5" vs "6-10" = 3 pts, "11+" vs "6-10" = 3 pts!
    // To test 0 pts in the same match, let's make over 1 score 2 runs ("0-5"):
    // fanExact ("0-5") -> 10 pts, fanAdjacent ("6-10") -> 3 pts, fanMiss ("11+") -> 0 pts!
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

    // 1 wide (1 run) + 1 single (1 run) + 5 dot balls = 2 total runs ("0-5")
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
    for (let i = 0; i < 5; i += 1) {
      await recordDelivery(MATCH_ID, {
        runs: 0,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    }

    const leaderboardRes = await request(app).get(
      `/api/matches/${MATCH_ID}/leaderboard`,
    );
    expect(leaderboardRes.status).toBe(200);
    expect(leaderboardRes.body.leaderboard).toEqual([
      {
        userId: fanExact.userId,
        name: 'Exact Fan',
        totalPoints: 10,
        predictionsScored: 1,
      },
      {
        userId: fanAdjacent.userId,
        name: 'Adjacent Fan',
        totalPoints: 3,
        predictionsScored: 1,
      },
      {
        userId: fanMiss.userId,
        name: 'Miss Fan',
        totalPoints: 0,
        predictionsScored: 1,
      },
    ]);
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
  });
});
