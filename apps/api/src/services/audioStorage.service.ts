import { createHash, createHmac } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../utils/logger';

export interface AudioStorage {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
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

export interface S3AudioStorageOptions {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  fetchFn?: typeof fetch;
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function encodeS3Path(rawPath: string): string {
  return rawPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class S3AudioStorage implements AudioStorage {
  private readonly endpointUrl: URL;
  private readonly region: string;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly forcePathStyle: boolean;
  private readonly fetchFn: typeof fetch;

  constructor(options: S3AudioStorageOptions) {
    this.endpointUrl = new URL(options.endpoint);
    this.region = options.region || 'auto';
    this.bucket = options.bucket;
    this.accessKeyId = options.accessKeyId;
    this.secretAccessKey = options.secretAccessKey;
    this.forcePathStyle = options.forcePathStyle ?? true;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async put(
    key: string,
    data: Buffer,
    contentType: string = 'audio/mpeg',
  ): Promise<void> {
    const safeKey = sanitizeAudioKey(key);
    const res = await this.signedFetch('PUT', safeKey, data, {
      'content-type': contentType,
    });
    if (!res.ok) {
      throw new Error(`S3 audio upload failed with status ${res.status}`);
    }
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const safeKey = sanitizeAudioKey(key);
      const res = await this.signedFetch('GET', safeKey);
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        logger.warn(
          { key: safeKey, status: res.status },
          'S3AudioStorage: unexpected status fetching audio object',
        );
        return null;
      }
      const arrayBuf = await res.arrayBuffer();
      return Buffer.from(arrayBuf);
    } catch (error) {
      logger.warn(
        { err: error, key },
        'S3AudioStorage: failed to retrieve audio object',
      );
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const safeKey = sanitizeAudioKey(key);
      const res = await this.signedFetch('HEAD', safeKey);
      return res.ok;
    } catch {
      return false;
    }
  }

  private buildObjectUrl(safeKey: string): URL {
    const base = new URL(this.endpointUrl.toString());
    const basePath = base.pathname.replace(/\/+$/, '');
    const encodedKey = encodeS3Path(safeKey);

    if (this.forcePathStyle) {
      base.pathname = `${basePath}/${encodeURIComponent(this.bucket)}/${encodedKey}`;
    } else {
      base.hostname = `${this.bucket}.${base.hostname}`;
      base.pathname = `${basePath}/${encodedKey}`;
    }
    return base;
  }

  private async signedFetch(
    method: 'PUT' | 'GET' | 'HEAD',
    safeKey: string,
    body?: Buffer,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const url = this.buildObjectUrl(safeKey);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body ?? '');

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort();
    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${headers[k]!.trim()}\n`)
      .join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method,
      url.pathname,
      url.searchParams.toString(),
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning)
      .update(stringToSign)
      .digest('hex');

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const fetchHeaders: Record<string, string> = {
      ...headers,
      authorization,
    };
    delete fetchHeaders.host;

    return this.fetchFn(url.toString(), {
      method,
      headers: fetchHeaders,
      body: body ? new Uint8Array(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  }
}

export function createDefaultAudioStorage(): AudioStorage {
  if (env.audioStorageProvider === 's3') {
    if (
      !env.s3Endpoint ||
      !env.s3Bucket ||
      !env.s3AccessKeyId ||
      !env.s3SecretAccessKey
    ) {
      throw new Error(
        'S3 audio storage is enabled, but S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, or S3_SECRET_ACCESS_KEY is missing',
      );
    }
    return new S3AudioStorage({
      endpoint: env.s3Endpoint,
      region: env.s3Region,
      bucket: env.s3Bucket,
      accessKeyId: env.s3AccessKeyId,
      secretAccessKey: env.s3SecretAccessKey,
      forcePathStyle: env.s3ForcePathStyle,
    });
  }

  return new LocalDiskAudioStorage();
}
