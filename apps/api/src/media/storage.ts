import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { amzDate, sha256Hex, signV4, type SigV4Credentials } from './sigv4';

export const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');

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

/** Any S3-compatible bucket (path-style URLs), signed with SigV4. */
export class S3MediaStorage implements MediaStorage {
  constructor(
    private readonly endpoint: string,
    private readonly bucket: string,
    private readonly creds: SigV4Credentials,
    private readonly baseUrl: string,
  ) {}

  private async send(method: 'PUT' | 'DELETE', key: string, body?: Buffer, contentType?: string) {
    const url = new URL(`${this.endpoint.replace(/\/$/, '')}/${this.bucket}/${key}`);
    const payloadHash = sha256Hex(body ?? '');
    const date = amzDate(new Date());
    const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': date };
    if (contentType) {
      headers['content-type'] = contentType;
      headers['cache-control'] = 'public, max-age=31536000, immutable';
    }
    const authorization = signV4(this.creds, { method, url, headers, payloadHash, amzDate: date });
    const res = await fetch(url, { method, headers: { ...headers, authorization }, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(S3_TIMEOUT_MS) });
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`S3 ${method} ${key} failed: ${res.status}`);
  }

  put(key: string, body: Buffer, contentType: string) {
    return this.send('PUT', key, body, contentType);
  }

  remove(key: string) {
    return this.send('DELETE', key);
  }

  publicUrl(key: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}/${key}`;
  }
}
