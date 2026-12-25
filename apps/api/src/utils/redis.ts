import Redis from 'ioredis';
import { logger } from './logger';

export function createRedisClient(redisUrl: string, component: string): Redis {
  const client = new Redis(redisUrl);
  client.on('error', (error) => {
    logger.error({ err: error, component }, 'Redis client connection error');
  });
  return client;
}
