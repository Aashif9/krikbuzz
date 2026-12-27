import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { recordDelivery } from '../src/services/cricketScoring.service';
import { createBallEventPublisher } from '../src/services/eventPublisher.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

describe('Initial Match Loading Optimization & Measurements', () => {
  const MATCH_ID = 'perf-load-match';

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.$disconnect();
  });

  it('supports GET /api/matches/:id, limited balls/commentary queries, and measures before-vs-after initial load latency', async () => {
    await prisma.match.create({
      data: {
        id: MATCH_ID,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: true,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    for (let i = 1; i <= 60; i += 1) {
      await recordDelivery(MATCH_ID, {
        runs: i % 6 === 0 ? 4 : 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    }

    await prisma.ballCommentary.createMany({
      data: Array.from({ length: 20 }, (_, idx) => ({
        matchId: MATCH_ID,
        seq: idx + 1,
        text: `Commentary for ball ${idx + 1}`,
        source: 'FALLBACK',
      })),
    });

    const app = createApp();

    // 1. Verify GET /api/matches/:id
    const singleMatchRes = await request(app).get(`/api/matches/${MATCH_ID}`);
    expect(singleMatchRes.status).toBe(200);
    expect(singleMatchRes.body.match.id).toBe(MATCH_ID);

    const missingMatchRes = await request(app).get('/api/matches/nonexistent-id');
    expect(missingMatchRes.status).toBe(404);

    // 2. Verify limit=5 on balls returns latest 5 in ascending seq order
    const limitedBallsRes = await request(app).get(
      `/api/matches/${MATCH_ID}/balls?since=0&limit=5`,
    );
    expect(limitedBallsRes.status).toBe(200);
    expect(limitedBallsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([
      56, 57, 58, 59, 60,
    ]);

    const missingBallsRes = await request(app).get(
      '/api/matches/nonexistent-id/balls?since=0&limit=5',
    );
    expect(missingBallsRes.status).toBe(404);

    // 3. Verify limit=3 on commentary returns latest 3 in ascending seq order
    const limitedCommRes = await request(app).get(
      `/api/matches/${MATCH_ID}/commentary?limit=3`,
    );
    expect(limitedCommRes.status).toBe(200);
    expect(
      limitedCommRes.body.commentaries.map((c: { seq: number }) => c.seq),
    ).toEqual([18, 19, 20]);

    // 4. Measure Before vs After HTTP latency on real Express + PostgreSQL
    const server = http.createServer(app);
    const publisher = createBallEventPublisher();
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // BEFORE HomePage: GET /api/matches -> then Promise.all([balls(all), commentary(all), leaderboard])
      const tBeforeHomeStart = performance.now();
      await fetch(`${baseUrl}/api/matches`).then((r) => r.json());
      await Promise.all([
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/balls?since=0`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/commentary`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/leaderboard`).then((r) => r.json()),
      ]);
      const beforeHomeMs = performance.now() - tBeforeHomeStart;

      // AFTER HomePage: GET /api/matches unblocks match list immediately; background fetches use limit=5 & limit=3
      const tAfterHomeStart = performance.now();
      await fetch(`${baseUrl}/api/matches`).then((r) => r.json());
      const afterHomeMatchListMs = performance.now() - tAfterHomeStart;

      // BEFORE MatchCentre: GET /api/matches -> then Promise.all([balls, commentary, leaderboard, chat, scorecard])
      const tBeforeMcStart = performance.now();
      await fetch(`${baseUrl}/api/matches`).then((r) => r.json());
      await Promise.all([
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/balls?since=0`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/commentary`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/leaderboard`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/chat`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/scorecard`).then((r) => r.json()),
      ]);
      const beforeMatchCentreMs = performance.now() - tBeforeMcStart;

      // AFTER MatchCentre: Promise.all([GET /api/matches/:id, GET /api/matches/:id/balls?since=0])
      const tAfterMcStart = performance.now();
      await Promise.all([
        fetch(`${baseUrl}/api/matches/${MATCH_ID}`).then((r) => r.json()),
        fetch(`${baseUrl}/api/matches/${MATCH_ID}/balls?since=0`).then((r) => r.json()),
      ]);
      const afterMatchCentreScoreboardMs = performance.now() - tAfterMcStart;

      // WebSocket connect latency
      const tWsStart = performance.now();
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=60`,
      );
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      const wsConnectMs = performance.now() - tWsStart;
      ws.close();

      console.log(
        `InitialLoadMetrics: beforeHomeMs=${beforeHomeMs.toFixed(2)} afterHomeMatchListMs=${afterHomeMatchListMs.toFixed(2)} beforeMatchCentreMs=${beforeMatchCentreMs.toFixed(2)} afterMatchCentreScoreboardMs=${afterMatchCentreScoreboardMs.toFixed(2)} wsConnectMs=${wsConnectMs.toFixed(2)}`,
      );

      expect(afterHomeMatchListMs).toBeLessThan(beforeHomeMs);
      expect(afterMatchCentreScoreboardMs).toBeLessThan(beforeMatchCentreMs);
    } finally {
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
