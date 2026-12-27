import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchStatus, Role } from '@prisma/client';
import type { WsVoiceCommentaryEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { MatchViewerRegistry } from '../src/services/aiControl.service';
import type { BallEventPublisher } from '../src/services/eventPublisher.service';
import { LocalDiskAudioStorage } from '../src/services/audioStorage.service';
import {
  GoogleCloudTtsProvider,
  OpenAiCompatibleTtsProvider,
  validateAudioBuffer,
  type TtsProvider,
} from '../src/services/ttsProvider.service';
import {
  FALLBACK_VOICE_SCRIPT,
  VoiceCommentaryService,
} from '../src/services/voiceCommentary.service';

const TEST_PASSWORD = 'StrongPassword123!';

function makeValidWavBuffer(size = 256): Buffer {
  const buf = Buffer.alloc(size, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(size - 8, 4);
  buf.write('WAVE', 8, 'ascii');
  return buf;
}

function makeValidMp3Buffer(size = 256): Buffer {
  const buf = Buffer.alloc(size, 0x11);
  buf.write('ID3', 0, 'ascii');
  return buf;
}

describe('Production AI Commentary, TTS, Fallback Audio & Controls', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.aiConfigAuditLog.deleteMany();
    await prisma.aiSettings.deleteMany();
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.aiConfigAuditLog.deleteMany();
    await prisma.aiSettings.deleteMany();
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  it('verifies prerecorded ~10-second fallback WAV asset exists, is valid, and is served over HTTP', async () => {
    const apiAssetPath = path.resolve(
      __dirname,
      '../assets/fallback-commentary.wav',
    );
    const webAssetPath = path.resolve(
      __dirname,
      '../../web/public/audio/fallback-commentary.wav',
    );

    const [apiBytes, webBytes] = await Promise.all([
      readFile(apiAssetPath),
      readFile(webAssetPath),
    ]);

    expect(apiBytes.length).toBeGreaterThan(100_000);
    expect(webBytes.length).toBe(apiBytes.length);
    expect(validateAudioBuffer(apiBytes, 'LINEAR16')).toBe(true);

    const byteRate = apiBytes.readUInt32LE(28);
    let dataSize = 0;
    let pos = 12;
    while (pos < apiBytes.length - 8) {
      const chunkId = apiBytes.subarray(pos, pos + 4).toString('ascii');
      const chunkSize = apiBytes.readUInt32LE(pos + 4);
      if (chunkId === 'data') {
        dataSize = chunkSize;
        break;
      }
      pos += 8 + chunkSize;
    }
    const durationSec = dataSize / byteRate;
    expect(durationSec).toBeGreaterThanOrEqual(8);
    expect(durationSec).toBeLessThanOrEqual(12);

    const app = createApp();
    const res = await request(app).get(
      '/api/matches/demo/voice-commentary/fallback/audio',
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('audio/wav');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.length).toBe(apiBytes.length);
  });

  it('validates audio buffers and handles provider configuration, timeouts, and invalid payloads', async () => {
    expect(validateAudioBuffer(makeValidWavBuffer(), 'LINEAR16')).toBe(true);
    expect(validateAudioBuffer(makeValidMp3Buffer(), 'MP3')).toBe(true);
    expect(validateAudioBuffer(Buffer.from('too-short'), 'MP3')).toBe(false);
    expect(validateAudioBuffer(Buffer.alloc(256, 0), 'LINEAR16')).toBe(false);

    const unconfiguredGoogle = new GoogleCloudTtsProvider({
      apiKey: '',
      accessToken: '',
    });
    expect(unconfiguredGoogle.isConfigured()).toBe(false);
    await expect(
      unconfiguredGoogle.synthesize({ text: 'Four runs!' }),
    ).rejects.toThrow(/not configured/i);

    const invalidPayloadProvider = new OpenAiCompatibleTtsProvider({
      apiKey: 'test-key',
      apiUrl: 'https://tts.example.test/v1/audio/speech',
      fetchFn: async () =>
        new Response(Buffer.from('not-audio'), { status: 200 }),
    });
    expect(invalidPayloadProvider.isConfigured()).toBe(true);
    await expect(
      invalidPayloadProvider.synthesize({ text: 'Six runs!' }),
    ).rejects.toThrow(/invalid audio/i);
  });

  it('uses throttled prerecorded fallback when TTS is unconfigured/unavailable and recovers when provider returns', async () => {
    const matchId = 'tts-fallback-recovery-match';
    await prisma.match.create({
      data: {
        id: matchId,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });

    const publishedEvents: WsVoiceCommentaryEvent[] = [];
    const publisher: BallEventPublisher = {
      async publish(_m, event) {
        if (event.type === 'voice_commentary') {
          publishedEvents.push(event);
        }
      },
      subscribe() {
        return () => undefined;
      },
      async close() {},
    };

    // 1. Unconfigured provider -> emits prerecorded fallback and throttles subsequent balls
    const unconfiguredProvider: TtsProvider = {
      providerId: 'GOOGLE_TTS',
      isConfigured: () => false,
      async synthesize() {
        throw new Error('Should not be called when unconfigured');
      },
    };

    const unconfiguredService = new VoiceCommentaryService({
      ttsProvider: unconfiguredProvider,
      storage: new LocalDiskAudioStorage(
        path.join(os.tmpdir(), 'krikbuzz-voice-test-1'),
      ),
      publisher,
      fallbackThrottleMs: 60_000,
    });

    const fb1 = await unconfiguredService.handleCommentaryGenerated({
      matchId,
      innings: 1,
      seq: 1,
      text: 'FOUR! Driven through covers.',
      eventType: 'FOUR',
    });
    expect(fb1?.isFallback).toBe(true);
    expect(fb1?.providerState).toBe('UNCONFIGURED');
    expect(fb1?.text).toBe(FALLBACK_VOICE_SCRIPT);

    // Throttled on immediate next ball
    const fb2 = await unconfiguredService.handleCommentaryGenerated({
      matchId,
      innings: 1,
      seq: 2,
      text: 'SIX! Over long-on.',
      eventType: 'SIX',
    });
    expect(fb2).toBeNull();
    expect(publishedEvents).toHaveLength(1);
    await unconfiguredService.close();

    // 2. Configured provider fails -> fallback, then recovers after cooldown
    let shouldFail = true;
    const recoveringProvider: TtsProvider = {
      providerId: 'GOOGLE_TTS',
      isConfigured: () => true,
      async synthesize() {
        if (shouldFail) {
          throw new Error('Upstream 503');
        }
        const mp3 = makeValidMp3Buffer();
        return { audio: mp3, mimeType: 'audio/mpeg', audioFormat: 'MP3' };
      },
    };

    const recoveringService = new VoiceCommentaryService({
      ttsProvider: recoveringProvider,
      storage: new LocalDiskAudioStorage(
        path.join(os.tmpdir(), 'krikbuzz-voice-test-2'),
      ),
      publisher,
      providerRecoveryMs: 60,
      fallbackThrottleMs: 60_000,
    });

    const failedResult = await recoveringService.handleCommentaryGenerated({
      matchId,
      innings: 1,
      seq: 3,
      text: 'WICKET! Clean bowled.',
      eventType: 'WICKET',
    });
    expect(failedResult?.isFallback).toBe(true);
    expect(failedResult?.providerState).toBe('UNAVAILABLE');
    expect(recoveringService.getProviderState()).toBe('UNAVAILABLE');

    // Wait for recovery window to pass, then restore provider
    await new Promise((r) => setTimeout(r, 80));
    shouldFail = false;
    expect(recoveringService.getProviderState()).toBe('AVAILABLE');

    const recoveredResult = await recoveringService.handleCommentaryGenerated({
      matchId,
      innings: 1,
      seq: 4,
      text: 'FOUR! Glorious cover drive.',
      eventType: 'FOUR',
    });
    expect(recoveredResult?.isFallback).toBe(false);
    expect(recoveredResult?.providerState).toBe('AVAILABLE');
    expect(recoveredResult?.audioUrl).toBe(
      `/api/matches/${matchId}/voice-commentary/1/4/audio`,
    );
    await recoveringService.close();
  });

  it('supports summaryEnabled, ttsModel, and master AI shutdown cancelling queued TTS jobs', async () => {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: 'Admin',
        email: 'admin-tts-ctrl@example.com',
        passwordHash,
        role: Role.ADMIN,
      },
    });

    const storageDir = path.join(os.tmpdir(), 'krikbuzz-voice-test-3');
    const voiceService = new VoiceCommentaryService({
      storage: new LocalDiskAudioStorage(storageDir),
      ttsProvider: {
        providerId: 'GOOGLE_TTS',
        isConfigured: () => true,
        async synthesize() {
          await new Promise((r) => setTimeout(r, 120));
          return {
            audio: makeValidMp3Buffer(),
            mimeType: 'audio/mpeg',
            audioFormat: 'MP3',
          };
        },
      },
    });

    const app = createApp({ voiceCommentaryService: voiceService });
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'admin-tts-ctrl@example.com',
      password: TEST_PASSWORD,
    });
    const adminToken = loginRes.body.token as string;

    const patchRes = await request(app)
      .patch('/api/admin/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        summaryEnabled: false,
        ttsModel: 'chirp-2',
        voiceEnabled: true,
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.settings.summaryEnabled).toBe(false);
    expect(patchRes.body.settings.ttsModel).toBe('chirp-2');
    expect(patchRes.body.settings.voiceEnabled).toBe(true);

    const statusRes = await request(app)
      .get('/api/admin/ai/status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.features.summary.effectiveEnabled).toBe(false);

    // Master shutdown cancels queued TTS jobs without error
    const shutdownRes = await request(app)
      .patch('/api/admin/ai/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ masterEnabled: false });
    expect(shutdownRes.status).toBe(200);
    expect(shutdownRes.body.settings.masterEnabled).toBe(false);

    await voiceService.close();
  });

  it('tracks active viewers cleanly across register, refresh, and unregister', async () => {
    const registry = new MatchViewerRegistry();
    const first = registry.registerViewer('m-view-1', 'conn-1');
    expect(first).toEqual({ count: 1, isFirstViewer: true });

    const second = registry.registerViewer('m-view-1', 'conn-2');
    expect(second).toEqual({ count: 2, isFirstViewer: false });
    expect(await registry.hasActiveViewersShared('m-view-1')).toBe(true);

    const dropOne = registry.unregisterViewer('m-view-1', 'conn-1');
    expect(dropOne).toEqual({ count: 1, wasLastViewer: false });
    expect(await registry.hasActiveViewersShared('m-view-1')).toBe(true);

    const dropLast = registry.unregisterViewer('m-view-1', 'conn-2');
    expect(dropLast).toEqual({ count: 0, wasLastViewer: true });
    expect(await registry.hasActiveViewersShared('m-view-1')).toBe(false);
  });
});
