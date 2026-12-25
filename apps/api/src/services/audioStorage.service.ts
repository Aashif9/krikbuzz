import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';

export interface AudioStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
}

function sanitizeAudioKey(key: string): string {
  const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error(`Invalid audio storage key: ${key}`);
  }
  return normalized;
}

export class LocalDiskAudioStorage implements AudioStorage {
  private readonly rootDir: string;

  constructor(rootDir: string = env.audioStorageDir) {
    this.rootDir = path.resolve(rootDir);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, data);
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const filePath = this.resolveSafePath(key);
      return await readFile(filePath);
    } catch {
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const filePath = this.resolveSafePath(key);
      await stat(filePath);
      return true;
    } catch {
      return false;
    }
  }

  private resolveSafePath(key: string): string {
    const safeKey = sanitizeAudioKey(key);
    const resolved = path.resolve(this.rootDir, safeKey);
    if (!resolved.startsWith(this.rootDir + path.sep) && resolved !== this.rootDir) {
      throw new Error(`Path traversal rejected for key: ${key}`);
    }
    return resolved;
  }
}

export function createDefaultAudioStorage(): AudioStorage {
  return new LocalDiskAudioStorage();
}
