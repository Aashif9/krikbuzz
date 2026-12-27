import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ExtraType, MatchStatus } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import {
  calculateRunRate,
  formatOvers,
  recordDelivery,
} from '../src/services/cricketScoring.service';
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  MatchSimulator,
} from '../src/services/matchSimulator.service';

describe('Cricket Match Engine & Simulator', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
  });

  afterAll(async () => {
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.$disconnect();
  });

  describe('Pure scoring calculations', () => {
    it('formats overs from legal balls', () => {
      expect(formatOvers(0)).toBe('0.0');
      expect(formatOvers(5)).toBe('0.5');
      expect(formatOvers(6)).toBe('1.0');
      expect(formatOvers(7)).toBe('1.1');
      expect(formatOvers(120)).toBe('20.0');
    });

    it('calculates run rate accurately', () => {
      expect(calculateRunRate(0, 0)).toBe(0);
      expect(calculateRunRate(36, 24)).toBe(9);
      expect(calculateRunRate(45, 30)).toBe(9);
      expect(calculateRunRate(10, 7)).toBe(8.57);
    });
  });

  describe('Delivery recording & cricket rules', () => {
    async function createTestMatch(id = 'test-match'): Promise<string> {
      await prisma.match.create({
        data: {
          id,
          team1: 'Team A',
          team2: 'Team B',
          status: MatchStatus.LIVE,
          currentInnings: 1,
          innings: { create: { inningsNumber: 1 } },
        },
      });
      return id;
    }

    it('records normal legal deliveries and increments seq, runs, and legalBalls', async () => {
      const matchId = await createTestMatch();

      const r1 = await recordDelivery(matchId, {
        runs: 0,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      const r2 = await recordDelivery(matchId, {
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      const r3 = await recordDelivery(matchId, {
        runs: 6,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      expect(r1?.ball.seq).toBe(1);
      expect(r2?.ball.seq).toBe(2);
      expect(r3?.ball.seq).toBe(3);
      expect(r3?.ball.over).toBe(1);
      expect(r3?.ball.ball).toBe(3);
      expect(r3?.innings.runs).toBe(10);
      expect(r3?.innings.legalBalls).toBe(3);
      expect(r3?.innings.overs).toBe('0.3');
      expect(r3?.innings.runRate).toBe(20);
    });

    it('handles wides without increasing legalBalls', async () => {
      const matchId = await createTestMatch();

      const wide = await recordDelivery(matchId, {
        runs: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        wicket: false,
      });

      expect(wide?.ball.seq).toBe(1);
      expect(wide?.ball.extraType).toBe(ExtraType.WIDE);
      expect(wide?.ball.extras).toBe(1);
      expect(wide?.innings.runs).toBe(1);
      expect(wide?.innings.legalBalls).toBe(0);
      expect(wide?.innings.overs).toBe('0.0');
      expect(wide?.innings.runRate).toBe(0);
    });

    it('handles no-balls without increasing legalBalls', async () => {
      const matchId = await createTestMatch();

      const noBall = await recordDelivery(matchId, {
        runs: 4,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        wicket: false,
      });

      expect(noBall?.ball.seq).toBe(1);
      expect(noBall?.ball.extraType).toBe(ExtraType.NO_BALL);
      expect(noBall?.innings.runs).toBe(5);
      expect(noBall?.innings.legalBalls).toBe(0);
      expect(noBall?.innings.overs).toBe('0.0');
    });

    it('handles wickets and transitions innings on 10th wicket', async () => {
      const matchId = await createTestMatch();

      let latest = null;
      for (let i = 0; i < 10; i += 1) {
        latest = await recordDelivery(matchId, {
          runs: 0,
          extras: 0,
          extraType: null,
          wicket: true,
        });
      }

      expect(latest?.innings.wickets).toBe(10);
      expect(latest?.innings.legalBalls).toBe(10);
      expect(latest?.match.currentInnings).toBe(2);
      expect(latest?.match.status).toBe(MatchStatus.LIVE);
      expect(latest?.match.innings).toHaveLength(2);
    });

    it('handles over completion with extras in between', async () => {
      const matchId = await createTestMatch();

      for (let i = 0; i < 5; i += 1) {
        await recordDelivery(matchId, {
          runs: 1,
          extras: 0,
          extraType: null,
          wicket: false,
        });
      }

      await recordDelivery(matchId, {
        runs: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        wicket: false,
      });

      const sixthLegal = await recordDelivery(matchId, {
        runs: 2,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      expect(sixthLegal?.ball.seq).toBe(7);
      expect(sixthLegal?.ball.over).toBe(1);
      expect(sixthLegal?.ball.ball).toBe(6);
      expect(sixthLegal?.innings.legalBalls).toBe(6);
      expect(sixthLegal?.innings.overs).toBe('1.0');
      expect(sixthLegal?.innings.runs).toBe(8);
      expect(sixthLegal?.innings.runRate).toBe(8);

      const nextOverFirstBall = await recordDelivery(matchId, {
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      expect(nextOverFirstBall?.ball.seq).toBe(8);
      expect(nextOverFirstBall?.ball.over).toBe(2);
      expect(nextOverFirstBall?.ball.ball).toBe(1);
      expect(nextOverFirstBall?.innings.overs).toBe('1.1');
    });
  });

  describe('Simulator persistence, restart safety, and locking', () => {
    it('creates the demo match with ID "demo" and persists deliveries', async () => {
      await ensureDemoMatch();
      const simulator = new MatchSimulator({
        matchId: DEMO_MATCH_ID,
        outcomeGenerator: () => ({
          runs: 1,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });

      const first = await simulator.tick();
      const second = await simulator.tick();

      expect(first?.ball.seq).toBe(1);
      expect(second?.ball.seq).toBe(2);
      expect(second?.innings.runs).toBe(2);

      const persistedBalls = await prisma.ball.findMany({
        where: { matchId: DEMO_MATCH_ID },
        orderBy: { seq: 'asc' },
      });
      expect(persistedBalls.map((b) => b.seq)).toEqual([1, 2]);
    });

    it('resumes without duplicate deliveries after restart and blocks concurrent simulators', async () => {
      const lockTestMatchId = 'test-lock-match';
      await prisma.match.create({
        data: {
          id: lockTestMatchId,
          team1: 'Team A',
          team2: 'Team B',
          status: MatchStatus.LIVE,
          currentInnings: 1,
          isSimulated: true,
          innings: { create: { inningsNumber: 1 } },
        },
      });

      const sim1 = new MatchSimulator({
        matchId: lockTestMatchId,
        intervalMs: 60000,
        outcomeGenerator: () => ({
          runs: 2,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });

      const acquired1 = await sim1.start();
      expect(acquired1).toBe(true);

      const sim2 = new MatchSimulator({
        matchId: lockTestMatchId,
        intervalMs: 60000,
      });
      const acquired2 = await sim2.start();
      expect(acquired2).toBe(false);
      await sim2.stop();

      const t1 = await sim1.tick();
      const t2 = await sim1.tick();
      expect(t1?.ball.seq).toBe(1);
      expect(t2?.ball.seq).toBe(2);

      await sim1.stop();

      const simAfterRestart = new MatchSimulator({
        matchId: lockTestMatchId,
        intervalMs: 60000,
        outcomeGenerator: () => ({
          runs: 4,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });

      const acquiredAfterRestart = await simAfterRestart.start();
      expect(acquiredAfterRestart).toBe(true);

      const t3 = await simAfterRestart.tick();
      expect(t3?.ball.seq).toBe(3);
      expect(t3?.innings.runs).toBe(8);

      await simAfterRestart.stop();
    });
  });

  describe('Matches & Balls API endpoints', () => {
    it('returns matches and replayable balls since a given seq', async () => {
      await ensureDemoMatch();
      await recordDelivery(DEMO_MATCH_ID, {
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      await recordDelivery(DEMO_MATCH_ID, {
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      await recordDelivery(DEMO_MATCH_ID, {
        runs: 6,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      const matchesRes = await request(app).get('/api/matches');
      expect(matchesRes.status).toBe(200);
      expect(matchesRes.body.matches).toHaveLength(1);
      expect(matchesRes.body.matches[0].id).toBe(DEMO_MATCH_ID);
      expect(matchesRes.body.matches[0].innings[0].runs).toBe(11);
      expect(matchesRes.body.matches[0].innings[0].overs).toBe('0.3');

      const ballsRes = await request(app).get('/api/matches/demo/balls?since=1');
      expect(ballsRes.status).toBe(200);
      expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);

      const missingRes = await request(app).get('/api/matches/nonexistent/balls');
      expect(missingRes.status).toBe(404);
    });

    it('keeps demo match always-live with <= 3000ms interval and auto-resets completed demo match without deleting historical balls', async () => {
      const defaultSim = new MatchSimulator();
      expect(defaultSim.getIntervalMs()).toBeLessThanOrEqual(3000);

      await ensureDemoMatch();
      await recordDelivery(DEMO_MATCH_ID, {
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      await recordDelivery(DEMO_MATCH_ID, {
        runs: 6,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      await prisma.match.update({
        where: { id: DEMO_MATCH_ID },
        data: { status: MatchStatus.COMPLETED, currentInnings: 2 },
      });

      const alwaysLiveSim = new MatchSimulator({
        matchId: DEMO_MATCH_ID,
        intervalMs: 60000,
        autoResetDemoOnComplete: true,
        outcomeGenerator: () => ({
          runs: 1,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });

      try {
        const started = await alwaysLiveSim.start();
        expect(started).toBe(true);
        expect(alwaysLiveSim.isRunning()).toBe(true);

        const delivery = await alwaysLiveSim.tick();
        expect(delivery?.ball.seq).toBe(3);
        expect(delivery?.match.id).toBe(DEMO_MATCH_ID);
        expect(delivery?.match.status).toBe(MatchStatus.LIVE);
        expect(delivery?.innings.runs).toBe(1);

        const allBalls = await prisma.ball.findMany({
          where: { matchId: DEMO_MATCH_ID },
          orderBy: { seq: 'asc' },
        });
        expect(allBalls.map((b) => b.seq)).toEqual([1, 2, 3]);
      } finally {
        await alwaysLiveSim.stop();
      }
    });
  });
});
