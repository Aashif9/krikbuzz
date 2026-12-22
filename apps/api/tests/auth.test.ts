import bcrypt from 'bcrypt';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Role } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import { authenticate } from '../src/middleware/authenticate';
import { authorize } from '../src/middleware/authorize';
import { errorHandler } from '../src/middleware/errorHandler';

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
    it('creates a FAN user, hashes the password, and returns token + user', async () => {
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

    it('never allows selecting ADMIN role during public signup', async () => {
      const response = await request(app).post('/api/auth/signup').send({
        name: 'Sneaky User',
        email: 'sneaky@example.com',
        password: TEST_PASSWORD,
        role: 'ADMIN',
      });

      expect(response.status).toBe(201);
      expect(response.body.user.role).toBe('FAN');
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

    it('validates name, email, and password on the server', async () => {
      const response = await request(app).post('/api/auth/signup').send({
        name: 'A',
        email: 'not-an-email',
        password: 'short',
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation failed');
      expect(Array.isArray(response.body.details)).toBe(true);
    });
  });

  describe('POST /api/auth/login', () => {
    it('logs in with valid credentials and returns token + user', async () => {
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
    });

    it('returns 401 for wrong password or unknown email', async () => {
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
  });

  describe('Protected routes & role authorization', () => {
    it('rejects missing or invalid JWT tokens on GET /api/auth/me', async () => {
      const noTokenRes = await request(app).get('/api/auth/me');
      expect(noTokenRes.status).toBe(401);

      const badTokenRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badTokenRes.status).toBe(401);
    });

    it('allows authenticated user on GET /api/auth/me', async () => {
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
    });

    it('enforces role-based authorization middleware', async () => {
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
        name: 'Fan User',
        email: 'fanrole@example.com',
        password: TEST_PASSWORD,
      });

      const fanDenied = await request(testApp)
        .get('/admin-only')
        .set('Authorization', `Bearer ${fanSignup.body.token}`);
      expect(fanDenied.status).toBe(403);

      const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
      await prisma.user.create({
        data: {
          name: 'Admin User',
          email: 'adminrole@example.com',
          passwordHash,
          role: Role.ADMIN,
        },
      });

      const adminLogin = await request(app).post('/api/auth/login').send({
        email: 'adminrole@example.com',
        password: TEST_PASSWORD,
      });

      const adminAllowed = await request(testApp)
        .get('/admin-only')
        .set('Authorization', `Bearer ${adminLogin.body.token}`);
      expect(adminAllowed.status).toBe(200);
      expect(adminAllowed.body).toEqual({ ok: true });
    });
  });
});
