import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './config/prisma';
import { CommentaryService } from './services/commentary.service';
import { createBallEventPublisher } from './services/eventPublisher.service';
import { MatchSimulator } from './services/matchSimulator.service';
import { OutboxWorker } from './services/outboxWorker.service';
import { createRateLimiter } from './services/rateLimiter.service';
import { MatchWebSocketHub } from './services/wsHub.service';

const publisher = createBallEventPublisher(env.redisUrl);
const rateLimiter = createRateLimiter(env.redisUrl);
const commentaryService = new CommentaryService({ publisher });
const outboxWorker = new OutboxWorker({ publisher });
const simulator = new MatchSimulator({
  publisher,
  redisUrl: env.redisUrl,
  commentaryService,
});

const app = createApp({
  chatDeps: {
    rateLimiter,
    publisher,
  },
  simulator,
  publisher,
  commentaryService,
  outboxWorker,
});

const server = http.createServer(app);
const wsHub = new MatchWebSocketHub(server, publisher);

server.listen(env.port, () => {
  console.log(`Krikbuzz Live API listening on http://localhost:${env.port}`);
  outboxWorker.start();
  void simulator.start().catch((error) => {
    console.error('Failed to start demo match simulator:', error);
  });
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down...`);
  await simulator.stop();
  await outboxWorker.stop();
  await wsHub.close();
  await rateLimiter.close();
  await publisher.close();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
