import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Admin Operations, Corrections & Dashboard (Phase D)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.player.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.matchAuditLog.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.player.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  async function createAuthToken(role: Role, email: string): Promise<string> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: role === Role.ADMIN ? 'Admin Ops' : 'Fan User',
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

  it('enforces admin authorization on dashboard, toss, innings, correction, and audit endpoints', async () => {
    const app = createApp();
    const fanToken = await createAuthToken(Role.FAN, 'fan-d@example.com');

    await request(app).get('/api/admin/dashboard').expect(401);
    await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(403);

    await request(app)
      .patch('/api/admin/matches/demo/toss')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ tossWinner: 'India', tossDecision: 'BAT' })
      .expect(403);

    await request(app)
      .post('/api/admin/matches/demo/innings/complete')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(403);

    await request(app)
      .post('/api/admin/matches/demo/balls/correct')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ reason: 'test', confirmed: true, replacement: { runs: 1 } })
      .expect(403);
  });

  it('manages toss, innings transitions, duplicate ball prevention, audited correction, completion, and dashboard', async () => {
    const publisher = new InMemoryBallEventPublisher();
    const app = createApp({ publisher });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-d@example.com');

    try {
      const createRes = await request(app)
        .post('/api/admin/matches')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          team1: 'India',
          team2: 'South Africa',
          format: 'T20',
          oversLimit: 20,
          venue: 'Narendra Modi Stadium',
          scheduledAt: '2026-12-29T14:00:00.000Z',
          tournamentName: 'Champions Cup 2026',
        });
      expect(createRes.status).toBe(201);
      const matchId = createRes.body.match.id as string;

      // Toss validation: invalid winner rejected
      await request(app)
        .patch(`/api/admin/matches/${matchId}/toss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ tossWinner: 'Australia', tossDecision: 'BAT' })
        .expect(400);

      // Valid toss
      const tossRes = await request(app)
        .patch(`/api/admin/matches/${matchId}/toss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ tossWinner: 'india', tossDecision: 'BAT' });
      expect(tossRes.status).toBe(200);
      expect(tossRes.body.match.tossWinner).toBe('India');
      expect(tossRes.body.match.tossDecision).toBe('BAT');

      // Start match
      await request(app)
        .post(`/api/admin/matches/${matchId}/start`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // Duplicate delivery prevention via clientRequestId
      const reqId = 'dedup-ball-1';
      const firstBall = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 4, clientRequestId: reqId });
      expect(firstBall.status).toBe(201);

      const dupBall = await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 4, clientRequestId: reqId });
      expect(dupBall.status).toBe(201);
      expect(dupBall.body.ball.seq).toBe(firstBall.body.ball.seq);

      const ballCountAfterDedup = await prisma.ball.count({ where: { matchId } });
      expect(ballCountAfterDedup).toBe(1);

      // Toss cannot be changed once balls are bowled
      await request(app)
        .patch(`/api/admin/matches/${matchId}/toss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ tossWinner: 'South Africa', tossDecision: 'BOWL' })
        .expect(409);

      // Audited correction requires explicit confirmation
      await request(app)
        .post(`/api/admin/matches/${matchId}/balls/correct`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          reason: 'Misclicked 4 instead of 6',
          confirmed: false,
          replacement: { runs: 6 },
        })
        .expect(400);

      // Valid audited correction replaces #1 (4) with #1 (6)
      const correctRes = await request(app)
        .post(`/api/admin/matches/${matchId}/balls/correct`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          reason: 'Boundary cleared the rope for 6',
          confirmed: true,
          replacement: { runs: 6 },
        });
      expect(correctRes.status).toBe(200);
      expect(correctRes.body.undoneSeq).toBe(1);
      expect(correctRes.body.ball.runs).toBe(6);
      expect(correctRes.body.innings.runs).toBe(6);

      // Cannot start innings 2 while innings 1 is still IN_PROGRESS
      await request(app)
        .post(`/api/admin/matches/${matchId}/innings/start`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      // Complete innings 1
      const endInn1 = await request(app)
        .post(`/api/admin/matches/${matchId}/innings/complete`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(endInn1.status).toBe(200);
      expect(endInn1.body.match.innings[0].status).toBe('COMPLETED');

      // Cannot record balls into completed innings
      await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 1 })
        .expect(409);

      // Start innings 2
      const startInn2 = await request(app)
        .post(`/api/admin/matches/${matchId}/innings/start`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(startInn2.status).toBe(200);
      expect(startInn2.body.match.currentInnings).toBe(2);
      expect(startInn2.body.match.innings[1].status).toBe('IN_PROGRESS');

      // Score 1 run in innings 2 and complete with TIE or WIN
      await request(app)
        .post(`/api/admin/matches/${matchId}/balls`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 6 })
        .expect(201);

      const completeTie = await request(app)
        .post(`/api/admin/matches/${matchId}/complete`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ force: true, resultType: 'TIE' });
      expect(completeTie.status).toBe(200);
      expect(completeTie.body.match.status).toBe('COMPLETED');
      expect(completeTie.body.match.resultType).toBe('TIE');
      expect(completeTie.body.match.resultText).toBe('Match tied');

      // Audit logs captured toss, correction, innings transitions, and completion
      const auditRes = await request(app)
        .get(`/api/admin/matches/${matchId}/audit`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(auditRes.status).toBe(200);
      const actions = auditRes.body.logs.map((l: { action: string }) => l.action);
      expect(actions).toContain('UPDATE_TOSS');
      expect(actions).toContain('CORRECT_BALL');
      expect(actions).toContain('COMPLETE_INNINGS');
      expect(actions).toContain('START_INNINGS');
      expect(actions).toContain('COMPLETE_MATCH');

      // Dashboard overview reflects completed match
      const dashRes = await request(app)
        .get('/api/admin/dashboard')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.counts.totalMatches).toBe(1);
      expect(dashRes.body.counts.completedMatches).toBe(1);
      expect(dashRes.body.recentMatches).toHaveLength(1);
    } finally {
      await publisher.close();
    }
  });
});
