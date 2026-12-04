import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { RedisService } from '../infra/redis.service';

const CHANNEL = 'yetari:sessions:revoked';

/**
 * Tells every API instance that sessions were revoked, so live connections
 * (WebSocket) close at once (§16.25 "logged out of all devices immediately").
 * REST calls need no message: every request re-reads the session.
 */
@Injectable()
export class SessionEvents implements OnModuleDestroy {
  private readonly local = new EventEmitter();
  private readonly instance = randomUUID();
  private subscriber: Redis | null = null;
  private readonly logger = new Logger('SessionEvents');

  constructor(private readonly redis: RedisService) {}

  onRevoked(listener: (sessionIds: string[]) => void): () => void {
    this.local.on('revoked', listener);
    void this.ensureSubscribed();
    return () => this.local.off('revoked', listener);
  }

  async publishRevoked(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    this.local.emit('revoked', sessionIds);
    try {
      if (await this.redis.ping()) {
        await this.redis.client.publish(CHANNEL, JSON.stringify({ from: this.instance, sessionIds }));
      }
    } catch {
      this.logger.warn('Could not broadcast session revocation; other instances re-check sessions on their next event');
    }
  }

  private async ensureSubscribed() {
    if (this.subscriber) return;
    try {
      this.subscriber = this.redis.client.duplicate({ lazyConnect: true });
      this.subscriber.on('error', () => undefined);
      await this.subscriber.connect();
      await this.subscriber.subscribe(CHANNEL);
      this.subscriber.on('message', (_ch, raw) => {
        try {
          const msg = JSON.parse(raw) as { from: string; sessionIds: string[] };
          if (msg.from !== this.instance) this.local.emit('revoked', msg.sessionIds);
        } catch {
          // ignore malformed messages
        }
      });
    } catch {
      this.subscriber = null;
    }
  }

  onModuleDestroy() {
    this.subscriber?.disconnect();
  }
}
