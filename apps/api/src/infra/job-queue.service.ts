import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { SERVER_ENV } from './tokens';

export type JobHandler = (name: string, data: Record<string, unknown>) => Promise<void>;

/**
 * Delayed and immediate background jobs on Redis with BullMQ (CLAUDE.md §11):
 * offer expiry, dispatch rounds, later webhooks and notifications. A job id
 * makes scheduling repeat-safe (§2A.8): the same id is only queued once.
 * Handlers must be idempotent and re-check the database, which stays the
 * source of truth; a lost job is caught by the owner's safety-net sweep.
 */
@Injectable()
export class JobQueueService implements OnModuleDestroy {
  private readonly log = new Logger(JobQueueService.name);
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private readonly connections: Redis[] = [];

  constructor(@Inject(SERVER_ENV) private readonly env: ServerEnv) {}

  private connection(): Redis {
    // BullMQ needs connections that retry forever (workers block on Redis).
    const c = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
    c.on('error', (e: Error) => this.log.warn(`Redis: ${e.message}`));
    this.connections.push(c);
    return c;
  }

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection(), prefix: this.env.QUEUE_PREFIX });
      this.queues.set(name, q);
    }
    return q;
  }

  /** Queues a job; with `delayMs` it runs later. Returns false (and logs) when Redis is unreachable. */
  async add(queue: string, name: string, data: Record<string, unknown>, opts: { jobId: string; delayMs?: number }): Promise<boolean> {
    try {
      await this.queue(queue).add(name, data, { jobId: opts.jobId, delay: Math.max(0, opts.delayMs ?? 0), removeOnComplete: true, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 1000 } }); // not-a-rule: retry policy of a background job
      return true;
    } catch (e) {
      this.log.error(`Could not queue ${queue}/${name}: ${String(e)}`);
      return false;
    }
  }

  /** Runs the handler for every job of `queue` in this process (unless JOBS_WORKER=off). */
  work(queue: string, handler: JobHandler, concurrency = 4): void { // not-a-rule: jobs handled at once per process
    if (this.env.JOBS_WORKER === 'off') return;
    const w = new Worker(queue, async (job: Job) => handler(job.name, job.data as Record<string, unknown>), { connection: this.connection(), prefix: this.env.QUEUE_PREFIX, concurrency });
    w.on('failed', (job, err) => this.log.warn(`Job ${queue}/${job?.name} failed: ${err.message}`));
    w.on('error', (err) => this.log.warn(`Worker ${queue}: ${err.message}`));
    this.workers.push(w);
  }

  async onModuleDestroy() {
    await Promise.allSettled(this.workers.map((w) => w.close()));
    await Promise.allSettled([...this.queues.values()].map((q) => q.close()));
    for (const c of this.connections) c.disconnect();
  }
}
