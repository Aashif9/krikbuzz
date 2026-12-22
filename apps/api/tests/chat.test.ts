import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import type { WsChatEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { moderateChatMessage } from '../src/services/chatModeration.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import {
  InMemorySlidingWindowRateLimiter,
  RedisSlidingWindowRateLimiter,
} from '../src/services/rateLimiter.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const MATCH_ID = 'test-chat-match';
const PASSWORD = 'StrongPassword123!';

async function signupFan(name: string, email: string): Promise<string> {
  const app = createApp();
  const res = await request(app).post('/api/auth/signup').send({
    name,
    email,
    password: PASSWORD,
  });
  return res.body.token as string;
}

describe('Realtime Fan Chat, Moderation & Rate Limiting', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.chatMessage.deleteMany();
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
    await prisma.chatMessage.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated users with 401 and invalid messages with 400', async () => {
    const app = createApp({
      chatDeps: {
        rateLimiter: new InMemorySlidingWindowRateLimiter(),
        moderateFn: async () => ({ allowed: true }),
      },
    });

    const unauth = await request(app)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .send({ text: 'Hello!' });
    expect(unauth.status).toBe(401);

    const token = await signupFan('Chat Fan', 'chat@example.com');

    const emptyRes = await request(app)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '   ' });
    expect(emptyRes.status).toBe(400);

    const tooLongRes = await request(app)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'a'.repeat(281) });
    expect(tooLongRes.status).toBe(400);

    const stored = await prisma.chatMessage.findMany();
    expect(stored).toHaveLength(0);
  });

  it('blocks abusive messages with 422 and never persists or broadcasts them', async () => {
    const publisher = new InMemoryBallEventPublisher();
    const rateLimiter = new InMemorySlidingWindowRateLimiter();
    const testApp = createApp({
      chatDeps: {
        rateLimiter,
        publisher,
        moderateFn: async (text) => ({
          allowed: !text.includes('abusive'),
          reason: text.includes('abusive') ? 'Abusive content' : undefined,
        }),
      },
    });

    const server = http.createServer(testApp);
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
    const receivedChat: WsChatEvent[] = [];

    await new Promise<void>((resolve) => {
      ws.once('open', resolve);
    });
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'chat') {
        receivedChat.push(parsed as WsChatEvent);
      }
    });

    try {
      const token = await signupFan('Chat Fan', 'abuse@example.com');

      const blockedRes = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'This is abusive content' });

      expect(blockedRes.status).toBe(422);
      expect(blockedRes.body.error).toBe('Message blocked by content moderation');

      await new Promise((r) => setTimeout(r, 80));
      expect(receivedChat).toHaveLength(0);
      expect(await prisma.chatMessage.findMany()).toHaveLength(0);

      const approvedRes = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'What a great shot!' });

      expect(approvedRes.status).toBe(201);
      expect(approvedRes.body.message.text).toBe('What a great shot!');

      await new Promise((r) => setTimeout(r, 80));
      expect(receivedChat).toHaveLength(1);
      expect(receivedChat[0]?.message.text).toBe('What a great shot!');
      expect(await prisma.chatMessage.findMany()).toHaveLength(1);
    } finally {
      ws.close();
      await hub.close();
      await publisher.close();
      await rateLimiter.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces 5 messages per 10 seconds and rejects the 6th with 429', async () => {
    const rateLimiter = new InMemorySlidingWindowRateLimiter();
    const testApp = createApp({
      chatDeps: {
        rateLimiter,
        moderateFn: async () => ({ allowed: true }),
      },
    });

    const token = await signupFan('Fast Fan', 'fast@example.com');

    for (let i = 1; i <= 5; i += 1) {
      const res = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: `Message ${i}` });
      expect(res.status).toBe(201);
    }

    const sixthRes = await request(testApp)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Message 6' });

    expect(sixthRes.status).toBe(429);
    expect(await prisma.chatMessage.count()).toBe(5);
    await rateLimiter.close();
  });

  it('fails closed when Gemini moderation provider fails or times out', async () => {
    await expect(
      moderateChatMessage('Hello', {
        apiKey: 'test-key',
        fetchFn: async () => {
          throw new Error('Network timeout');
        },
      }),
    ).rejects.toMatchObject({ statusCode: 503 });

    await expect(
      moderateChatMessage('Hello', {
        apiKey: '',
      }),
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it('prevents clients from sending chat messages directly over WebSocket', async () => {
    const publisher = new InMemoryBallEventPublisher();
    const testApp = createApp({
      chatDeps: {
        rateLimiter: new InMemorySlidingWindowRateLimiter(),
        publisher,
      },
    });
    const server = http.createServer(testApp);
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);

    try {
      await new Promise<void>((resolve) => ws.once('open', resolve));

      const errorPromise = new Promise<{ type: string; error: string }>((resolve) => {
        ws.on('message', (data) => {
          const parsed = JSON.parse(data.toString()) as { type: string; error: string };
          if (parsed.type === 'error') {
            resolve(parsed);
          }
        });
      });

      ws.send(JSON.stringify({ type: 'chat', text: 'bypass attempt' }));
      const errMsg = await errorPromise;
      expect(errMsg.error).toBe('Direct WebSocket messages are not permitted');
      expect(await prisma.chatMessage.count()).toBe(0);
    } finally {
      ws.close();
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('supports Redis sliding window rate limiting via eval', async () => {
    let calls = 0;
    const mockRedis = {
      eval: async () => {
        calls += 1;
        return calls <= 5 ? [1, 5 - calls, 0] : [0, 0, 5000];
      },
      quit: async () => 'OK',
    };

    const limiter = new RedisSlidingWindowRateLimiter(mockRedis);
    for (let i = 0; i < 5; i += 1) {
      const r = await limiter.consume('chat:u1', 5, 10000);
      expect(r.allowed).toBe(true);
    }
    const sixth = await limiter.consume('chat:u1', 5, 10000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterMs).toBe(5000);
  });
});
