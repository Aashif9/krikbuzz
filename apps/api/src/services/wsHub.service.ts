import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsBallEvent, WsMatchEvent } from '@krikbuzz/types';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { sharedAiControlService, type AiControlService } from './aiControl.service';
import { getBallsSince, getMatchById } from './cricketScoring.service';
import type { BallEventPublisher } from './eventPublisher.service';

const HEARTBEAT_INTERVAL_MS = 30000;
const WS_CLOSE_POLICY_VIOLATION = 1008;

interface ClientConnection {
  connectionId: string;
  ws: WebSocket;
  matchId: string;
  isReplaying: boolean;
  buffer: WsBallEvent[];
  lastDeliveredSeq: number;
  isAlive: boolean;
  removed: boolean;
}

export interface MatchWebSocketHubOptions {
  heartbeatIntervalMs?: number;
  aiControlService?: AiControlService;
  allowedOrigins?: string[];
  requireOrigin?: boolean;
  onFirstViewerJoined?: (matchId: string) => void | Promise<void>;
  onLastViewerLeft?: (matchId: string) => void | Promise<void>;
  onClientReady?: (matchId: string) => void;
}

export class MatchWebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly publisher: BallEventPublisher;
  private readonly aiControlService: AiControlService;
  private readonly allowedOrigins: Set<string>;
  private readonly requireOrigin: boolean;
  private readonly onFirstViewerJoined?: (matchId: string) => void | Promise<void>;
  private readonly onLastViewerLeft?: (matchId: string) => void | Promise<void>;
  private readonly onClientReady?: (matchId: string) => void;
  private readonly connectionsByMatch = new Map<string, Set<ClientConnection>>();
  private readonly heartbeatTimer: NodeJS.Timeout;
  private unsubscribePromise: Promise<() => Promise<void>> | null = null;

  constructor(
    server: HttpServer,
    publisher: BallEventPublisher,
    options: MatchWebSocketHubOptions = {},
  ) {
    this.publisher = publisher;
    this.aiControlService = options.aiControlService ?? sharedAiControlService;
    this.allowedOrigins = new Set(
      (options.allowedOrigins ?? env.corsOrigins)
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    );
    this.requireOrigin =
      options.requireOrigin ?? env.nodeEnv === 'production';
    this.onFirstViewerJoined = options.onFirstViewerJoined;
    this.onLastViewerLeft = options.onLastViewerLeft;
    this.onClientReady = options.onClientReady;
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const url = this.parseUpgradeUrl(req);
      if (!url || url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      if (!this.isOriginAllowed(req)) {
        logger.warn(
          { origin: req.headers.origin ?? null },
          'WebSocket upgrade rejected: disallowed or missing origin',
        );
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.handleConnection(ws, url);
      });
    });

    this.unsubscribePromise = this.publisher.subscribe((matchId, event) => {
      this.broadcastLiveEvent(matchId, event);
    });

    const intervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, intervalMs);
  }

  getConnectionCount(matchId: string): number {
    return this.connectionsByMatch.get(matchId)?.size ?? 0;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);

    if (this.unsubscribePromise) {
      const unsubscribe = await this.unsubscribePromise.catch(() => null);
      if (unsubscribe) {
        await unsubscribe();
      }
      this.unsubscribePromise = null;
    }

    for (const clients of this.connectionsByMatch.values()) {
      for (const client of clients) {
        this.aiControlService.viewerRegistry.unregisterViewer(
          client.matchId,
          client.connectionId,
        );
        client.removed = true;
        client.ws.terminate();
      }
    }
    this.connectionsByMatch.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private isOriginAllowed(req: IncomingMessage): boolean {
    const rawOrigin = req.headers.origin;
    if (!rawOrigin || rawOrigin.trim().length === 0) {
      return !this.requireOrigin;
    }
    return this.allowedOrigins.has(rawOrigin.trim());
  }

  private parseUpgradeUrl(req: IncomingMessage): URL | null {
    if (!req.url) {
      return null;
    }
    try {
      return new URL(req.url, 'http://localhost');
    } catch {
      return null;
    }
  }

  private async handleConnection(ws: WebSocket, url: URL): Promise<void> {
    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    const rawSince = url.searchParams.get('since') ?? '0';
    const since = Number(rawSince);

    if (
      !matchId ||
      !Number.isInteger(since) ||
      since < 0
    ) {
      ws.close(WS_CLOSE_POLICY_VIOLATION, 'Invalid matchId or since parameter');
      return;
    }

    const client: ClientConnection = {
      connectionId: randomUUID(),
      ws,
      matchId,
      isReplaying: true,
      buffer: [],
      lastDeliveredSeq: since,
      isAlive: true,
      removed: false,
    };

    // Register before querying the database so live events during replay are buffered, not lost.
    this.addClient(client);

    ws.on('pong', () => {
      client.isAlive = true;
      this.aiControlService.viewerRegistry.refreshViewer(
        client.matchId,
        client.connectionId,
      );
    });

    ws.on('message', (data) => {
      try {
        JSON.parse(data.toString());
        // Clients cannot bypass HTTP rate-limiting and moderation by sending raw WebSocket messages.
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'error',
              error: 'Direct WebSocket messages are not permitted',
            }),
          );
        }
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', error: 'Malformed JSON message' }));
        }
      }
    });

    ws.on('close', () => {
      this.removeClient(client);
    });

    ws.on('error', () => {
      this.removeClient(client);
    });

    try {
      const [match, missedBalls] = await Promise.all([
        getMatchById(matchId),
        getBallsSince(matchId, since),
      ]);

      if (ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        return;
      }

      for (const ball of missedBalls) {
        if (ball.seq > client.lastDeliveredSeq) {
          this.sendEvent(ws, {
            type: 'ball',
            seq: ball.seq,
            matchId,
            ball,
            match,
          });
          client.lastDeliveredSeq = ball.seq;
        }
      }

      // Flush buffered live events in ascending sequence order, skipping any already replayed.
      const buffered = client.buffer.sort((a, b) => a.seq - b.seq);
      client.buffer = [];

      for (const event of buffered) {
        if (event.seq > client.lastDeliveredSeq && ws.readyState === WebSocket.OPEN) {
          this.sendEvent(ws, event);
          client.lastDeliveredSeq = event.seq;
        }
      }

      client.isReplaying = false;
      this.onClientReady?.(matchId);
    } catch {
      this.removeClient(client);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(WS_CLOSE_POLICY_VIOLATION, 'Match not found');
      }
    }
  }

  private broadcastLiveEvent(matchId: string, event: WsMatchEvent): void {
    const clients = this.connectionsByMatch.get(matchId);
    if (!clients || clients.size === 0) {
      return;
    }

    // Serialize once per broadcast and reuse across all eligible clients for this match.
    let serialized: string | null = null;
    const getSerialized = (): string => {
      if (serialized === null) {
        serialized = JSON.stringify(event);
      }
      return serialized;
    };

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (event.type === 'ball_undone') {
        client.lastDeliveredSeq = Math.min(
          client.lastDeliveredSeq,
          Math.max(0, event.undoneSeq - 1),
        );
        this.sendSerialized(client.ws, getSerialized());
        continue;
      }

      if (
        event.type === 'chat' ||
        event.type === 'commentary' ||
        event.type === 'voice_commentary' ||
        event.type === 'match_state' ||
        event.type === 'leaderboard'
      ) {
        this.sendSerialized(client.ws, getSerialized());
        continue;
      }

      if (client.isReplaying) {
        client.buffer.push(event);
        continue;
      }

      if (event.seq > client.lastDeliveredSeq) {
        this.sendSerialized(client.ws, getSerialized());
        client.lastDeliveredSeq = event.seq;
      }
    }
  }

  private sendEvent(ws: WebSocket, event: WsMatchEvent): void {
    if (ws.readyState === WebSocket.OPEN) {
      this.sendSerialized(ws, JSON.stringify(event));
    }
  }

  private sendSerialized(ws: WebSocket, serializedPayload: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serializedPayload);
    }
  }

  private addClient(client: ClientConnection): void {
    let clients = this.connectionsByMatch.get(client.matchId);
    if (!clients) {
      clients = new Set();
      this.connectionsByMatch.set(client.matchId, clients);
    }
    clients.add(client);

    const { isFirstViewer } = this.aiControlService.viewerRegistry.registerViewer(
      client.matchId,
      client.connectionId,
    );
    if (isFirstViewer && this.onFirstViewerJoined) {
      void Promise.resolve(this.onFirstViewerJoined(client.matchId)).catch(() => undefined);
    }
  }

  private removeClient(client: ClientConnection): void {
    if (client.removed) {
      return;
    }
    client.removed = true;

    const clients = this.connectionsByMatch.get(client.matchId);
    if (clients) {
      clients.delete(client);
      if (clients.size === 0) {
        this.connectionsByMatch.delete(client.matchId);
      }
    }

    const { wasLastViewer } = this.aiControlService.viewerRegistry.unregisterViewer(
      client.matchId,
      client.connectionId,
    );
    if (wasLastViewer && this.onLastViewerLeft) {
      void Promise.resolve(this.onLastViewerLeft(client.matchId)).catch(() => undefined);
    }
  }

  private runHeartbeat(): void {
    for (const clients of this.connectionsByMatch.values()) {
      for (const client of clients) {
        if (!client.isAlive) {
          client.ws.terminate();
          this.removeClient(client);
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }
}
