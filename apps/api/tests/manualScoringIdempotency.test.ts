import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { recordManualBall } from '../src/services/adminMatch.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('PostgreSQL-backed Manual Scoring Idempotency', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.manualBallIdempotency.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.player.deleteMany();
    await prisma.match.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.manualBallIdempotency.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.player.deleteMany();
    await prisma.match.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  async function createAdminUser(email: string): Promise<{ id: string; token: string }> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    const user = await prisma.user.create({
      data: {
        name: 'Admin Scorer',
        email,
        passwordHash,
        role: Role.ADMIN,
      },
    });

    const app = createApp();
    const res = await request(app).post('/api/auth/login').send({
      email,
      password: TEST_PASSWORD,
    });
    return { id: user.id, token: res.body.token as string };
  }

  async function createLiveManualMatch(matchId: string): Promise<void> {
    await prisma.match.create({
      data: {
        id: matchId,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: false,
        innings: {
          create: {
            inningsNumber: 1,
            strikerName: 'R. Sharma',
            nonStrikerName: 'V. Kohli',
            bowlerName: 'M. Starc',
          },
        },
      },
    });
  }

  it('records delivery on first request and returns identical stored result on retry without creating duplicates', async () => {
    const matchId = 'idemp-match-1';
    await createLiveManualMatch(matchId);
    const admin = await createAdminUser('admin-idemp-1@example.com');
    const app = createApp();

    const payload = {
      runs: 4,
      extras: 0,
      extraType: null,
      wicket: false,
      clientRequestId: 'req-key-001',
    };

    const firstRes = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send(payload);

    expect(firstRes.status).toBe(201);
    expect(firstRes.body.ball.seq).toBe(1);
    expect(firstRes.body.ball.runs).toBe(4);
    expect(firstRes.body.innings.runs).toBe(4);

    const retryRes = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send(payload);

    expect(retryRes.status).toBe(201);
    expect(retryRes.body).toEqual(firstRes.body);

    const balls = await prisma.ball.findMany({ where: { matchId } });
    expect(balls).toHaveLength(1);

    const idempotencyRows = await prisma.manualBallIdempotency.findMany({
      where: { matchId },
    });
    expect(idempotencyRows).toHaveLength(1);
  });

  it('returns HTTP 409 when reusing the same idempotency key with a different payload', async () => {
    const matchId = 'idemp-match-conflict';
    await createLiveManualMatch(matchId);
    const admin = await createAdminUser('admin-idemp-conflict@example.com');
    const app = createApp();

    const firstRes = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .set('Idempotency-Key', 'header-key-001')
      .send({
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    expect(firstRes.status).toBe(201);

    const conflictRes = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .set('Idempotency-Key', 'header-key-001')
      .send({
        runs: 6,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    expect(conflictRes.status).toBe(409);

    const balls = await prisma.ball.findMany({ where: { matchId } });
    expect(balls).toHaveLength(1);
    expect(balls[0]?.runs).toBe(1);
  });

  it('serializes concurrent identical requests and creates exactly one delivery', async () => {
    const matchId = 'idemp-match-concurrent';
    await createLiveManualMatch(matchId);
    const admin = await createAdminUser('admin-idemp-concurrent@example.com');
    const app = createApp();

    const payload = {
      runs: 2,
      extras: 0,
      extraType: null,
      wicket: false,
      clientRequestId: 'concurrent-key-001',
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/admin/matches/${matchId}/balls`)
          .set('Authorization', `Bearer ${admin.token}`)
          .send(payload),
      ),
    );

    for (const res of responses) {
      expect(res.status).toBe(201);
      expect(res.body.ball.seq).toBe(1);
      expect(res.body.ball.runs).toBe(2);
      expect(res.body.innings.runs).toBe(2);
    }

    const balls = await prisma.ball.findMany({ where: { matchId } });
    expect(balls).toHaveLength(1);
  });

  it('remains idempotent across separate API/service instances', async () => {
    const matchId = 'idemp-match-multi-instance';
    await createLiveManualMatch(matchId);
    const admin = await createAdminUser('admin-idemp-multi@example.com');

    const instanceA = createApp();
    const instanceB = createApp();

    const payload = {
      runs: 6,
      extras: 0,
      extraType: null,
      wicket: false,
      clientRequestId: 'multi-instance-key-1',
    };

    const resA = await request(instanceA)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send(payload);
    expect(resA.status).toBe(201);

    const resB = await request(instanceB)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send(payload);
    expect(resB.status).toBe(201);
    expect(resB.body).toEqual(resA.body);

    const balls = await prisma.ball.findMany({ where: { matchId } });
    expect(balls).toHaveLength(1);
  });

  it('allows separate deliveries with different idempotency keys and isolates keys per admin', async () => {
    const matchId = 'idemp-match-distinct';
    await createLiveManualMatch(matchId);
    const admin1 = await createAdminUser('admin-idemp-a@example.com');
    const admin2 = await createAdminUser('admin-idemp-b@example.com');
    const app = createApp();

    const res1 = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
        clientRequestId: 'shared-key-name',
      });
    expect(res1.status).toBe(201);
    expect(res1.body.ball.seq).toBe(1);

    const res2 = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
        clientRequestId: 'second-key-name',
      });
    expect(res2.status).toBe(201);
    expect(res2.body.ball.seq).toBe(2);

    const res3 = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${admin2.token}`)
      .send({
        runs: 2,
        extras: 0,
        extraType: null,
        wicket: false,
        clientRequestId: 'shared-key-name',
      });
    expect(res3.status).toBe(201);
    expect(res3.body.ball.seq).toBe(3);

    const balls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3]);
  });

  it('does not leave an incomplete idempotency record when the transaction rolls back', async () => {
    const matchId = 'idemp-match-rollback';
    await createLiveManualMatch(matchId);
    const admin = await createAdminUser('admin-idemp-rollback@example.com');

    await expect(
      recordManualBall(
        matchId,
        {
          runs: 1,
          extras: 0,
          extraType: null,
          wicket: false,
          strikerId: '00000000-0000-0000-0000-000000000000',
          clientRequestId: 'rollback-key-1',
        },
        {},
        admin.id,
      ),
    ).rejects.toThrow();

    const idempotencyRows = await prisma.manualBallIdempotency.findMany({
      where: { matchId },
    });
    expect(idempotencyRows).toHaveLength(0);

    const balls = await prisma.ball.findMany({ where: { matchId } });
    expect(balls).toHaveLength(0);

    // Retrying with the same key and valid payload succeeds after rollback
    const recovered = await recordManualBall(
      matchId,
      {
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
        clientRequestId: 'rollback-key-1',
      },
      {},
      admin.id,
    );
    expect(recovered.ball.seq).toBe(1);
    expect(recovered.ball.runs).toBe(1);
  });
});
