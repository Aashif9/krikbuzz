import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Role } from '@prisma/client';
import { app, createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { authenticate } from '../src/middleware/authenticate';
import { authorize } from '../src/middleware/authorize';
import { errorHandler } from '../src/middleware/errorHandler';
import type { MatchSimulator } from '../src/services/matchSimulator.service';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Authentication & Authorization', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  describe('POST /api/auth/signup', () => {
    it('creates a FAN user, hashes the password, and returns token + user without passwordHash', async () => {
      const response = await request(app).post('/api/auth/signup').send({
        name: 'Virat Fan',
        email: 'Fan@Example.com',
        password: TEST_PASSWORD,
      });

      expect(response.status).toBe(201);
      expect(typeof response.body.token).toBe('string');
      expect(response.body.user).toMatchObject({
        name: 'Virat Fan',
        email: 'fan@example.com',
        role: 'FAN',
      });
      expect(response.body.user.passwordHash).toBeUndefined();

      const dbUser = await prisma.user.findUnique({
        where: { email: 'fan@example.com' },
      });
      expect(dbUser).not.toBeNull();
      expect(dbUser?.passwordHash).not.toBe(TEST_PASSWORD);
      const matches = await bcrypt.compare(TEST_PASSWORD, dbUser!.passwordHash);
      expect(matches).toBe(true);
    });

    it('rejects attempted ADMIN role injection during public signup', async () => {
      const response = await request(app).post('/api/auth/signup').send({
        name: 'Sneaky User',
        email: 'sneaky@example.com',
        password: TEST_PASSWORD,
        role: 'ADMIN',
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');

      const dbUser = await prisma.user.findUnique({
        where: { email: 'sneaky@example.com' },
      });
      expect(dbUser).toBeNull();
    });

    it('rejects duplicate email addresses with 409', async () => {
      await request(app).post('/api/auth/signup').send({
        name: 'First User',
        email: 'dup@example.com',
        password: TEST_PASSWORD,
      });

      const duplicateResponse = await request(app).post('/api/auth/signup').send({
        name: 'Second User',
        email: 'DUP@example.com',
        password: TEST_PASSWORD,
      });

      expect(duplicateResponse.status).toBe(409);
      expect(duplicateResponse.body.error).toBe(
        'An account with this email already exists',
      );
    });

    it('rejects invalid email and invalid or blank password', async () => {
      const badEmailAndShortPass = await request(app)
        .post('/api/auth/signup')
        .send({
          name: 'Valid Name',
          email: 'not-an-email',
          password: 'short',
        });

      expect(badEmailAndShortPass.status).toBe(400);
      expect(badEmailAndShortPass.body.error).toBe('Validation failed');
      expect(Array.isArray(badEmailAndShortPass.body.details)).toBe(true);

      const blankPassword = await request(app)
        .post('/api/auth/signup')
        .send({
          name: 'Valid Name',
          email: 'blankpass@example.com',
          password: '        ',
        });

      expect(blankPassword.status).toBe(400);
      expect(blankPassword.body.error).toBe('Validation failed');
    });
  });

  describe('POST /api/auth/login', () => {
    it('logs in with valid credentials and returns JWT with expected claims and expiry', async () => {
      await request(app).post('/api/auth/signup').send({
        name: 'Login User',
        email: 'login@example.com',
        password: TEST_PASSWORD,
      });

      const response = await request(app).post('/api/auth/login').send({
        email: 'LOGIN@example.com',
        password: TEST_PASSWORD,
      });

      expect(response.status).toBe(200);
      expect(typeof response.body.token).toBe('string');
      expect(response.body.user.email).toBe('login@example.com');
      expect(response.body.user.passwordHash).toBeUndefined();

      const decoded = jwt.verify(response.body.token, env.jwtSecret, {
        algorithms: ['HS256'],
      }) as jwt.JwtPayload;
      expect(decoded.sub).toBe(response.body.user.id);
      expect(decoded.email).toBe('login@example.com');
      expect(decoded.role).toBe('FAN');
      expect(typeof decoded.iat).toBe('number');
      expect(typeof decoded.exp).toBe('number');
      expect(decoded.exp!).toBeGreaterThan(decoded.iat!);
    });

    it('returns identical 401 error for wrong password or unknown email', async () => {
      await request(app).post('/api/auth/signup').send({
        name: 'Login User',
        email: 'user@example.com',
        password: TEST_PASSWORD,
      });

      const wrongPasswordRes = await request(app).post('/api/auth/login').send({
        email: 'user@example.com',
        password: 'WrongPassword123!',
      });
      expect(wrongPasswordRes.status).toBe(401);
      expect(wrongPasswordRes.body.error).toBe('Invalid email or password');

      const unknownEmailRes = await request(app).post('/api/auth/login').send({
        email: 'missing@example.com',
        password: TEST_PASSWORD,
      });
      expect(unknownEmailRes.status).toBe(401);
      expect(unknownEmailRes.body.error).toBe('Invalid email or password');
    });

    it('rejects invalid login input with 400', async () => {
      const response = await request(app).post('/api/auth/login').send({
        email: 'bad-email',
        password: '',
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
    });
  });

  describe('JWT authentication middleware', () => {
    it('rejects missing, malformed, invalid-signature, and expired tokens on GET /api/auth/me', async () => {
      const noTokenRes = await request(app).get('/api/auth/me');
      expect(noTokenRes.status).toBe(401);

      const wrongSchemeRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Token some.jwt.token');
      expect(wrongSchemeRes.status).toBe(401);

      const emptyBearerRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer   ');
      expect(emptyBearerRes.status).toBe(401);

      const badTokenRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badTokenRes.status).toBe(401);

      const signupRes = await request(app).post('/api/auth/signup').send({
        name: 'Expiry User',
        email: 'expiry@example.com',
        password: TEST_PASSWORD,
      });

      const expiredToken = jwt.sign(
        {
          sub: signupRes.body.user.id,
          email: 'expiry@example.com',
          role: 'FAN',
        },
        env.jwtSecret,
        { algorithm: 'HS256', expiresIn: -10 },
      );

      const expiredRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);
    });

    it('allows authenticated user on GET /api/auth/me and rejects deleted users', async () => {
      const signupRes = await request(app).post('/api/auth/signup').send({
        name: 'Me User',
        email: 'me@example.com',
        password: TEST_PASSWORD,
      });

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signupRes.body.token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe('me@example.com');
      expect(meRes.body.user.role).toBe('FAN');
      expect(meRes.body.user.passwordHash).toBeUndefined();

      await prisma.user.delete({ where: { id: signupRes.body.user.id } });

      const afterDeleteRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signupRes.body.token}`);
      expect(afterDeleteRes.status).toBe(401);
    });
  });

  describe('Role-based authorization & privilege escalation protection', () => {
    it('enforces FAN (403), unauthenticated (401), and ADMIN (200) on /api/admin/simulator', async () => {
      const mockSimulator = {
        getMatchId: () => 'demo',
        isRunning: () => false,
      } as unknown as MatchSimulator;
      const adminTestApp = createApp({ simulator: mockSimulator });

      const unauthRes = await request(adminTestApp).get('/api/admin/simulator');
      expect(unauthRes.status).toBe(401);

      const fanSignup = await request(adminTestApp).post('/api/auth/signup').send({
        name: 'Fan User',
        email: 'fanrole@example.com',
        password: TEST_PASSWORD,
      });

      const fanDenied = await request(adminTestApp)
        .get('/api/admin/simulator')
        .set('Authorization', `Bearer ${fanSignup.body.token}`);
      expect(fanDenied.status).toBe(403);

      // Request manipulation attempts cannot elevate a FAN to ADMIN.
      const manipulatedHeadersRes = await request(adminTestApp)
        .get('/api/admin/simulator?role=ADMIN')
        .set('Authorization', `Bearer ${fanSignup.body.token}`)
        .set('x-user-role', 'ADMIN');
      expect(manipulatedHeadersRes.status).toBe(403);

      const forgedAdminToken = jwt.sign(
        {
          sub: fanSignup.body.user.id,
          email: 'fanrole@example.com',
          role: 'ADMIN',
        },
        'wrong-secret',
        { algorithm: 'HS256', expiresIn: '1h' },
      );
      const forgedRes = await request(adminTestApp)
        .get('/api/admin/simulator')
        .set('Authorization', `Bearer ${forgedAdminToken}`);
      expect(forgedRes.status).toBe(401);

      const passwordHash = await bcrypt.hash(TEST_PASSWORD, 12);
      const adminUser = await prisma.user.create({
        data: {
          name: 'Admin User',
          email: 'adminrole@example.com',
          passwordHash,
          role: Role.ADMIN,
        },
      });

      const adminLogin = await request(adminTestApp).post('/api/auth/login').send({
        email: 'adminrole@example.com',
        password: TEST_PASSWORD,
      });

      const adminAllowed = await request(adminTestApp)
        .get('/api/admin/simulator')
        .set('Authorization', `Bearer ${adminLogin.body.token}`);
      expect(adminAllowed.status).toBe(200);
      expect(adminAllowed.body).toEqual({ matchId: 'demo', running: false });

      // Demoting ADMIN to FAN in DB immediately revokes admin access on existing tokens.
      await prisma.user.update({
        where: { id: adminUser.id },
        data: { role: Role.FAN },
      });

      const demotedRes = await request(adminTestApp)
        .get('/api/admin/simulator')
        .set('Authorization', `Bearer ${adminLogin.body.token}`);
      expect(demotedRes.status).toBe(403);
    });

    it('enforces authorize middleware directly on protected routes', async () => {
      const testApp = express();
      testApp.get(
        '/admin-only',
        authenticate,
        authorize('ADMIN'),
        (_req, res) => {
          res.status(200).json({ ok: true });
        },
      );
      testApp.use(errorHandler);

      const fanSignup = await request(app).post('/api/auth/signup').send({
        name: 'Fan Direct',
        email: 'fandirect@example.com',
        password: TEST_PASSWORD,
      });

      const fanDenied = await request(testApp)
        .get('/admin-only')
        .set('Authorization', `Bearer ${fanSignup.body.token}`);
      expect(fanDenied.status).toBe(403);
    });
  });
});
