import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { MatchSimulator } from '../src/services/matchSimulator.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('POST /api/matches/:id/simulate', () => {
  let simulatorsToCleanup: Map<string, MatchSimulator>;

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    simulatorsToCleanup = new Map<string, MatchSimulator>();
    await prisma.outboxEvent.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
  });

  afterEach(async () => {
    for (const sim of simulatorsToCleanup.values()) {
      await sim.stop();
    }
    simulatorsToCleanup.clear();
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

  it('rejects unauthenticated requests with 401 and FAN requests with 403', async () => {
    const app = createApp({ simulators: simulatorsToCleanup });
    const fanToken = await createAuthToken(Role.FAN, 'fan-sim@example.com');

    const unauthRes = await request(app).post('/api/matches/custom-sim/simulate').send({});
    expect(unauthRes.status).toBe(401);

    const fanRes = await request(app)
      .post('/api/matches/custom-sim/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(fanRes.status).toBe(403);
  });

  it('rejects invalid match IDs and invalid request bodies with 400', async () => {
    const app = createApp({ simulators: simulatorsToCleanup });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-invalid-sim@example.com');

    const badIdRes = await request(app)
      .post('/api/matches/invalid$id!/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(badIdRes.status).toBe(400);

    const badBodyRes = await request(app)
      .post('/api/matches/valid-match-id/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intervalMs: 5, unknownField: true });
    expect(badBodyRes.status).toBe(400);
  });

  it('returns 404 for unknown matches and 409 for ineligible matches', async () => {
    const app = createApp({ simulators: simulatorsToCleanup });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-404@example.com');

    const missingRes = await request(app)
      .post('/api/matches/nonexistent-match-99/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(missingRes.status).toBe(404);

    await prisma.match.create({
      data: {
        id: 'manual-live-match',
        team1: 'India',
        team2: 'England',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: false,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    const manualRes = await request(app)
      .post('/api/matches/manual-live-match/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(manualRes.status).toBe(409);

    await prisma.match.create({
      data: {
        id: 'completed-sim-match',
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.COMPLETED,
        currentInnings: 2,
        isSimulated: true,
      },
    });

    const completedRes = await request(app)
      .post('/api/matches/completed-sim-match/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(completedRes.status).toBe(409);
  });

  it('allows ADMIN to start simulation for a specified match and prevents duplicate starts', async () => {
    const targetMatchId = 'custom-sim-match-1';
    await prisma.match.create({
      data: {
        id: targetMatchId,
        team1: 'India',
        team2: 'New Zealand',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: true,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    const app = createApp({ simulators: simulatorsToCleanup });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-start-sim@example.com');

    const startRes = await request(app)
      .post(`/api/matches/${targetMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intervalMs: 100 });

    expect(startRes.status).toBe(200);
    expect(startRes.body).toEqual({
      matchId: targetMatchId,
      running: true,
      started: true,
    });
    expect(simulatorsToCleanup.size).toBe(1);
    expect(simulatorsToCleanup.get(targetMatchId)?.isRunning()).toBe(true);

    // Repeated start must be rejected with 409 and must not create duplicate workers
    const duplicateRes = await request(app)
      .post(`/api/matches/${targetMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intervalMs: 100 });

    expect(duplicateRes.status).toBe(409);
    expect(simulatorsToCleanup.size).toBe(1);
  });

  it('preserves /api/admin/simulator/start, /stop, and status endpoints and shares state', async () => {
    const demoSimulator = new MatchSimulator({ intervalMs: 100 });
    simulatorsToCleanup.set(demoSimulator.getMatchId(), demoSimulator);

    const app = createApp({
      simulator: demoSimulator,
      simulators: simulatorsToCleanup,
    });
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-compat@example.com');

    const initialStatus = await request(app)
      .get('/api/admin/simulator')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.body).toEqual({ matchId: 'demo', running: false });

    // Start via POST /api/matches/demo/simulate
    const startViaMatchEndpoint = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(startViaMatchEndpoint.status).toBe(200);
    expect(startViaMatchEndpoint.body).toEqual({
      matchId: 'demo',
      running: true,
      started: true,
    });

    // Admin status reflects running = true
    const runningStatus = await request(app)
      .get('/api/admin/simulator')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(runningStatus.status).toBe(200);
    expect(runningStatus.body).toEqual({ matchId: 'demo', running: true });

    // Stop via POST /api/admin/simulator/stop
    const stopRes = await request(app)
      .post('/api/admin/simulator/stop')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(stopRes.status).toBe(200);
    expect(stopRes.body).toEqual({ matchId: 'demo', running: false });

    // Restart via POST /api/admin/simulator/start
    const restartRes = await request(app)
      .post('/api/admin/simulator/start')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restartRes.status).toBe(200);
    expect(restartRes.body).toEqual({
      matchId: 'demo',
      running: true,
      started: true,
    });
  });
});
