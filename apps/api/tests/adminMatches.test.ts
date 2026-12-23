import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { recordDelivery } from '../src/services/cricketScoring.service';
import { MatchSimulator } from '../src/services/matchSimulator.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Admin Match Management (Phase A)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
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
        name: role === Role.ADMIN ? 'Admin Ops' : 'Cricket Fan',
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

  it('rejects unauthenticated requests (401) and FAN users (403) on admin match APIs', async () => {
    const app = createApp();
    const fanToken = await createAuthToken(Role.FAN, 'fan-matches@example.com');

    const unauth = await request(app).get('/api/admin/matches');
    expect(unauth.status).toBe(401);

    const endpoints = [
      request(app).get('/api/admin/matches'),
      request(app).get('/api/admin/matches/demo'),
      request(app).post('/api/admin/matches').send({
        team1: 'India',
        team2: 'England',
        format: 'T20',
        venue: 'Eden Gardens',
        scheduledAt: '2026-12-25T14:00:00.000Z',
      }),
      request(app).patch('/api/admin/matches/demo').send({ venue: 'New Venue' }),
      request(app).post('/api/admin/matches/demo/start'),
      request(app).post('/api/admin/matches/demo/complete'),
    ];

    for (const reqPromise of endpoints) {
      const res = await reqPromise.set('Authorization', `Bearer ${fanToken}`);
      expect(res.status).toBe(403);
    }
  });

  it('validates invalid match configuration on POST /api/admin/matches', async () => {
    const app = createApp();
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-val@example.com');

    const sameTeams = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team1: 'India',
        team2: 'india',
        format: 'T20',
        venue: 'Wankhede',
        scheduledAt: '2026-12-25T14:00:00.000Z',
      });
    expect(sameTeams.status).toBe(400);

    const badOvers = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team1: 'India',
        team2: 'England',
        format: 'T20',
        oversLimit: 50,
        venue: 'Wankhede',
        scheduledAt: '2026-12-25T14:00:00.000Z',
      });
    expect(badOvers.status).toBe(400);

    const badTossWinner = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team1: 'India',
        team2: 'England',
        format: 'ODI',
        venue: 'Lords',
        scheduledAt: '2026-12-25T14:00:00.000Z',
        tossWinner: 'Australia',
        tossDecision: 'BAT',
      });
    expect(badTossWinner.status).toBe(400);
  });

  it('allows ADMIN to create, list, inspect, edit, start, and complete matches while preserving data', async () => {
    const app = createApp();
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-crud@example.com');

    const createRes = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team1: 'India',
        team2: 'England',
        format: 'ODI',
        venue: 'Eden Gardens, Kolkata',
        scheduledAt: '2026-12-28T09:00:00.000Z',
        tournamentName: 'Winter ODI Trophy',
      });

    expect(createRes.status).toBe(201);
    const created = createRes.body.match;
    expect(created.status).toBe('UPCOMING');
    expect(created.oversLimit).toBe(50);
    expect(created.isSimulated).toBe(false);
    expect(created.innings).toHaveLength(0);

    // List with pagination
    const listRes = await request(app)
      .get('/api/admin/matches?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches).toHaveLength(1);
    expect(listRes.body.pagination.total).toBe(1);

    // Inspect details
    const detailRes = await request(app)
      .get(`/api/admin/matches/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.match.venue).toBe('Eden Gardens, Kolkata');

    // Edit while UPCOMING
    const patchUpcomingRes = await request(app)
      .patch(`/api/admin/matches/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        venue: 'M. Chinnaswamy Stadium',
        tossWinner: 'India',
        tossDecision: 'BAT',
      });
    expect(patchUpcomingRes.status).toBe(200);
    expect(patchUpcomingRes.body.match.venue).toBe('M. Chinnaswamy Stadium');
    expect(patchUpcomingRes.body.match.tossWinner).toBe('India');
    expect(patchUpcomingRes.body.match.tossDecision).toBe('BAT');

    // Reject arbitrary status/score injection on PATCH
    const injectStatusRes = await request(app)
      .patch(`/api/admin/matches/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'COMPLETED',
      });
    expect(injectStatusRes.status).toBe(400);

    // Cannot complete an UPCOMING match
    const completeUpcomingRes = await request(app)
      .post(`/api/admin/matches/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(completeUpcomingRes.status).toBe(409);

    // Start match
    const startRes = await request(app)
      .post(`/api/admin/matches/${created.id}/start`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(startRes.status).toBe(200);
    expect(startRes.body.match.status).toBe('LIVE');
    expect(startRes.body.match.innings).toHaveLength(1);

    // Record a real ball delivery and verify duplicate start is rejected without overwriting data
    await recordDelivery(created.id, {
      runs: 6,
      extras: 0,
      extraType: null,
      wicket: false,
    });

    const duplicateStartRes = await request(app)
      .post(`/api/admin/matches/${created.id}/start`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(duplicateStartRes.status).toBe(409);

    // Live match rejects structural edits (teams/format/oversLimit/schedule)
    const unsafeLiveEdit = await request(app)
      .patch(`/api/admin/matches/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ team1: 'Australia' });
    expect(unsafeLiveEdit.status).toBe(409);

    // Unfinished LIVE match cannot be completed without force=true
    const unforcedCompleteRes = await request(app)
      .post(`/api/admin/matches/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unforcedCompleteRes.status).toBe(409);

    // Complete match early with force=true without fabricating extra balls
    const completeRes = await request(app)
      .post(`/api/admin/matches/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ force: true });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.match.status).toBe('COMPLETED');
    expect(completeRes.body.match.innings[0].runs).toBe(6);

    const ballCount = await prisma.ball.count({ where: { matchId: created.id } });
    expect(ballCount).toBe(1);

    // Completed match rejects edits and duplicate completion
    const editCompletedRes = await request(app)
      .patch(`/api/admin/matches/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ venue: 'Changed' });
    expect(editCompletedRes.status).toBe(409);

    const duplicateCompleteRes = await request(app)
      .post(`/api/admin/matches/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(duplicateCompleteRes.status).toBe(409);
  });

  it('preserves simulator behavior and prevents simulator from running on ineligible matches', async () => {
    await prisma.match.create({
      data: {
        id: 'upcoming-manual',
        team1: 'Team X',
        team2: 'Team Y',
        status: MatchStatus.UPCOMING,
        isSimulated: false,
      },
    });

    const ineligibleSim = new MatchSimulator({
      matchId: 'upcoming-manual',
      intervalMs: 50,
    });
    const startedIneligible = await ineligibleSim.start();
    expect(startedIneligible).toBe(false);
    expect(ineligibleSim.isRunning()).toBe(false);

    const demoSimulator = new MatchSimulator({ intervalMs: 100 });
    const app = createApp({ simulator: demoSimulator });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-sim@example.com');

    try {
      const startSimRes = await request(app)
        .post('/api/admin/simulator/start')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(startSimRes.status).toBe(200);
      expect(startSimRes.body.started).toBe(true);
      expect(startSimRes.body.running).toBe(true);

      const stopSimRes = await request(app)
        .post('/api/admin/simulator/stop')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(stopSimRes.status).toBe(200);
      expect(stopSimRes.body.running).toBe(false);
    } finally {
      await demoSimulator.stop();
    }
  });
});
