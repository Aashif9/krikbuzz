import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { MatchStatus } from '@prisma/client';
import type { WsBallEvent } from '@krikbuzz/types';
import { app } from '../src/app';
import { prisma } from '../src/config/prisma';
import {
  InMemoryBallEventPublisher,
  RedisBallEventPublisher,
  type RedisPubSubClients,
} from '../src/services/eventPublisher.service';
import { MatchSimulator } from '../src/services/matchSimulator.service';
import { OutboxWorker } from '../src/services/outboxWorker.service';
import { MatchWebSocketHub } from '../src/services/wsHub.service';

const TEST_MATCH_ID = 'test-ws-match';

function connectClient(url: string): Promise<{
  ws: WebSocket;
  events: WsBallEvent[];
  errors: Array<{ type: string; error: string }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const events: WsBallEvent[] = [];
    const errors: Array<{ type: string; error: string }> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as
        | WsBallEvent
        | { type: string; error: string };
      if (parsed.type === 'ball') {
        events.push(parsed as WsBallEvent);
      } else if (parsed.type === 'error') {
        errors.push(parsed as { type: string; error: string });
      }
    });

    ws.once('open', () => resolve({ ws, events, errors }));
    ws.once('error', (err) => reject(err));
  });
}

async function waitForCount(
  arr: unknown[],
  expectedLength: number,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (arr.length < expectedLength) {
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for ${expectedLength} items (got ${arr.length})`,
      );
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

function createMockRedisBroker(): () => RedisPubSubClients {
  const bus = new EventEmitter();

  return () => {
    const localListeners = new Map<
      (...args: unknown[]) => void,
      (channel: string, message: string) => void
    >();

    return {
      pub: {
        publish: async (channel: string, message: string) => {
          bus.emit('message', channel, message);
          return 1;
        },
        quit: async () => 'OK',
      },
      sub: {
        psubscribe: async () => 1,
        punsubscribe: async () => 1,
        on: ((event: string, listener: (...args: unknown[]) => void) => {
          if (event === 'pmessage') {
            const wrapped = (channel: string, message: string) => {
              listener('krikbuzz:match:*:balls', channel, message);
            };
            localListeners.set(listener, wrapped);
            bus.on('message', wrapped);
          }
          return undefined as never;
        }) as RedisPubSubClients['sub']['on'],
        off: ((event: string, listener: (...args: unknown[]) => void) => {
          if (event === 'pmessage') {
            const wrapped = localListeners.get(listener);
            if (wrapped) {
              bus.off('message', wrapped);
              localListeners.delete(listener);
            }
          }
          return undefined as never;
        }) as RedisPubSubClients['sub']['off'],
        quit: async () => 'OK',
      },
    };
  };
}

describe('WebSocket Realtime Delivery & Reconnect Replay', () => {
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
        id: TEST_MATCH_ID,
        team1: 'India',
        team2: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        isSimulated: true,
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

  it('delivers live balls to multiple clients, handles disconnect/reconnect replay without duplicates or gaps', async () => {
    const server = http.createServer(app);
    const publisher = new InMemoryBallEventPublisher();
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });
    const outboxWorker = new OutboxWorker({
      publisher,
      pollIntervalMs: 25,
    });
    outboxWorker.start();
    const simulator = new MatchSimulator({
      matchId: TEST_MATCH_ID,
      publisher,
      outcomeGenerator: () => ({
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      }),
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseWsUrl = `ws://127.0.0.1:${port}/ws?matchId=${TEST_MATCH_ID}`;

    try {
      const clientA = await connectClient(`${baseWsUrl}&since=0`);
      const clientB = await connectClient(`${baseWsUrl}&since=0`);

      await simulator.tick();
      await simulator.tick();

      await waitForCount(clientA.events, 2);
      await waitForCount(clientB.events, 2);

      expect(clientA.events.map((e) => e.seq)).toEqual([1, 2]);
      expect(clientB.events.map((e) => e.seq)).toEqual([1, 2]);
      expect(clientA.events[0]?.type).toBe('ball');

      clientB.ws.close();
      await new Promise((r) => setTimeout(r, 50));

      await simulator.tick();
      await simulator.tick();
      await simulator.tick();

      await waitForCount(clientA.events, 5);
      expect(clientA.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);

      const clientBReconnected = await connectClient(`${baseWsUrl}&since=2`);
      await simulator.tick();

      await waitForCount(clientA.events, 6);
      await waitForCount(clientBReconnected.events, 4);

      expect(clientA.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(clientBReconnected.events.map((e) => e.seq)).toEqual([3, 4, 5, 6]);

      clientA.ws.send('not-valid-json');
      await waitForCount(clientA.errors, 1);
      expect(clientA.errors[0]?.error).toBe('Malformed JSON message');

      clientA.ws.close();
      clientBReconnected.ws.close();
    } finally {
      await simulator.stop();
      await outboxWorker.stop();
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('closes connections for invalid match IDs safely', async () => {
    const server = http.createServer(app);
    const publisher = new InMemoryBallEventPublisher();
    const hub = new MatchWebSocketHub(server, publisher, {
      heartbeatIntervalMs: 60000,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const closeCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/ws?matchId=unknown-match&since=0`,
        );
        ws.once('close', (code) => resolve(code));
      });

      expect(closeCode).toBe(1008);
    } finally {
      await hub.close();
      await publisher.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('distributes ball events across two server instances via Redis Pub/Sub', async () => {
    const createClients = createMockRedisBroker();
    const publisher1 = new RedisBallEventPublisher(createClients());
    const publisher2 = new RedisBallEventPublisher(createClients());

    const server1 = http.createServer(app);
    const server2 = http.createServer(app);

    const hub1 = new MatchWebSocketHub(server1, publisher1, {
      heartbeatIntervalMs: 60000,
    });
    const hub2 = new MatchWebSocketHub(server2, publisher2, {
      heartbeatIntervalMs: 60000,
    });
    const outboxWorker = new OutboxWorker({
      publisher: publisher1,
      pollIntervalMs: 25,
    });
    outboxWorker.start();

    const simulator1 = new MatchSimulator({
      matchId: TEST_MATCH_ID,
      publisher: publisher1,
      outcomeGenerator: () => ({
        runs: 4,
        extras: 0,
        extraType: null,
        wicket: false,
      }),
    });

    await new Promise<void>((resolve) => server1.listen(0, '127.0.0.1', resolve));
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve));

    const port1 = (server1.address() as AddressInfo).port;
    const port2 = (server2.address() as AddressInfo).port;

    try {
      const clientOnServer1 = await connectClient(
        `ws://127.0.0.1:${port1}/ws?matchId=${TEST_MATCH_ID}&since=0`,
      );
      const clientOnServer2 = await connectClient(
        `ws://127.0.0.1:${port2}/ws?matchId=${TEST_MATCH_ID}&since=0`,
      );

      await simulator1.tick();
      await simulator1.tick();

      await waitForCount(clientOnServer1.events, 2);
      await waitForCount(clientOnServer2.events, 2);

      expect(clientOnServer1.events.map((e) => e.seq)).toEqual([1, 2]);
      expect(clientOnServer2.events.map((e) => e.seq)).toEqual([1, 2]);

      clientOnServer1.ws.close();
      clientOnServer2.ws.close();
    } finally {
      await simulator1.stop();
      await outboxWorker.stop();
      await hub1.close();
      await hub2.close();
      await publisher1.close();
      await publisher2.close();
      await new Promise<void>((resolve) => server1.close(() => resolve()));
      await new Promise<void>((resolve) => server2.close(() => resolve()));
    }
  });
});
