import { EventEmitter } from 'node:events';
import type Redis from 'ioredis';
import { createRedisClient } from '../utils/redis';
import type { WsMatchEvent } from '@krikbuzz/types';

export type MatchEventHandler = (matchId: string, event: WsMatchEvent) => void;

export interface BallEventPublisher {
  publish(matchId: string, event: WsMatchEvent): Promise<void>;
  subscribe(handler: MatchEventHandler): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

export class InMemoryBallEventPublisher implements BallEventPublisher {
  private readonly emitter = new EventEmitter();

  async publish(matchId: string, event: WsMatchEvent): Promise<void> {
    this.emitter.emit('match-event', matchId, event);
  }

  async subscribe(handler: MatchEventHandler): Promise<() => Promise<void>> {
    this.emitter.on('match-event', handler);
    return async () => {
      this.emitter.off('match-event', handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export interface RedisPubSubClients {
  pub: Pick<Redis, 'publish' | 'quit'>;
  sub: Pick<Redis, 'psubscribe' | 'punsubscribe' | 'on' | 'off' | 'quit'>;
}

const CHANNEL_PREFIX = 'krikbuzz:match:';
const CHANNEL_SUFFIX = ':balls';
const CHANNEL_PATTERN = `${CHANNEL_PREFIX}*${CHANNEL_SUFFIX}`;

function channelForMatch(matchId: string): string {
  return `${CHANNEL_PREFIX}${matchId}${CHANNEL_SUFFIX}`;
}

export class RedisBallEventPublisher implements BallEventPublisher {
  private readonly pub: RedisPubSubClients['pub'];
  private readonly sub: RedisPubSubClients['sub'];
  private readonly ownsClients: boolean;
  private subscribed = false;

  constructor(redisUrlOrClients: string | RedisPubSubClients) {
    if (typeof redisUrlOrClients === 'string') {
      this.pub = createRedisClient(
        redisUrlOrClients,
        'RedisBallEventPublisher:pub',
      );
      this.sub = createRedisClient(
        redisUrlOrClients,
        'RedisBallEventPublisher:sub',
      );
      this.ownsClients = true;
    } else {
      this.pub = redisUrlOrClients.pub;
      this.sub = redisUrlOrClients.sub;
      this.ownsClients = false;
    }
  }

  async publish(matchId: string, event: WsMatchEvent): Promise<void> {
    await this.pub.publish(channelForMatch(matchId), JSON.stringify(event));
  }

  async subscribe(handler: MatchEventHandler): Promise<() => Promise<void>> {
    const onPMessage = (_pattern: string, channel: string, message: string) => {
      try {
        const parsed = JSON.parse(message) as WsMatchEvent;
        const isBall = parsed.type === 'ball' && typeof parsed.seq === 'number';
        const isBallUndone =
          parsed.type === 'ball_undone' && typeof parsed.undoneSeq === 'number';
        const isMatchState =
          parsed.type === 'match_state' && typeof parsed.match === 'object';
        const isChat = parsed.type === 'chat' && typeof parsed.message === 'object';
        const isCommentary =
          parsed.type === 'commentary' && typeof parsed.commentary === 'object';
        const isVoiceCommentary =
          parsed.type === 'voice_commentary' &&
          typeof parsed.voiceCommentary === 'object';
        const isLeaderboard =
          parsed.type === 'leaderboard' && Array.isArray(parsed.leaderboard);
        if (
          isBall ||
          isBallUndone ||
          isMatchState ||
          isChat ||
          isCommentary ||
          isVoiceCommentary ||
          isLeaderboard
        ) {
          const matchId =
            parsed.matchId || channel.slice(CHANNEL_PREFIX.length, -CHANNEL_SUFFIX.length);
          handler(matchId, parsed);
        }
      } catch (error) {
        console.error('RedisBallEventPublisher: failed to parse message:', error);
      }
    };

    if (!this.subscribed) {
      await this.sub.psubscribe(CHANNEL_PATTERN);
      this.subscribed = true;
    }

    this.sub.on('pmessage', onPMessage);

    return async () => {
      this.sub.off('pmessage', onPMessage);
    };
  }

  async close(): Promise<void> {
    if (this.subscribed) {
      await this.sub.punsubscribe(CHANNEL_PATTERN).catch(() => undefined);
      this.subscribed = false;
    }
    if (this.ownsClients) {
      await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
    }
  }
}

export function createBallEventPublisher(redisUrl?: string): BallEventPublisher {
  if (redisUrl) {
    return new RedisBallEventPublisher(redisUrl);
  }
  return new InMemoryBallEventPublisher();
}
