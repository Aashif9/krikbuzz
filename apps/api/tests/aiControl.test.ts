import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus, Role } from '@prisma/client';
import type { BallDto } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { AiControlService } from '../src/services/aiControl.service';
import type { AiProvider } from '../src/services/aiProvider.service';
import { AiWorkloadManager } from '../src/services/aiWorkloadManager.service';
import { askMatchQuestion, buildMatchFacts } from '../src/services/askMatch.service';
import { CommentaryService } from '../src/services/commentary.service';
import { recordDelivery } from '../src/services/cricketScoring.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import { MatchSimulator } from '../src/services/matchSimulator.service';
import { InMemorySlidingWindowRateLimiter } from '../src/services/rateLimiter.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const MATCH_ID = 'test-ai-control-match';

async function createUserAndToken(role: Role, email: string): Promise<string> {
  const app = createApp();
  const signupRes = await request(app).post('/api/auth/signup').send({
    name: role === Role.ADMIN ? 'Admin User' : 'Fan User',
    email,
    password: 'StrongPassword123!',
  });

  if (role === Role.ADMIN) {
    await prisma.user.update({
      where: { email },
      data: { role: Role.ADMIN },
    });
    const loginRes = await request(app).post('/api/auth/login').send({
      email,
      password: 'StrongPassword123!',
    });
    return loginRes.body.token as string;
  }

  return signupRes.body.token as string;
}

describe('Viewer-Aware AI Control Centre & On-Demand LLM Architecture', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.aiConfigAuditLog.deleteMany();
    await prisma.aiSettings.deleteMany();
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.chatMessage.deleteMany();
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
        isSimulated: true,
        innings: {
          create: {
            inningsNumber: 1,
            strikerName: 'Virat Kohli',
            nonStrikerName: 'Rohit Sharma',
            bowlerName: 'Pat Cummins',
          },
        },
      },
    });
  });

  afterAll(async () => {
    await prisma.aiConfigAuditLog.deleteMany();
    await prisma.aiSettings.deleteMany();
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  describe('Viewer Lifecycle & Simulator Independence', () => {
    it('runs simulator with 0 viewers without LLM calls, starts on first viewer, shares across multiple viewers, and stops on last disconnect', async () => {
      const control = new AiControlService();
      const workload = new AiWorkloadManager({ baseBackoffMs: 5 });
      const publisher = new InMemoryBallEventPublisher();

      let llmCalls = 0;
      const mockAi: AiProvider = {
        generateText: async ({ prompt }) => {
          llmCalls += 1;
          return `Live call #${llmCalls}: ${prompt.includes('"runsScored":4') ? 'Cracking four!' : 'Solid delivery.'}`;
        },
      };

      const commentaryService = new CommentaryService({
        aiProvider: mockAi,
        publisher,
        aiControlService: control,
        workloadManager: workload,
      });

      const simulator = new MatchSimulator({
        matchId: MATCH_ID,
        publisher,
        commentaryService,
        outcomeGenerator: () => ({
          runs: 1,
          extras: 0,
          extraType: null,
          wicket: false,
        }),
      });

      const server = http.createServer(createApp());
      const hub = new MatchWebSocketHub(server, publisher, {
        heartbeatIntervalMs: 60000,
        aiControlService: control,
        onFirstViewerJoined: (m) => commentaryService.onFirstViewerJoined(m),
        onLastViewerLeft: (m) => commentaryService.onLastViewerLeft(m),
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;

      try {
        // 1. Zero viewers: simulator persists balls, ZERO LLM calls
        await simulator.tick();
        await simulator.tick();
        expect(llmCalls).toBe(0);
        const ballsBefore = await prisma.ball.count({ where: { matchId: MATCH_ID } });
        expect(ballsBefore).toBe(2);

        // 2. First viewer joins -> viewer count = 1, catches up recent balls
        const ws1 = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
        await new Promise<void>((resolve) => ws1.once('open', resolve));
        for (let i = 0; i < 20 && llmCalls < 2; i += 1) {
          await new Promise((r) => setTimeout(r, 50));
        }

        expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(1);
        expect(llmCalls).toBe(2); // caught up the 2 persisted balls

        // 3. Second viewer joins -> multiple viewers share 1 LLM call per new ball
        const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=2`);
        await new Promise<void>((resolve) => ws2.once('open', resolve));
        await new Promise((r) => setTimeout(r, 60));

        expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(2);
        const callsBeforeBall3 = llmCalls;
        await simulator.tick();
        await new Promise((r) => setTimeout(r, 80));
        expect(llmCalls).toBe(callsBeforeBall3 + 1); // only 1 LLM call for 2 viewers!

        // 4. First viewer disconnects -> 1 viewer still watching -> LLM still runs
        ws1.close();
        await new Promise((r) => setTimeout(r, 60));
        expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(1);
        await simulator.tick();
        await new Promise((r) => setTimeout(r, 80));
        expect(llmCalls).toBe(callsBeforeBall3 + 2);

        // 5. Last viewer disconnects -> 0 viewers -> LLM stops, simulator continues
        ws2.close();
        await new Promise((r) => setTimeout(r, 60));
        expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(0);

        const callsAfterDisconnect = llmCalls;
        await simulator.tick();
        await new Promise((r) => setTimeout(r, 80));
        expect(llmCalls).toBe(callsAfterDisconnect); // NO new LLM call!
        const ballsAfter = await prisma.ball.count({ where: { matchId: MATCH_ID } });
        expect(ballsAfter).toBe(5);
      } finally {
        await hub.close();
        await publisher.close();
        await commentaryService.close();
        await workload.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('cleans up stale WebSocket connections on missed heartbeat', async () => {
      const control = new AiControlService();
      const publisher = new InMemoryBallEventPublisher();
      const server = http.createServer(createApp());
      const hub = new MatchWebSocketHub(server, publisher, {
        heartbeatIntervalMs: 50,
        aiControlService: control,
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;

      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
      await new Promise<void>((resolve) => ws.once('open', resolve));
      expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(1);

      // Simulate stale socket by pausing pong responses via terminate/pause
      (ws as unknown as { pong: () => void }).pong = () => undefined;
      ws.ping = () => undefined;
      // Force socket to stop responding to pings by overriding emit
      const origEmit = ws.emit.bind(ws);
      ws.emit = ((event: string, ...args: unknown[]) => {
        if (event === 'ping') return false;
        return origEmit(event, ...args);
      }) as typeof ws.emit;

      await new Promise((r) => setTimeout(r, 180));
      expect(control.viewerRegistry.getViewerCount(MATCH_ID)).toBe(0);

      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('cancels queued commentary tasks when last viewer disconnects', async () => {
      const workload = new AiWorkloadManager({
        globalMaxConcurrency: 1,
        featureMaxConcurrency: { COMMENTARY: 1 },
        featureMaxQueueSize: { COMMENTARY: 5 },
      });

      let releaseFirst!: () => void;
      const firstBarrier = new Promise<void>((r) => {
        releaseFirst = r;
      });

      const p1 = workload.execute('COMMENTARY', 'm1', async () => {
        await firstBarrier;
        return 'done-1';
      }, { matchId: MATCH_ID });

      const p2 = workload.execute('COMMENTARY', 'm1', async () => 'done-2', {
        matchId: MATCH_ID,
      });

      const cancelled = workload.cancelQueuedTasks('COMMENTARY', MATCH_ID);
      expect(cancelled).toBe(1);
      await expect(p2).rejects.toMatchObject({ statusCode: 503 });

      releaseFirst();
      expect(await p1).toBe('done-1');
      await workload.close();
    });
  });

  describe('Feature Toggles & Master Switch', () => {
    it('stops all LLM calls when Master AI is OFF and respects independent toggles when ON', async () => {
      const control = new AiControlService();
      let llmCalls = 0;
      const mockAi: AiProvider = {
        generateText: async () => {
          llmCalls += 1;
          return JSON.stringify({ answerable: true, answer: '10 runs.' });
        },
      };

      const commentaryService = new CommentaryService({
        aiProvider: mockAi,
        aiControlService: control,
        requireActiveViewers: false,
      });

      // Turn Master AI OFF
      await control.updateSettings({ masterEnabled: false });

      const ball: BallDto = {
        id: 'b1',
        matchId: MATCH_ID,
        innings: 1,
        seq: 1,
        over: 1,
        ball: 1,
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
        createdAt: new Date().toISOString(),
      };

      expect(await commentaryService.generateAndPublishForBall(MATCH_ID, ball)).toBeNull();
      await expect(
        askMatchQuestion(MATCH_ID, 'What is the score?', mockAi, control),
      ).rejects.toMatchObject({ statusCode: 503 });
      expect(llmCalls).toBe(0);

      // Master ON, Commentary OFF, Ask Match ON
      await control.updateSettings({
        masterEnabled: true,
        commentaryEnabled: false,
        askMatchEnabled: true,
      });

      expect(await commentaryService.generateAndPublishForBall(MATCH_ID, ball)).toBeNull();
      const askRes = await askMatchQuestion(
        MATCH_ID,
        'What is the score?',
        mockAi,
        control,
      );
      expect(askRes.answer).toBe('10 runs.');
      expect(llmCalls).toBe(1);

      await commentaryService.close();
    });

    it('disables fan chat sending when moderation is disabled instead of bypassing moderation', async () => {
      const control = new AiControlService();
      await control.updateSettings({
        masterEnabled: true,
        chatModerationEnabled: false,
        allowUnmoderatedChat: false,
      });

      const app = createApp({
        aiControlService: control,
        chatDeps: {
          rateLimiter: new InMemorySlidingWindowRateLimiter(),
          aiControlService: control,
        },
      });

      const fanToken = await createUserAndToken(Role.FAN, 'chatfan@example.com');
      const res = await request(app)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'Hello everyone!' });

      expect(res.status).toBe(503);
      expect(res.body.error).toContain('paused');
    });
  });

  describe('Ask Match Deterministic Facts', () => {
    it('computes score, target, runs needed, required run rate, and last over deterministically', async () => {
      // Complete innings 1 with 120 runs in 20 overs, then move to innings 2
      await prisma.innings.update({
        where: { matchId_inningsNumber: { matchId: MATCH_ID, inningsNumber: 1 } },
        data: { runs: 120, wickets: 5, legalBalls: 120, status: 'COMPLETED' },
      });
      await prisma.innings.create({
        data: {
          matchId: MATCH_ID,
          inningsNumber: 2,
          strikerName: 'Steve Smith',
          nonStrikerName: 'Glenn Maxwell',
          bowlerName: 'Jasprit Bumrah',
        },
      });
      await prisma.match.update({
        where: { id: MATCH_ID },
        data: { currentInnings: 2 },
      });

      await recordDelivery(MATCH_ID, {
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      await recordDelivery(MATCH_ID, {
        runs: 6,
        extras: 0,
        extraType: null,
        wicket: false,
      });

      const facts = await buildMatchFacts(MATCH_ID);
      expect(facts.target).toBe(121);
      expect(facts.runsNeeded).toBe(111);
      expect(facts.ballsRemaining).toBe(118);
      expect(facts.requiredRunRate).toBe(5.64);
      expect(facts.lastOver?.runs).toBe(10);
      expect(facts.innings[1]?.strikerName).toBe('Steve Smith');
    });
  });

  describe('Admin AI Control Endpoints & Security', () => {
    it('enforces ADMIN auth, persists settings across cache clear, validates providers/models, and never leaks secrets', async () => {
      const control = new AiControlService();
      const app = createApp({ aiControlService: control });

      const fanToken = await createUserAndToken(Role.FAN, 'aifan@example.com');
      const adminToken = await createUserAndToken(Role.ADMIN, 'aiadmin@example.com');

      const unauth = await request(app).get('/api/admin/ai/settings');
      expect(unauth.status).toBe(401);

      const fanRes = await request(app)
        .patch('/api/admin/ai/settings')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ masterEnabled: false });
      expect(fanRes.status).toBe(403);

      // Invalid model for GEMINI
      const invalidModel = await request(app)
        .patch('/api/admin/ai/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ commentaryProvider: 'GEMINI', commentaryModel: 'nonexistent-model' });
      expect(invalidModel.status).toBe(400);

      // Valid update
      const updated = await request(app)
        .patch('/api/admin/ai/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          masterEnabled: true,
          commentaryEnabled: false,
          askMatchEnabled: true,
        });
      expect(updated.status).toBe(200);
      expect(updated.body.settings.commentaryEnabled).toBe(false);

      // Simulate server restart by clearing in-memory cache
      control.invalidateCache();
      const statusRes = await request(app)
        .get('/api/admin/ai/status')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.settings.commentaryEnabled).toBe(false);
      expect(statusRes.body.features.commentary.status).toBe('DISABLED');

      const serialized = JSON.stringify(statusRes.body);
      expect(serialized).not.toContain('GEMINI_API_KEY');
      expect(serialized).not.toContain('apiKey');
    });
  });
});
