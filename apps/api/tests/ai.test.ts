import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import type { BallDto, WsCommentaryEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { sharedAiControlService } from '../src/services/aiControl.service';
import type { AiProvider } from '../src/services/aiProvider.service';
import { GeminiAiProvider } from '../src/services/aiProvider.service';
import { AiWorkloadManager } from '../src/services/aiWorkloadManager.service';
import { moderateChatMessage } from '../src/services/chatModeration.service';
import { CommentaryService } from '../src/services/commentary.service';
import { recordDelivery } from '../src/services/cricketScoring.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import { InMemorySlidingWindowRateLimiter } from '../src/services/rateLimiter.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';
import { AppError } from '../src/utils/errors';

const MATCH_ID = 'test-ai-match';

const SAMPLE_BALL: BallDto = {
  id: 'ball-1',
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

describe('AI Features: Ball Commentary, Ask the Match & Moderation', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    sharedAiControlService.invalidateCache();
    sharedAiControlService.viewerRegistry.clear();
    await prisma.aiSettings.deleteMany();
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
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
    await prisma.ballCommentary.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  describe('Ball Commentary', () => {
    it('generates commentary via AI provider, persists it, and broadcasts WsCommentaryEvent separately', async () => {
      const publisher = new InMemoryBallEventPublisher();
      const server = http.createServer(createApp());
      const hub = new MatchWebSocketHub(server, publisher, {
        heartbeatIntervalMs: 60000,
      });

      let receivedPrompt = '';
      const mockAi: AiProvider = {
        generateText: async ({ prompt }) => {
          receivedPrompt = prompt;
          return 'Cracking boundary through the covers!';
        },
      };

      const service = new CommentaryService({ aiProvider: mockAi, publisher });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
      const commentaryEvents: WsCommentaryEvent[] = [];

      await new Promise<void>((resolve) => ws.once('open', resolve));
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString()) as { type: string };
        if (parsed.type === 'commentary') {
          commentaryEvents.push(parsed as WsCommentaryEvent);
        }
      });

      try {
        const saved = await service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL);

        expect(saved).not.toBeNull();
        expect(saved?.source).toBe('AI_GENERATED');
        expect(saved?.text).toBe('Cracking boundary through the covers!');
        expect(receivedPrompt).toContain('"runsScored":4');
        expect(receivedPrompt).toContain('India');

        await new Promise((r) => setTimeout(r, 80));
        expect(commentaryEvents).toHaveLength(1);
        expect(commentaryEvents[0]?.seq).toBe(1);
        expect(commentaryEvents[0]?.commentary.text).toBe(
          'Cracking boundary through the covers!',
        );

        const dbRows = await prisma.ballCommentary.findMany({
          where: { matchId: MATCH_ID },
        });
        expect(dbRows).toHaveLength(1);
      } finally {
        ws.close();
        await hub.close();
        await publisher.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('falls back to deterministic commentary when AI provider fails and prevents duplicate commentary', async () => {
      const failingAi: AiProvider = {
        generateText: async () => {
          throw new Error('Gemini timeout');
        },
      };

      const service = new CommentaryService({
        aiProvider: failingAi,
        requireActiveViewers: false,
      });
      const first = await service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL);

      expect(first).not.toBeNull();
      expect(first?.source).toBe('DETERMINISTIC_FALLBACK');
      expect(first?.text).toContain('FOUR');

      const duplicate = await service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL);
      expect(duplicate).toBeNull();

      const dbRows = await prisma.ballCommentary.findMany({
        where: { matchId: MATCH_ID, seq: 1 },
      });
      expect(dbRows).toHaveLength(1);
    });

    it('generates LLM commentary for every delivery type while active and enabled', async () => {
      let aiCalls = 0;
      const mockAi: AiProvider = {
        generateText: async () => {
          aiCalls += 1;
          return 'Grounded delivery commentary!';
        },
      };

      const service = new CommentaryService({
        aiProvider: mockAi,
        requireActiveViewers: false,
      });

      const dotBall: BallDto = { ...SAMPLE_BALL, seq: 1, ball: 1, runs: 0 };
      const singleBall: BallDto = { ...SAMPLE_BALL, seq: 2, ball: 2, runs: 1 };
      const twoBall: BallDto = { ...SAMPLE_BALL, seq: 3, ball: 3, runs: 2 };
      const fourBall: BallDto = { ...SAMPLE_BALL, seq: 4, ball: 4, runs: 4 };
      const sixBall: BallDto = { ...SAMPLE_BALL, seq: 5, ball: 5, runs: 6 };
      const wicketBall: BallDto = {
        ...SAMPLE_BALL,
        seq: 6,
        ball: 6,
        runs: 0,
        wicket: true,
      };

      const r1 = await service.generateAndPublishForBall(MATCH_ID, dotBall);
      const r2 = await service.generateAndPublishForBall(MATCH_ID, singleBall);
      const r3 = await service.generateAndPublishForBall(MATCH_ID, twoBall);
      const r4 = await service.generateAndPublishForBall(MATCH_ID, fourBall);
      const r5 = await service.generateAndPublishForBall(MATCH_ID, sixBall);
      const r6 = await service.generateAndPublishForBall(MATCH_ID, wicketBall);
      expect(r1?.source).toBe('AI_GENERATED');
      expect(r2?.source).toBe('AI_GENERATED');
      expect(r3?.source).toBe('AI_GENERATED');
      expect(r4?.source).toBe('AI_GENERATED');
      expect(r5?.source).toBe('AI_GENERATED');
      expect(r6?.source).toBe('AI_GENERATED');
      expect(aiCalls).toBe(6);
    });
  });

  describe('AI Workload Manager, Priorities & Retry Policy', () => {
    it('bounds commentary concurrency, coalesces stale commentary, and prioritizes chat moderation', async () => {
      const manager = new AiWorkloadManager({
        globalMaxConcurrency: 2,
        featureMaxConcurrency: {
          CHAT_MODERATION: 2,
          COMMENTARY: 1,
        },
        featureMaxQueueSize: {
          COMMENTARY: 2,
        },
        baseBackoffMs: 10,
      });

      const executionOrder: string[] = [];
      let commentaryInFlight = 0;
      let maxCommentaryInFlight = 0;

      const makeCommentaryTask = (label: string) =>
        manager
          .execute('COMMENTARY', 'gemini-3.5-flash-lite', async () => {
            commentaryInFlight += 1;
            maxCommentaryInFlight = Math.max(
              maxCommentaryInFlight,
              commentaryInFlight,
            );
            executionOrder.push(label);
            await new Promise((r) => setTimeout(r, 40));
            commentaryInFlight -= 1;
            return label;
          })
          .catch((err: Error) => `dropped:${err.message}`);

      // 1 active + 2 queued + 1 overflow -> oldest queued commentary is dropped stale
      const c1 = makeCommentaryTask('c1');
      const c2 = makeCommentaryTask('c2');
      const c3 = makeCommentaryTask('c3');
      const c4 = makeCommentaryTask('c4');

      // Enqueue P0 chat moderation while commentary queue has pending items
      const mod = manager.execute('CHAT_MODERATION', 'gemini-3.5-flash-lite', async () => {
        executionOrder.push('mod');
        return 'ok';
      });

      const results = await Promise.all([c1, c2, c3, c4, mod]);
      expect(maxCommentaryInFlight).toBe(1);
      // c2 was dropped as stale when c4 arrived
      expect(results[1]).toContain('dropped:');
      expect(results[4]).toBe('ok');
      // Moderation ran immediately without waiting behind c3/c4 commentary
      expect(executionOrder.indexOf('mod')).toBeLessThan(
        executionOrder.indexOf('c4'),
      );

      const metrics = manager.getMetrics();
      expect(metrics.byFeature.COMMENTARY.droppedStale).toBe(1);
      expect(metrics.byFeature.CHAT_MODERATION.successes).toBe(1);
    });

    it('never retries non-transient 404/401 errors and retries transient 503 only for high-priority features', async () => {
      const manager = new AiWorkloadManager({ baseBackoffMs: 5 });

      let calls404 = 0;
      const provider = new GeminiAiProvider({
        apiKey: 'test-key',
        model: 'bad-model',
        workloadManager: manager,
        fetchFn: async () => {
          calls404 += 1;
          return new Response(JSON.stringify({ error: { code: 404 } }), {
            status: 404,
          });
        },
      });

      await expect(
        provider.generateText({
          prompt: 'hi',
          feature: 'ASK_MATCH',
        }),
      ).rejects.toMatchObject({ statusCode: 503 });
      // 404 is permanent -> must NOT retry
      expect(calls404).toBe(1);

      let modCalls = 0;
      const decision = await moderateChatMessage('Go India!', {
        apiKey: 'test-key',
        workloadManager: manager,
        fetchFn: async () => {
          modCalls += 1;
          if (modCalls === 1) {
            return new Response('overloaded', { status: 503 });
          }
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify({ allowed: true, reason: 'ok' }) }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      });
      expect(decision.allowed).toBe(true);
      expect(modCalls).toBe(2);
    });
  });

  describe('Ask the Match (POST /api/matches/:id/ask)', () => {
    it('answers questions using verified PostgreSQL match facts', async () => {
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

      let capturedPrompt = '';
      const mockAi: AiProvider = {
        generateText: async ({ prompt }) => {
          capturedPrompt = prompt;
          return JSON.stringify({
            answerable: true,
            answer: 'India have scored 10 runs without losing a wicket in 0.2 overs.',
          });
        },
      };

      const testApp = createApp({ aiProvider: mockAi });
      const res = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/ask`)
        .send({ question: 'How many runs has the team scored?' });

      expect(res.status).toBe(200);
      expect(res.body.answer).toBe(
        'India have scored 10 runs without losing a wicket in 0.2 overs.',
      );
      expect(capturedPrompt).toContain('"runs":10');
      expect(capturedPrompt).toContain('"overs":"0.2"');
    });

    it('refuses questions about unavailable facts without inventing data', async () => {
      let aiCalled = false;
      const mockAi: AiProvider = {
        generateText: async () => {
          aiCalled = true;
          return JSON.stringify({ answerable: false, answer: '' });
        },
      };

      const testApp = createApp({ aiProvider: mockAi });

      const playerQuestion = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/ask`)
        .send({ question: 'Who is batting right now?' });
      expect(playerQuestion.status).toBe(200);
      expect(playerQuestion.body.answer).toContain('not available in the match record');
      expect(aiCalled).toBe(true);

      const modelRefusal = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/ask`)
        .send({ question: 'What is the ticket price?' });
      expect(modelRefusal.status).toBe(200);
      expect(modelRefusal.body.answer).toContain('not available in the match record');
      expect(aiCalled).toBe(true);
    });

    it('returns 503 when AI provider fails during Ask the Match', async () => {
      const failingAi: AiProvider = {
        generateText: async () => {
          throw new AppError(503, 'Provider down');
        },
      };

      const testApp = createApp({ aiProvider: failingAi });
      const res = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/ask`)
        .send({ question: 'What is the current score?' });

      expect(res.status).toBe(503);
    });
  });

  describe('Moderation integration', () => {
    it('blocks abusive fan chat with 422 and fails closed with 503 on moderation failure', async () => {
      const testApp = createApp({
        chatDeps: {
          rateLimiter: new InMemorySlidingWindowRateLimiter(),
          moderateFn: async (text) => {
            if (text.includes('timeout')) {
              throw new AppError(503, 'Moderation unavailable');
            }
            return { allowed: !text.includes('hate') };
          },
        },
      });

      const signupRes = await request(testApp).post('/api/auth/signup').send({
        name: 'Mod Fan',
        email: 'modfan@example.com',
        password: 'StrongPassword123!',
      });
      const token = signupRes.body.token as string;

      const blocked = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'hate speech here' });
      expect(blocked.status).toBe(422);

      const providerFail = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'trigger timeout' });
      expect(providerFail.status).toBe(503);
    });
  });
});
