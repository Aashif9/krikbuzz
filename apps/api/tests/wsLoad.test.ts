import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import type { WsBallEvent, WsMatchEvent } from '@krikbuzz/types';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import { recordDelivery } from '../src/services/cricketScoring.service';
import {
  InMemoryBallEventPublisher,
  type BallEventPublisher,
} from '../src/services/eventPublisher.service';
import { OutboxWorker } from '../src/services/outboxWorker.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const LOAD_MATCH_ID = 'test-ws-load-50';
const CLIENT_COUNT = 50;
const BALL_COUNT = 10;

interface TrackedClient {
  ws: WebSocket;
  seqs: number[];
  donePromise: Promise<void>;
}

function connectTrackedClient(
  url: string,
  expectedBalls: number,
  publishTimesBySeq: Map<number, number>,
  latenciesMs: number[],
): TrackedClient {
  const ws = new WebSocket(url);
  const seqs: number[] = [];

  let resolveOpen!: () => void;
  let rejectOpen!: (err: Error) => void;
  const openPromise = new Promise<void>((resolve, reject) => {
    resolveOpen = resolve;
    rejectOpen = reject;
  });

  let resolveDone!: () => void;
  const allReceivedPromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  ws.once('open', () => resolveOpen());
  ws.once('error', (err) => rejectOpen(err));

  ws.on('message', (raw) => {
    const parsed = JSON.parse(String(raw)) as WsMatchEvent;
    if (parsed.type !== 'ball') {
      return;
    }

    const ballEvent = parsed as WsBallEvent;
    const publishedAt = publishTimesBySeq.get(ballEvent.seq);
    if (publishedAt !== undefined) {
      latenciesMs.push(performance.now() - publishedAt);
    }

    seqs.push(ballEvent.seq);
    if (seqs.length >= expectedBalls) {
      resolveDone();
    }
  });

  return {
    ws,
    seqs,
    donePromise: openPromise.then(() => allReceivedPromise),
  };
}

function waitForAllOpen(clients: TrackedClient[]): Promise<void> {
  return Promise.all(
    clients.map(
      (c) =>
        new Promise<void>((resolve, reject) => {
          if (c.ws.readyState === WebSocket.OPEN) {
            resolve();
            return;
          }
          c.ws.once('open', () => resolve());
          c.ws.once('error', (err) => reject(err));
        }),
    ),
  ).then(() => undefined);
}

describe('WebSocket 50-Client Integration Load Test', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();

    await prisma.match.create({
      data: {
        id: LOAD_MATCH_ID,
        team1: 'India',
        team2: 'England',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: false,
        innings: { create: { inningsNumber: 1 } },
      },
    });
  });

  afterAll(async () => {
    await prisma.outboxEvent.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.$disconnect();
  });

  it('delivers 10 sequential ball events via OutboxWorker to 50 concurrent clients in order under 1000ms', async () => {
    const basePublisher = new InMemoryBallEventPublisher();
    const publishTimesBySeq = new Map<number, number>();
    const latenciesMs: number[] = [];

    const instrumentedPublisher: BallEventPublisher = {
      async publish(matchId, event) {
        if (event.type === 'ball') {
          publishTimesBySeq.set(event.seq, performance.now());
        }
        await basePublisher.publish(matchId, event);
      },
      subscribe: (handler) => basePublisher.subscribe(handler),
      close: () => basePublisher.close(),
    };

    let readyClients = 0;
    let resolveAllReady!: () => void;
    const allReadyPromise = new Promise<void>((resolve) => {
      resolveAllReady = resolve;
    });

    const server = http.createServer(app);
    const hub = new MatchWebSocketHub(server, instrumentedPublisher, {
      heartbeatIntervalMs: 60000,
      onClientReady: () => {
        readyClients += 1;
        if (readyClients >= CLIENT_COUNT) {
          resolveAllReady();
        }
      },
    });
    const outboxWorker = new OutboxWorker({
      publisher: instrumentedPublisher,
      pollIntervalMs: 25,
      batchSize: 25,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=${LOAD_MATCH_ID}&since=0`;

    const clients: TrackedClient[] = [];

    try {
      for (let i = 0; i < CLIENT_COUNT; i += 1) {
        clients.push(
          connectTrackedClient(wsUrl, BALL_COUNT, publishTimesBySeq, latenciesMs),
        );
      }

      await waitForAllOpen(clients);
      await Promise.race([
        allReadyPromise,
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`Timed out waiting for ${CLIENT_COUNT} clients to finish replay`)),
            5000,
          ),
        ),
      ]);

      for (let seq = 1; seq <= BALL_COUNT; seq += 1) {
        await recordDelivery(LOAD_MATCH_ID, {
          runs: seq % 2 === 0 ? 4 : 1,
          extras: 0,
          extraType: null,
          wicket: false,
        });
        await outboxWorker.processPendingBatch();
      }

      await Promise.race([
        Promise.all(clients.map((c) => c.donePromise)),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('Timed out waiting for 50 clients to receive 10 balls')),
            5000,
          ),
        ),
      ]);

      const expectedSeqs = Array.from({ length: BALL_COUNT }, (_, idx) => idx + 1);
      for (const client of clients) {
        expect(client.seqs).toEqual(expectedSeqs);
      }

      expect(latenciesMs).toHaveLength(CLIENT_COUNT * BALL_COUNT);
      const maxLatencyMs = Math.max(...latenciesMs);
      const avgLatencyMs =
        latenciesMs.reduce((sum, val) => sum + val, 0) / latenciesMs.length;

      console.log(
        `WS 50-client load metrics: messages=${latenciesMs.length}, avg=${avgLatencyMs.toFixed(2)}ms, max=${maxLatencyMs.toFixed(2)}ms`,
      );

      expect(maxLatencyMs).toBeLessThan(1000);
    } finally {
      for (const client of clients) {
        if (
          client.ws.readyState === WebSocket.OPEN ||
          client.ws.readyState === WebSocket.CONNECTING
        ) {
          client.ws.terminate();
        }
      }
      await outboxWorker.stop();
      await hub.close();
      await instrumentedPublisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
