import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BallDto } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { AiProviderCallError, AiWorkloadManager } from '../src/services/aiWorkloadManager.service';
import {
  GeminiAiProvider,
  isFeatureProviderConfigured,
  type AiProvider,
} from '../src/services/aiProvider.service';
import { env } from '../src/config/env';
import { askMatchQuestion } from '../src/services/askMatch.service';
import { moderateChatMessage } from '../src/services/chatModeration.service';
import { CommentaryService } from '../src/services/commentary.service';
import { LocalDiskAudioStorage } from '../src/services/audioStorage.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import { recordDelivery } from '../src/services/cricketScoring.service';
import { VoiceCommentaryService } from '../src/services/voiceCommentary.service';
import type { TtsProvider } from '../src/services/ttsProvider.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';
import WebSocket from 'ws';

const MATCH_ID = 'hybrid-commentary-test-match';

const SAMPLE_BALL: BallDto = {
  id: 'hybrid-ball-1',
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

describe('Hybrid AI Commentary & TTS Pipeline', () => {
  beforeAll(async () => {
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.match.create({
      data: {
        id: MATCH_ID,
        team1: 'India',
        team2: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  beforeEach(async () => {
    await prisma.voiceCommentary.deleteMany({ where: { matchId: MATCH_ID } });
    await prisma.ballCommentary.deleteMany({ where: { matchId: MATCH_ID } });
    await prisma.ball.deleteMany({ where: { matchId: MATCH_ID } });
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.$disconnect();
  });

  it('1 & 2. uses Gemini when configured and routes AI-generated commentary text to TTS', async () => {
    const workloadManager = new AiWorkloadManager();
    const geminiProvider = new GeminiAiProvider({
      apiKey: 'test-gemini-key',
      workloadManager,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Crisp cover drive races away for four!' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const ttsCalls: string[] = [];
    const mockTts: TtsProvider = {
      synthesize: async (req) => {
        ttsCalls.push(req.text);
        return {
          audioBuffer: Buffer.from('ID3fake-mp3-audio-payload'),
          audioFormat: 'MP3',
          mimeType: 'audio/mpeg',
          characterCount: req.text.length,
        };
      },
    };

    const storageDir = path.join(os.tmpdir(), `krikbuzz-hybrid-tts-${Date.now()}`);
    const voiceService = new VoiceCommentaryService({
      ttsProvider: mockTts,
      storage: new LocalDiskAudioStorage(storageDir),
    });

    const isolatedControl = {
      viewerRegistry: {
        hasActiveViewersShared: async () => true,
      },
      getSettings: async () => ({
        id: 'default',
        masterEnabled: true,
        commentaryEnabled: true,
        commentaryProvider: 'GEMINI' as const,
        commentaryModel: 'gemini-2.5-flash-lite',
        askMatchEnabled: true,
        askMatchProvider: 'GEMINI' as const,
        askMatchModel: 'gemini-2.5-flash-lite',
        chatModerationEnabled: true,
        moderationProvider: 'GEMINI' as const,
        moderationModel: 'gemini-2.5-flash-lite',
        summaryEnabled: true,
        voiceEnabled: true,
        ttsProvider: 'GOOGLE_TTS' as const,
        ttsModel: 'neural2',
        ttsVoice: 'en-IN-Neural2-B',
        ttsLanguage: 'en-IN',
        updatedAt: new Date().toISOString(),
      }),
    };

    const service = new CommentaryService({
      aiProvider: geminiProvider,
      voiceCommentaryService: voiceService,
      aiControlService: isolatedControl as never,
      requireActiveViewers: false,
      workloadManager,
    });

    const saved = await service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL);
    expect(saved?.source).toBe('AI_GENERATED');
    expect(saved?.text).toBe('Crisp cover drive races away for four!');

    // Allow async voice generation to finish.
    await new Promise((r) => setTimeout(r, 120));
    expect(ttsCalls).toContain('Crisp cover drive races away for four!');
  });

  it('3. uses deterministic fallback when API key is missing', async () => {
    const workloadManager = new AiWorkloadManager();
    const unconfiguredGemini = new GeminiAiProvider({
      apiKey: '',
      workloadManager,
      fetchFn: async () => {
        throw new Error('fetch should not be called when API key is missing');
      },
    });

    const service = new CommentaryService({
      aiProvider: unconfiguredGemini,
      requireActiveViewers: false,
      workloadManager,
    });

    const saved = await service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL);
    expect(saved?.source).toBe('DETERMINISTIC_FALLBACK');
    expect(saved?.text).toContain('FOUR');
  });

  it('4 & 9. enters quota cooldown on 429 without repeated retries and recovers automatically', async () => {
    let providerCalls = 0;
    let shouldFailQuota = true;

    const workloadManager = new AiWorkloadManager();
    const quotaProvider = new GeminiAiProvider({
      apiKey: 'test-gemini-key',
      workloadManager,
      fetchFn: async () => {
        providerCalls += 1;
        if (shouldFailQuota) {
          return new Response('quota exceeded', { status: 429 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: 'Recovered live AI commentary!' }] } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const service = new CommentaryService({
      aiProvider: quotaProvider,
      requireActiveViewers: false,
      workloadManager,
      quotaCooldownMs: 60,
    });

    // Ball 1 hits 429 -> should NOT retry 429 repeatedly (1 call only) and fall back.
    const b1 = await service.generateAndPublishForBall(MATCH_ID, {
      ...SAMPLE_BALL,
      seq: 1,
    });
    expect(b1?.source).toBe('DETERMINISTIC_FALLBACK');
    expect(providerCalls).toBe(1);
    expect(service.isInQuotaCooldown()).toBe(true);

    // Ball 2 during cooldown -> skips provider completely (providerCalls stays 1).
    const b2 = await service.generateAndPublishForBall(MATCH_ID, {
      ...SAMPLE_BALL,
      seq: 2,
      ball: 2,
      runs: 1,
    });
    expect(b2?.source).toBe('DETERMINISTIC_FALLBACK');
    expect(providerCalls).toBe(1);

    // Cooldown expires and provider recovers -> Ball 3 resumes AI_GENERATED.
    shouldFailQuota = false;
    await new Promise((r) => setTimeout(r, 80));
    const b3 = await service.generateAndPublishForBall(MATCH_ID, {
      ...SAMPLE_BALL,
      seq: 3,
      ball: 3,
      runs: 6,
    });
    expect(b3?.source).toBe('AI_GENERATED');
    expect(b3?.text).toBe('Recovered live AI commentary!');
    expect(providerCalls).toBe(2);
  });

  it('5. emits prerecorded audio fallback when TTS provider fails', async () => {
    const failingTts: TtsProvider = {
      synthesize: async () => {
        throw new AiProviderCallError('TTS 503', {
          httpStatus: 503,
          retryable: false,
        });
      },
    };
    const publisher = new InMemoryBallEventPublisher();
    const publishedVoiceEvents: Array<{ isFallback?: boolean; audioUrl?: string }> = [];
    await publisher.subscribe((evMatchId, ev) => {
      if (evMatchId === MATCH_ID && ev.type === 'voice_commentary') {
        publishedVoiceEvents.push({
          isFallback: ev.isFallback,
          audioUrl: ev.audioUrl,
        });
      }
    });

    const voiceService = new VoiceCommentaryService({
      ttsProvider: failingTts,
      publisher,
      fallbackThrottleMs: 1000,
    });

    const result = await voiceService.handleCommentaryGenerated({
      matchId: MATCH_ID,
      innings: 1,
      seq: 10,
      text: 'Wicket! Clean bowled!',
      eventType: 'WICKET',
      isAiGenerated: true,
    });

    expect(result?.isFallback).toBe(true);
    expect(result?.audioUrl).toContain('/voice-commentary/fallback/audio');
    expect(publishedVoiceEvents.some((e) => e.isFallback === true)).toBe(true);
  });

  it('6. prevents duplicate commentary for concurrent or repeated delivery events', async () => {
    let calls = 0;
    const mockAi: AiProvider = {
      generateText: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return 'Single grounded line.';
      },
    };

    const service = new CommentaryService({
      aiProvider: mockAi,
      requireActiveViewers: false,
    });

    const [first, second] = await Promise.all([
      service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL),
      service.generateAndPublishForBall(MATCH_ID, SAMPLE_BALL),
    ]);

    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(calls).toBe(1);
    const rows = await prisma.ballCommentary.findMany({
      where: { matchId: MATCH_ID, seq: 1 },
    });
    expect(rows).toHaveLength(1);
  });

  it('7 & 8. never blocks scoring/WebSocket ball delivery and replays persisted commentary after reconnect', async () => {
    const slowAi: AiProvider = {
      generateText: async () => {
        await new Promise((r) => setTimeout(r, 250));
        return 'Slow AI commentary line.';
      },
    };
    const publisher = new InMemoryBallEventPublisher();
    const service = new CommentaryService({
      aiProvider: slowAi,
      publisher,
      requireActiveViewers: false,
    });

    const app = createApp({ publisher });
    const server = http.createServer(app);
    const hub = new MatchWebSocketHub(server, publisher);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
    const receivedBallTimes: number[] = [];
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString()) as { type: string };
      if (msg.type === 'ball') {
        receivedBallTimes.push(Date.now());
      }
    });

    try {
      await new Promise<void>((resolve) => ws.on('open', resolve));

      const startMs = Date.now();
      const recorded = await recordDelivery(MATCH_ID, {
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      });
      expect(recorded).not.toBeNull();
      // Publish ball immediately without awaiting slow AI commentary.
      await publisher.publish(MATCH_ID, {
        type: 'ball',
        matchId: MATCH_ID,
        seq: recorded!.ball.seq,
        ball: recorded!.ball,
        match: recorded!.match,
      });
      const commentaryPromise = service.generateAndPublishForBall(
        MATCH_ID,
        recorded!.ball,
      );

      await new Promise((r) => setTimeout(r, 60));
      expect(receivedBallTimes).toHaveLength(1);
      expect(receivedBallTimes[0]! - startMs).toBeLessThan(200);

      await commentaryPromise;

      // Verify persisted commentary can be replayed via HTTP after reconnect.
      const replayRes = await fetch(
        `http://127.0.0.1:${port}/api/matches/${MATCH_ID}/commentary`,
      );
      expect(replayRes.status).toBe(200);
      const replayBody = (await replayRes.json()) as {
        commentaries: Array<{ seq: number; text: string; source: string }>;
      };
      expect(replayBody.commentaries).toHaveLength(1);
      expect(replayBody.commentaries[0]?.source).toBe('AI_GENERATED');
      expect(replayBody.commentaries[0]?.text).toBe('Slow AI commentary line.');
    } finally {
      ws.close();
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('10. isolates commentary configuration and quota cooldown from Chat Moderation and Ask Match', async () => {
    const mutableEnv = env as {
      geminiApiKey?: string;
      geminiCommentaryApiKey?: string;
      geminiChatModerationApiKey?: string;
      geminiAskMatchApiKey?: string;
    };
    const origDefault = mutableEnv.geminiApiKey;
    const origCommentary = mutableEnv.geminiCommentaryApiKey;
    const origMod = mutableEnv.geminiChatModerationApiKey;
    const origAsk = mutableEnv.geminiAskMatchApiKey;

    try {
      // Simulate Chat Moderation + Ask Match keys configured while Commentary has no key.
      mutableEnv.geminiApiKey = undefined;
      mutableEnv.geminiCommentaryApiKey = undefined;
      mutableEnv.geminiChatModerationApiKey = 'mod-only-key';
      mutableEnv.geminiAskMatchApiKey = 'ask-only-key';

      expect(isFeatureProviderConfigured('GEMINI', 'CHAT_MODERATION')).toBe(true);
      expect(isFeatureProviderConfigured('GEMINI', 'ASK_MATCH')).toBe(true);
      expect(isFeatureProviderConfigured('GEMINI', 'COMMENTARY')).toBe(false);

      // Commentary uses deterministic fallback immediately without affecting Chat or Ask Match.
      const commentaryService = new CommentaryService({
        requireActiveViewers: false,
      });
      const fallbackCommentary = await commentaryService.generateAndPublishForBall(
        MATCH_ID,
        SAMPLE_BALL,
      );
      expect(fallbackCommentary?.source).toBe('DETERMINISTIC_FALLBACK');

      // Even if a separate CommentaryService hits 429 quota cooldown, Chat Moderation & Ask Match still succeed.
      const quotaCommentaryService = new CommentaryService({
        aiProvider: {
          generateText: async () => {
            throw new AiProviderCallError('429 quota exceeded', {
              httpStatus: 429,
              retryable: false,
            });
          },
        },
        requireActiveViewers: false,
        quotaCooldownMs: 60_000,
      });
      await quotaCommentaryService.generateAndPublishForBall(MATCH_ID, {
        ...SAMPLE_BALL,
        seq: 2,
      });
      expect(quotaCommentaryService.isInQuotaCooldown()).toBe(true);

      const modDecision = await moderateChatMessage('Great six!', {
        aiProvider: {
          generateText: async () => JSON.stringify({ allowed: true, reason: '' }),
        },
      });
      expect(modDecision.allowed).toBe(true);

      const askRes = await askMatchQuestion(MATCH_ID, 'Who is playing?', {
        generateText: async () =>
          JSON.stringify({
            answerable: true,
            answer: 'India and Australia are playing.',
          }),
      });
      expect(askRes.answer).toBe('India and Australia are playing.');
    } finally {
      mutableEnv.geminiApiKey = origDefault;
      mutableEnv.geminiCommentaryApiKey = origCommentary;
      mutableEnv.geminiChatModerationApiKey = origMod;
      mutableEnv.geminiAskMatchApiKey = origAsk;
    }
  });
});
