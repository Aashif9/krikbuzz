import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import type { BallDto, WsVoiceCommentaryEvent } from '@krikbuzz/types';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { sharedAiControlService } from '../src/services/aiControl.service';
import type { AiProvider } from '../src/services/aiProvider.service';
import { LocalDiskAudioStorage } from '../src/services/audioStorage.service';
import { CommentaryService } from '../src/services/commentary.service';
import { InMemoryBallEventPublisher } from '../src/services/eventPublisher.service';
import type { TtsProvider } from '../src/services/ttsProvider.service';
import { VoiceCommentaryService } from '../src/services/voiceCommentary.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const MATCH_A = 'test-voice-match-a';
const MATCH_B = 'test-voice-match-b';

let tempAudioDir = '';

function makeBall(seq: number, runs: number, wicket = false): BallDto {
  return {
    id: `ball-${seq}`,
    matchId: MATCH_A,
    innings: 1,
    seq,
    over: 1,
    ball: seq,
    runs,
    extras: 0,
    extraType: null,
    wicket,
    createdAt: new Date().toISOString(),
  };
}

describe('Live Voice Commentary Pipeline', () => {
  beforeAll(async () => {
    await prisma.$connect();
    tempAudioDir = await mkdtemp(path.join(os.tmpdir(), 'krikbuzz-voice-'));
  });

  beforeEach(async () => {
    sharedAiControlService.invalidateCache();
    sharedAiControlService.viewerRegistry.clear();
    await prisma.aiSettings.upsert({
      where: { id: 'default' },
      update: { masterEnabled: true, commentaryEnabled: true, voiceEnabled: true },
      create: {
        id: 'default',
        masterEnabled: true,
        commentaryEnabled: true,
        voiceEnabled: true,
      },
    });
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();

    await prisma.match.create({
      data: {
        id: MATCH_A,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
    await prisma.match.create({
      data: {
        id: MATCH_B,
        team1: 'England',
        team2: 'South Africa',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
    await prisma.voiceCommentary.deleteMany();
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.$disconnect();
    if (tempAudioDir) {
      await rm(tempAudioDir, { recursive: true, force: true });
    }
  });

  it('triggers TTS only for meaningful commentary, deduplicates, caches, and broadcasts match-scoped audio events', async () => {
    const publisher = new InMemoryBallEventPublisher();
    const storage = new LocalDiskAudioStorage(tempAudioDir);

    let ttsCalls = 0;
    const mockTts: TtsProvider = {
      synthesize: async ({ text }) => {
        ttsCalls += 1;
        return {
          audio: Buffer.from(`AUDIO:${text}`),
          mimeType: 'audio/mpeg',
          audioFormat: 'MP3',
        };
      },
    };

    const mockAi: AiProvider = {
      generateText: async () => 'Magnificent boundary through extra cover!',
    };

    const voiceService = new VoiceCommentaryService({
      ttsProvider: mockTts,
      storage,
      publisher,
      maxConcurrency: 1,
      maxQueueSize: 4,
    });
    const commentaryService = new CommentaryService({
      aiProvider: mockAi,
      publisher,
      voiceCommentaryService: voiceService,
    });

    const testApp = createApp({ voiceCommentaryService: voiceService });
    const server = http.createServer(testApp);
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const wsA = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_A}&since=0`);
    const wsB = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_B}&since=0`);
    const eventsA: WsVoiceCommentaryEvent[] = [];
    const eventsB: WsVoiceCommentaryEvent[] = [];

    await Promise.all([
      new Promise<void>((resolve) => wsA.once('open', resolve)),
      new Promise<void>((resolve) => wsB.once('open', resolve)),
    ]);

    wsA.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'voice_commentary') {
        eventsA.push(parsed as WsVoiceCommentaryEvent);
      }
    });
    wsB.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'voice_commentary') {
        eventsB.push(parsed as WsVoiceCommentaryEvent);
      }
    });

    try {
      // Ordinary dot ball -> deterministic text commentary, ZERO TTS calls
      await commentaryService.generateAndPublishForBall(MATCH_A, makeBall(1, 0));
      await new Promise((r) => setTimeout(r, 80));
      expect(ttsCalls).toBe(0);
      expect(eventsA).toHaveLength(0);

      // Four -> meaningful event -> triggers TTS and broadcasts to Match A only
      await commentaryService.generateAndPublishForBall(MATCH_A, makeBall(2, 4));
      await new Promise((r) => setTimeout(r, 120));
      expect(ttsCalls).toBe(1);
      expect(eventsA).toHaveLength(1);
      expect(eventsB).toHaveLength(0);
      expect(eventsA[0]).toMatchObject({
        type: 'voice_commentary',
        matchId: MATCH_A,
        innings: 1,
        seq: 2,
        text: 'Magnificent boundary through extra cover!',
        audioUrl: `/api/matches/${MATCH_A}/voice-commentary/1/2/audio`,
      });

      // Duplicate event for same (matchId, innings, seq) does NOT trigger duplicate TTS
      const cached = await voiceService.handleCommentaryGenerated({
        matchId: MATCH_A,
        innings: 1,
        seq: 2,
        text: 'Magnificent boundary through extra cover!',
        eventType: 'FOUR',
      });
      expect(cached?.seq).toBe(2);
      expect(ttsCalls).toBe(1);

      // Multiple fans can fetch the same generated audio & metadata
      const listRes = await request(testApp).get(
        `/api/matches/${MATCH_A}/voice-commentary`,
      );
      expect(listRes.status).toBe(200);
      expect(listRes.body.voiceCommentaries).toHaveLength(1);

      const [fan1Audio, fan2Audio] = await Promise.all([
        request(testApp).get(eventsA[0]!.audioUrl),
        request(testApp).get(eventsA[0]!.audioUrl),
      ]);
      expect(fan1Audio.status).toBe(200);
      expect(fan2Audio.status).toBe(200);
      expect(fan1Audio.headers['content-type']).toContain('audio/mpeg');
      expect(fan1Audio.body.toString()).toBe(
        'AUDIO:Magnificent boundary through extra cover!',
      );

      // Reconnecting client does NOT trigger TTS or receive replayed old voice clips
      const wsReconnect = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=${MATCH_A}&since=0`,
      );
      const reconnectEvents: WsVoiceCommentaryEvent[] = [];
      wsReconnect.on('message', (data) => {
        const parsed = JSON.parse(data.toString()) as { type: string };
        if (parsed.type === 'voice_commentary') {
          reconnectEvents.push(parsed as WsVoiceCommentaryEvent);
        }
      });
      await new Promise<void>((resolve) => wsReconnect.once('open', resolve));
      await new Promise((r) => setTimeout(r, 80));
      expect(reconnectEvents).toHaveLength(0);
      expect(ttsCalls).toBe(1);
      wsReconnect.close();
    } finally {
      wsA.close();
      wsB.close();
      await voiceService.close();
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('does not break text commentary when TTS fails and bounds queue size by dropping stale jobs', async () => {
    const storage = new LocalDiskAudioStorage(tempAudioDir);
    const failingTts: TtsProvider = {
      synthesize: async () => {
        throw new Error('Google Cloud TTS down');
      },
    };

    const voiceService = new VoiceCommentaryService({
      ttsProvider: failingTts,
      storage,
    });
    const commentaryService = new CommentaryService({
      aiProvider: { generateText: async () => 'Clean hit for six!' },
      voiceCommentaryService: voiceService,
      requireActiveViewers: false,
    });

    const textDto = await commentaryService.generateAndPublishForBall(
      MATCH_A,
      makeBall(1, 6),
    );
    expect(textDto).not.toBeNull();
    expect(textDto?.text).toBe('Clean hit for six!');
    await new Promise((r) => setTimeout(r, 80));
    expect(await prisma.voiceCommentary.count()).toBe(0);
    await voiceService.close();

    // Test bounded queue (maxQueueSize = 2, maxConcurrency = 1)
    let synthesizedSeqs: number[] = [];
    const slowTts: TtsProvider = {
      synthesize: async ({ text }) => {
        synthesizedSeqs.push(Number(text.split(':')[0]));
        await new Promise((r) => setTimeout(r, 40));
        return {
          audio: Buffer.from(text),
          mimeType: 'audio/mpeg',
          audioFormat: 'MP3',
        };
      },
    };

    const boundedVoice = new VoiceCommentaryService({
      ttsProvider: slowTts,
      storage,
      maxConcurrency: 1,
      maxQueueSize: 2,
    });

    const jobs = [1, 2, 3, 4].map((seq) =>
      boundedVoice.handleCommentaryGenerated({
        matchId: MATCH_A,
        innings: 1,
        seq,
        text: `${seq}:SIX!`,
        eventType: 'SIX',
      }),
    );

    const results = await Promise.all(jobs);
    // Seq 2 was dropped as stale when Seq 4 arrived while Seq 1 was active
    expect(results[1]).toBeNull();
    expect(synthesizedSeqs).toEqual([1, 3, 4]);
    await boundedVoice.close();
  });
});
