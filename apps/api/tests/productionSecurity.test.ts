import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app';
import { S3AudioStorage } from '../src/services/audioStorage.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import { isPooledPostgresUrl } from '../src/services/matchSimulator.service';
import { RedisSlidingWindowRateLimiter } from '../src/services/rateLimiter.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

describe('M7.2 Production Deployment Security & Reliability', () => {
  describe('Render Proxy, Security Headers & CORS', () => {
    it('configures trust proxy = 1, sets security headers, and enforces allowed CORS origins', async () => {
      const app = createApp({
        allowedOrigins: ['https://krikbuzz.vercel.app', 'http://localhost:3000'],
      });

      expect(app.get('trust proxy')).toBe(1);

      const allowedRes = await request(app)
        .get('/api/health')
        .set('Origin', 'https://krikbuzz.vercel.app');

      expect(allowedRes.status).toBe(200);
      expect(allowedRes.headers['access-control-allow-origin']).toBe(
        'https://krikbuzz.vercel.app',
      );
      expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
      expect(allowedRes.headers['x-frame-options']).toBe('DENY');
      expect(allowedRes.headers['referrer-policy']).toBe(
        'strict-origin-when-cross-origin',
      );
      expect(allowedRes.headers['x-powered-by']).toBeUndefined();

      const rejectedRes = await request(app)
        .get('/api/health')
        .set('Origin', 'https://evil.example.com');

      expect(rejectedRes.status).toBe(403);
      expect(rejectedRes.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('Authentication Rate Limiting & Proxy IP Detection', () => {
    it('enforces per-IP rate limiting using X-Forwarded-For behind Render proxy and returns 429', async () => {
      const app = createApp({
        authOptions: {
          loginMaxAttempts: 2,
          signupMaxAttempts: 2,
          windowMs: 60_000,
        },
      });

      // Two invalid-payload requests from IP1 succeed validation stage (400) and consume quota
      const r1 = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({});
      expect(r1.status).toBe(400);

      const r2 = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({});
      expect(r2.status).toBe(400);

      // 3rd request from IP1 is rate limited with 429
      const r3 = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({});
      expect(r3.status).toBe(429);
      expect(r3.headers['retry-after']).toBeDefined();

      // A different client IP is not blocked
      const otherIp = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '203.0.113.99')
        .send({});
      expect(otherIp.status).toBe(400);

      // Signup rate limit also enforces 429
      await request(app)
        .post('/api/auth/signup')
        .set('X-Forwarded-For', '198.51.100.5')
        .send({});
      await request(app)
        .post('/api/auth/signup')
        .set('X-Forwarded-For', '198.51.100.5')
        .send({});
      const signupLimited = await request(app)
        .post('/api/auth/signup')
        .set('X-Forwarded-For', '198.51.100.5')
        .send({});
      expect(signupLimited.status).toBe(429);
    });

    it('fails closed with 503 on auth endpoints when Redis rate limiter fails and recovers when Redis returns', async () => {
      let redisUp = false;
      const rateLimiter = new RedisSlidingWindowRateLimiter({
        eval: async () => {
          if (!redisUp) {
            throw new Error('Redis down');
          }
          return [1, 9, 0];
        },
        quit: async () => 'OK' as const,
      });

      const app = createApp({ rateLimiter });

      const downRes = await request(app).post('/api/auth/login').send({});
      expect(downRes.status).toBe(503);

      redisUp = true;
      const upRes = await request(app).post('/api/auth/login').send({});
      expect(upRes.status).toBe(400);
    });
  });

  describe('WebSocket Origin Validation', () => {
    it('accepts allowed origins and rejects invalid or missing origins when required', async () => {
      const publisher = new InMemoryBallEventPublisher();
      const server = http.createServer((_req, res) => {
        res.statusCode = 404;
        res.end();
      });

      const hub = new MatchWebSocketHub(server, publisher, {
        heartbeatIntervalMs: 60_000,
        allowedOrigins: ['https://krikbuzz.vercel.app'],
        requireOrigin: true,
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;

      try {
        // 1. Missing Origin rejected with 403
        await expect(
          new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
            ws.once('open', () => {
              ws.close();
              resolve();
            });
            ws.once('error', reject);
          }),
        ).rejects.toThrow();

        // 2. Invalid Origin rejected with 403
        await expect(
          new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`, {
              headers: { Origin: 'https://attacker.example.com' },
            });
            ws.once('open', () => {
              ws.close();
              resolve();
            });
            ws.once('error', reject);
          }),
        ).rejects.toThrow();

        // 3. Allowed Origin connects cleanly (receives policy close or open)
        const allowedConnected = await new Promise<boolean>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`, {
            headers: { Origin: 'https://krikbuzz.vercel.app' },
          });
          ws.once('open', () => {
            ws.close();
            resolve(true);
          });
          ws.once('error', () => resolve(false));
        });
        expect(allowedConnected).toBe(true);
      } finally {
        await hub.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  describe('Persistent S3-Compatible Audio Storage', () => {
    it('uploads, retrieves, checks existence, and handles upload failures and missing objects gracefully', async () => {
      const store = new Map<string, Buffer>();
      let failNextPut = false;

      const mockFetch: typeof fetch = vi.fn(async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);

        // Verify SigV4 authorization header is attached
        expect(headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=test-key\//);
        expect(headers.get('x-amz-date')).toBeTruthy();

        if (method === 'PUT') {
          if (failNextPut) {
            return new Response('Access Denied', { status: 403 });
          }
          const body = init?.body as Uint8Array;
          store.set(url.pathname, Buffer.from(body));
          return new Response(null, { status: 200 });
        }

        if (method === 'HEAD') {
          return new Response(null, {
            status: store.has(url.pathname) ? 200 : 404,
          });
        }

        if (method === 'GET') {
          const found = store.get(url.pathname);
          if (!found) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(new Uint8Array(found), { status: 200 });
        }

        return new Response(null, { status: 405 });
      });

      const storage = new S3AudioStorage({
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'krikbuzz-audio',
        accessKeyId: 'test-key',
        secretAccessKey: 'test-secret',
        fetchFn: mockFetch,
      });

      const audioBuf = Buffer.from('fake-mp3-bytes');
      await storage.put('demo/inn1-seq1.mp3', audioBuf, 'audio/mpeg');
      expect(await storage.exists('demo/inn1-seq1.mp3')).toBe(true);
      expect(await storage.get('demo/inn1-seq1.mp3')).toEqual(audioBuf);

      // Missing object returns null without throwing
      expect(await storage.get('demo/missing.mp3')).toBeNull();
      expect(await storage.exists('demo/missing.mp3')).toBe(false);

      // Upload failure throws so DB record is never persisted prematurely
      failNextPut = true;
      await expect(
        storage.put('demo/inn1-seq2.mp3', audioBuf, 'audio/mpeg'),
      ).rejects.toThrow('S3 audio upload failed with status 403');
    });
  });

  describe('Neon Pooled URL Detection & Health Readiness', () => {
    it('detects Neon/PgBouncer pooled connection URLs accurately', () => {
      expect(
        isPooledPostgresUrl(
          'postgresql://user:pass@ep-cool-rain-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
        ),
      ).toBe(true);
      expect(
        isPooledPostgresUrl(
          'postgresql://user:pass@db.example.com:6543/postgres?pgbouncer=true',
        ),
      ).toBe(true);
      expect(
        isPooledPostgresUrl(
          'postgresql://user:pass@ep-cool-rain.us-east-2.aws.neon.tech/neondb?sslmode=require',
        ),
      ).toBe(false);
    });

    it('exposes liveness and readiness endpoints without leaking infrastructure details', async () => {
      const healthyApp = createApp({
        healthOptions: {
          checkDatabase: async () => undefined,
          checkRedis: async () => true,
        },
      });

      const liveRes = await request(healthyApp).get('/api/health/live');
      expect(liveRes.status).toBe(200);
      expect(liveRes.body).toEqual({ status: 'ok' });

      const readyRes = await request(healthyApp).get('/api/health/ready');
      expect(readyRes.status).toBe(200);
      expect(readyRes.body).toEqual({
        status: 'ok',
        checks: { database: 'ok', redis: 'ok' },
      });

      const failingApp = createApp({
        healthOptions: {
          checkDatabase: async () => {
            throw new Error('postgresql://secret-user:secret-pass@neon.tech/db');
          },
          checkRedis: async () => false,
        },
      });

      const failRes = await request(failingApp).get('/api/health/ready');
      expect(failRes.status).toBe(503);
      expect(failRes.body).toEqual({
        status: 'error',
        checks: { database: 'error', redis: 'error' },
      });
      expect(JSON.stringify(failRes.body)).not.toContain('secret-pass');
    });
  });
});
