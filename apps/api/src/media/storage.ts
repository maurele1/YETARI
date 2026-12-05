import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { amzDate, sha256Hex, signV4, type SigV4Credentials } from './sigv4';

export const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');
export const PRIVATE_STORAGE = Symbol('PRIVATE_STORAGE');

/** Private files (§10.4): no public URL; the API reads them after its own permission check. */
export interface PrivateStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
}

/** Development and tests: a local folder outside any served path. */
export class LocalPrivateStorage implements PrivateStorage {
  private readonly root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private path(key: string): string {
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('Invalid file key');
    return full;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const full = this.path(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, body);
  }
  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch {
      return null;
    }
  }
}

/** Public object storage for photos (§11: public bucket). Swappable per environment. */
export interface MediaStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  publicUrl(key: string): string;
}

/** Development only: files under a local folder, served by GET /v1/media/files/*. Refused in production. */
export class LocalMediaStorage implements MediaStorage {
  private readonly root: string;
  constructor(
    dir: string,
    private readonly baseUrl: string,
  ) {
    this.root = resolve(dir);
  }

  path(key: string): string {
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('Invalid media key');
    return full;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const full = this.path(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, body);
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  publicUrl(key: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}/${key}`;
  }
}

const S3_TIMEOUT_MS = 20_000; // not-a-rule: network timeout

/** One SigV4-signed request to an S3-compatible bucket (path-style URLs). */
async function s3Request(endpoint: string, bucket: string, creds: SigV4Credentials, method: 'PUT' | 'DELETE' | 'GET', key: string, body?: Buffer, headersIn: Record<string, string> = {}) {
  const url = new URL(`${endpoint.replace(/\/$/, '')}/${bucket}/${key}`);
  const payloadHash = sha256Hex(body ?? '');
  const date = amzDate(new Date());
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': date, ...headersIn };
  const authorization = signV4(creds, { method, url, headers, payloadHash, amzDate: date });
  return fetch(url, { method, headers: { ...headers, authorization }, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(S3_TIMEOUT_MS) });
}

/** Any S3-compatible bucket (path-style URLs), signed with SigV4. */
export class S3MediaStorage implements MediaStorage {
  constructor(
    private readonly endpoint: string,
    private readonly bucket: string,
    private readonly creds: SigV4Credentials,
    private readonly baseUrl: string,
  ) {}

  async put(key: string, body: Buffer, contentType: string) {
    const res = await s3Request(this.endpoint, this.bucket, this.creds, 'PUT', key, body, { 'content-type': contentType, 'cache-control': 'public, max-age=31536000, immutable' });
    if (!res.ok) throw new Error(`S3 PUT ${key} failed: ${res.status}`);
  }

  async remove(key: string) {
    const res = await s3Request(this.endpoint, this.bucket, this.creds, 'DELETE', key);
    if (!res.ok && res.status !== 404) throw new Error(`S3 DELETE ${key} failed: ${res.status}`);
  }

  publicUrl(key: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}/${key}`;
  }
}

/** Private bucket: objects are written and read only by the API (no public URL, no cache headers). */
export class S3PrivateStorage implements PrivateStorage {
  constructor(
    private readonly endpoint: string,
    private readonly bucket: string,
    private readonly creds: SigV4Credentials,
  ) {}

  async put(key: string, body: Buffer, contentType: string) {
    const res = await s3Request(this.endpoint, this.bucket, this.creds, 'PUT', key, body, { 'content-type': contentType });
    if (!res.ok) throw new Error(`S3 PUT ${key} failed: ${res.status}`);
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await s3Request(this.endpoint, this.bucket, this.creds, 'GET', key);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`S3 GET ${key} failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}
