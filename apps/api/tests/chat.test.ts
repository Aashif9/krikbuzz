import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus, Role } from '@prisma/client';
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
const OTHER_MATCH_ID = 'test-chat-match-2';
const PASSWORD = 'StrongPassword123!';

async function signupFan(name: string, email: string): Promise<{
  token: string;
  userId: string;
}> {
  const app = createApp();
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

describe('Realtime Fan Chat, Moderation & Rate Limiting', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    vi.useRealTimers();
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
    await prisma.match.create({
      data: {
        id: OTHER_MATCH_ID,
        team1: 'England',
        team2: 'New Zealand',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
    vi.useRealTimers();
    await prisma.chatMessage.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated users (401), ADMIN users (403), unknown matches (404), and invalid messages (400)', async () => {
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

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: 'Admin User',
        email: 'admin-chat@example.com',
        passwordHash,
        role: Role.ADMIN,
      },
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin-chat@example.com',
      password: PASSWORD,
    });
    const adminDenied = await request(app)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ text: 'Admin trying to chat' });
    expect(adminDenied.status).toBe(403);

    const { token } = await signupFan('Chat Fan', 'chat@example.com');

    const unknownMatchPost = await request(app)
      .post('/api/matches/non-existent-match/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Hello!' });
    expect(unknownMatchPost.status).toBe(404);

    const unknownMatchGet = await request(app).get(
      '/api/matches/non-existent-match/chat',
    );
    expect(unknownMatchGet.status).toBe(404);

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

  it('blocks abusive messages with 422, broadcasts accepted messages only to the target match, and isolates history', async () => {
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
    const wsMatch1 = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
    const wsMatch2 = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${OTHER_MATCH_ID}&since=0`);
    const receivedChat1: WsChatEvent[] = [];
    const receivedChat2: WsChatEvent[] = [];

    await Promise.all([
      new Promise<void>((resolve) => wsMatch1.once('open', resolve)),
      new Promise<void>((resolve) => wsMatch2.once('open', resolve)),
    ]);

    wsMatch1.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'chat') {
        receivedChat1.push(parsed as WsChatEvent);
      }
    });
    wsMatch2.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'chat') {
        receivedChat2.push(parsed as WsChatEvent);
      }
    });

    try {
      const { token, userId } = await signupFan('Chat Fan', 'abuse@example.com');

      const blockedRes = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'This is abusive content' });

      expect(blockedRes.status).toBe(422);
      expect(blockedRes.body.error).toBe('Message blocked by content moderation');

      await new Promise((r) => setTimeout(r, 80));
      expect(receivedChat1).toHaveLength(0);
      expect(await prisma.chatMessage.findMany()).toHaveLength(0);

      const approved1 = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'What a great shot!' });

      expect(approved1.status).toBe(201);
      expect(approved1.body.message).toMatchObject({
        userId,
        userName: 'Chat Fan',
        matchId: MATCH_ID,
        text: 'What a great shot!',
      });

      const approved2 = await request(testApp)
        .post(`/api/matches/${MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'Sixer incoming!' });
      expect(approved2.status).toBe(201);

      const otherMatchMsg = await request(testApp)
        .post(`/api/matches/${OTHER_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token}`)
        .send({ text: 'Go England!' });
      expect(otherMatchMsg.status).toBe(201);

      await new Promise((r) => setTimeout(r, 100));
      // Match 1 WS received only Match 1's 2 messages; Match 2 WS received only Match 2's 1 message
      expect(receivedChat1).toHaveLength(2);
      expect(receivedChat1.map((e) => e.message.text)).toEqual([
        'What a great shot!',
        'Sixer incoming!',
      ]);
      expect(receivedChat2).toHaveLength(1);
      expect(receivedChat2[0]?.message.text).toBe('Go England!');

      // Chat history is returned in chronological order and isolated per match
      const history1 = await request(testApp).get(`/api/matches/${MATCH_ID}/chat`);
      expect(history1.status).toBe(200);
      expect(history1.body.messages).toHaveLength(2);
      expect(history1.body.messages.map((m: { text: string }) => m.text)).toEqual([
        'What a great shot!',
        'Sixer incoming!',
      ]);

      const history1Limited = await request(testApp).get(
        `/api/matches/${MATCH_ID}/chat?limit=1`,
      );
      expect(history1Limited.status).toBe(200);
      expect(history1Limited.body.messages).toHaveLength(1);
      expect(history1Limited.body.messages[0]?.text).toBe('Sixer incoming!');

      const history2 = await request(testApp).get(
        `/api/matches/${OTHER_MATCH_ID}/chat`,
      );
      expect(history2.status).toBe(200);
      expect(history2.body.messages).toHaveLength(1);
      expect(history2.body.messages[0]?.text).toBe('Go England!');
    } finally {
      wsMatch1.close();
      wsMatch2.close();
      await hub.close();
      await publisher.close();
      await rateLimiter.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces 5 messages per 10s, resets after window expires, and blocks concurrent bypass', async () => {
    const rateLimiter = new InMemorySlidingWindowRateLimiter();
    const testApp = createApp({
      chatDeps: {
        rateLimiter,
        moderateFn: async () => ({ allowed: true }),
      },
    });

    const { token } = await signupFan('Fast Fan', 'fast@example.com');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-23T12:00:00.000Z'));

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

    // Advance past the 10-second rolling window -> user can send again
    vi.setSystemTime(new Date('2026-12-23T12:00:10.500Z'));
    const afterWindowRes = await request(testApp)
      .post(`/api/matches/${MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Message after window' });
    expect(afterWindowRes.status).toBe(201);

    // Concurrent requests from a second fan cannot bypass the 5-message limit
    const fan2 = await signupFan('Burst Fan', 'burst@example.com');
    const burst = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        request(testApp)
          .post(`/api/matches/${MATCH_ID}/chat`)
          .set('Authorization', `Bearer ${fan2.token}`)
          .send({ text: `Burst ${idx + 1}` }),
      ),
    );
    const createdCount = burst.filter((r) => r.status === 201).length;
    const limitedCount = burst.filter((r) => r.status === 429).length;
    expect(createdCount).toBe(5);
    expect(limitedCount).toBe(3);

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
