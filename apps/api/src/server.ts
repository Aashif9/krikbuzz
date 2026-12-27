import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './config/prisma';
import { sharedAiControlService } from './services/aiControl.service';
import { sharedAiWorkloadManager } from './services/aiWorkloadManager.service';
import { CommentaryService } from './services/commentary.service';
import { createBallEventPublisher } from './services/eventPublisher.service';
import { MatchSimulator } from './services/matchSimulator.service';
import { OutboxWorker } from './services/outboxWorker.service';
import { createRateLimiter } from './services/rateLimiter.service';
import { VoiceCommentaryService } from './services/voiceCommentary.service';
import { MatchWebSocketHub } from './services/wsHub.service';
import { logger } from './utils/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const publisher = createBallEventPublisher(env.redisUrl);
const rateLimiter = createRateLimiter(env.redisUrl);
const voiceCommentaryService = new VoiceCommentaryService({
  publisher,
  redisUrl: env.redisUrl,
});
const commentaryService = new CommentaryService({
  publisher,
  voiceCommentaryService,
  redisUrl: env.redisUrl,
});
const outboxWorker = new OutboxWorker({ publisher });
const simulator = new MatchSimulator({
  publisher,
  redisUrl: env.redisUrl,
  commentaryService,
  autoResetDemoOnComplete: true,
  retryOnLockMs: 5000,
});
const simulators = new Map<string, MatchSimulator>([
  [simulator.getMatchId(), simulator],
]);

const app = createApp({
  chatDeps: {
    rateLimiter,
    publisher,
  },
  rateLimiter,
  healthOptions: {
    checkRedis: env.redisUrl
      ? async () => (rateLimiter.ping ? rateLimiter.ping() : true)
      : undefined,
  },
  simulator,
  simulators,
  publisher,
  commentaryService,
  voiceCommentaryService,
  outboxWorker,
});

const server = http.createServer(app);
const wsHub = new MatchWebSocketHub(server, publisher, {
  onFirstViewerJoined: (matchId) => commentaryService.onFirstViewerJoined(matchId),
  onLastViewerLeft: (matchId) => commentaryService.onLastViewerLeft(matchId),
});

server.listen(env.port, () => {
  logger.info({ port: env.port }, 'Krikbuzz Live API listening');
  outboxWorker.start();
  const startDemoSimulator = (): void => {
    void simulator.start().catch((error) => {
      logger.error({ err: error }, 'Failed to start demo match simulator; retrying in 5s');
      if (!shuttingDown) {
        const retryTimer = setTimeout(startDemoSimulator, 5000);
        retryTimer.unref();
      }
    });
  };
  startDemoSimulator();
});

let shuttingDown = false;

export async function gracefulShutdown(
  signal: string,
  deps: {
    server: http.Server;
    wsHub: MatchWebSocketHub;
    simulator: MatchSimulator;
    outboxWorker: OutboxWorker;
    commentaryService: CommentaryService;
    voiceCommentaryService: VoiceCommentaryService;
    closeWorkloadManager: () => Promise<void>;
    closeRateLimiter: () => Promise<void>;
    closePublisher: () => Promise<void>;
    disconnectDb: () => Promise<void>;
    timeoutMs?: number;
    onExit?: (code: number) => void;
  },
): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  const exit = deps.onExit ?? ((code: number) => process.exit(code));
  const timeoutMs = deps.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const forceTimer = setTimeout(() => {
    logger.error({ signal, timeoutMs }, 'Graceful shutdown timed out; forcing exit');
    exit(1);
  }, timeoutMs);
  forceTimer.unref();

  logger.info({ signal }, 'Graceful shutdown started');

  try {
    const serverClosePromise = new Promise<void>((resolve) => {
      if (!deps.server.listening) {
        resolve();
        return;
      }
      deps.server.close(() => resolve());
      deps.server.closeIdleConnections?.();
    });

    for (const sim of simulators.values()) {
      await sim.stop();
    }
    await deps.simulator.stop();
    await deps.outboxWorker.stop();
    await deps.wsHub.close();
    await deps.commentaryService.close();
    await deps.voiceCommentaryService.close();
    await deps.closeWorkloadManager();
    await deps.closeRateLimiter();
    await deps.closePublisher();
    await serverClosePromise;
    await deps.disconnectDb();

    clearTimeout(forceTimer);
    logger.info({ signal }, 'Graceful shutdown completed');
    exit(0);
  } catch (error) {
    clearTimeout(forceTimer);
    logger.error({ err: error, signal }, 'Graceful shutdown failed');
    exit(1);
  }
}

function triggerShutdown(signal: string): void {
  void gracefulShutdown(signal, {
    server,
    wsHub,
    simulator,
    outboxWorker,
    commentaryService,
    voiceCommentaryService,
    closeWorkloadManager: async () => {
      await sharedAiControlService.viewerRegistry.close();
      await sharedAiWorkloadManager.close();
    },
    closeRateLimiter: () => rateLimiter.close(),
    closePublisher: () => publisher.close(),
    disconnectDb: () => prisma.$disconnect(),
  });
}

process.on('SIGINT', () => {
  triggerShutdown('SIGINT');
});

process.on('SIGTERM', () => {
  triggerShutdown('SIGTERM');
});
