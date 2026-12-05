import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { AppError } from '../common/errors';
import { can, type Principal } from '../auth/principal';
import { SessionEvents } from '../auth/session-events';
import { SessionService } from '../auth/session.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ack = { ok: true } | { ok: false; code: string };
export type ChannelCheck = (p: Principal, parts: string[]) => Promise<boolean>;

/**
 * Live updates (Socket.IO, §11). Every connection is authenticated with the
 * session token, and every subscription is authorised on the server with the
 * same rules as REST (§2A.2, §10.1). Revoking a session (logout everywhere,
 * suspension, removal) disconnects its sockets at once.
 *
 * Channels: `user:<id>` (own only), `admin:rules:<country>` and
 * `admin:team` (staff permissions in scope), and channels modules register
 * (`order:<id>`, `store:<id>:orders`, `admin:orders:<city>`) with the same
 * check as their REST routes.
 */
@WebSocketGateway({ namespace: '/live' })
export class LiveGateway implements OnGatewayConnection, OnModuleInit, OnModuleDestroy {
  @WebSocketServer() private server!: Server;
  private readonly logger = new Logger('LiveGateway');
  private unsubscribe: (() => void) | null = null;
  private readonly checks = new Map<string, ChannelCheck>();

  /** Modules add their channels (e.g. `order:<id>`) with the same permission check as their REST routes. */
  registerChannel(kind: string, check: ChannelCheck) {
    this.checks.set(kind, check);
  }

  private async allowed(p: Principal, channel: string): Promise<boolean> {
    if (authorised(p, channel)) return true;
    const [kind, ...rest] = channel.split(':');
    const check = kind ? this.checks.get(kind) : undefined;
    if (!check || rest.some((x) => x.length === 0)) return false;
    try {
      return await check(p, rest);
    } catch {
      return false;
    }
  }

  constructor(
    private readonly sessions: SessionService,
    private readonly events: SessionEvents,
  ) {}

  onModuleInit() {
    this.unsubscribe = this.events.onRevoked((ids) => void this.disconnectSessions(ids));
  }

  onModuleDestroy() {
    this.unsubscribe?.();
  }

  private token(socket: Socket): string | null {
    const t = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    return typeof t === 'string' && t.length > 0 ? t : null;
  }

  private async principal(socket: Socket): Promise<Principal> {
    const token = this.token(socket);
    if (!token) throw new AppError(401, 'UNAUTHENTICATED'); // not-a-rule: HTTP-style status in the error body
    return this.sessions.authenticate(token, socket.handshake.address ?? null);
  }

  async handleConnection(socket: Socket) {
    try {
      const p = await this.principal(socket);
      socket.data.sessionId = p.sessionId;
      socket.data.userId = p.userId;
      await socket.join([`session:${p.sessionId}`, `user:${p.userId}`]);
      socket.emit('ready', { userId: p.userId });
    } catch (e) {
      socket.emit('auth_error', { code: e instanceof AppError ? e.code : 'UNAUTHENTICATED' });
      socket.disconnect(true);
    }
  }

  /** Re-checks the session on every subscription, then the channel's permission and scope. */
  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { channel?: unknown }): Promise<Ack> {
    let p: Principal;
    try {
      p = await this.principal(socket);
    } catch (e) {
      socket.disconnect(true);
      return { ok: false, code: e instanceof AppError ? e.code : 'UNAUTHENTICATED' };
    }
    const channel = typeof body?.channel === 'string' ? body.channel : '';
    if (!(await this.allowed(p, channel))) return { ok: false, code: 'FORBIDDEN' };
    await socket.join(channel);
    return { ok: true };
  }

  @SubscribeMessage('unsubscribe')
  async leave(@ConnectedSocket() socket: Socket, @MessageBody() body: { channel?: unknown }): Promise<Ack> {
    if (typeof body?.channel === 'string') await socket.leave(body.channel);
    return { ok: true };
  }

  /** Sends to a channel (used by modules when something changes). */
  emit(channel: string, event: string, payload: unknown) {
    this.server?.to(channel).emit(event, payload);
  }

  private async disconnectSessions(sessionIds: string[]) {
    if (!this.server) return;
    for (const id of sessionIds) {
      const room = `session:${id}`;
      this.server.to(room).emit('session_revoked', {});
      this.server.in(room).disconnectSockets(true);
    }
    this.logger.debug(`Disconnected sockets of ${sessionIds.length} revoked session(s)`);
  }
}

/** Channel permissions: the same server-side rules as REST. */
export function authorised(p: Principal, channel: string): boolean {
  const [kind, a, b] = channel.split(':');
  if (kind === 'user') return a !== undefined && UUID.test(a) && a === p.userId && b === undefined;
  if (kind === 'admin' && a === 'rules' && b && /^[A-Z]{2}$/.test(b)) return can(p, 'rules.VIEW', { countryCode: b });
  if (kind === 'admin' && a === 'team' && b === undefined) return can(p, 'team.VIEW');
  return false;
}
