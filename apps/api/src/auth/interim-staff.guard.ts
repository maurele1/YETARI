import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { ServerEnv } from '@yetari/config';
import { SERVER_ENV } from '../infra/tokens';
import type { Actor } from '../rules/rules.service';

export interface StaffRequest extends Request {
  actor: Actor;
}

const ACTOR_ID = /^[a-zA-Z0-9._@-]{2,64}$/;

/**
 * INTERIM admin guard until step 1.3 (staff login, roles, 2FA, §16.25).
 *
 * - Requires `Authorization: Bearer <ADMIN_DEV_TOKEN>` and an `X-Actor-Id`
 *   header naming the staff member (recorded in the audit log; the second
 *   approver must use a different id).
 * - Refuses every request when ADMIN_DEV_TOKEN is unset, and always in
 *   staging/production, so it can never protect a real deployment.
 */
@Injectable()
export class InterimStaffGuard implements CanActivate {
  constructor(@Inject(SERVER_ENV) private readonly env: ServerEnv) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<StaffRequest>();
    if (this.env.APP_ENV !== 'development') {
      throw new ForbiddenException('Admin endpoints require staff sign-in (step 1.3)');
    }
    const expected = this.env.ADMIN_DEV_TOKEN;
    if (!expected) throw new UnauthorizedException('Admin access is not configured');
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const a = Buffer.from(token);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    const actorId = String(req.headers['x-actor-id'] ?? '');
    if (!ACTOR_ID.test(actorId)) throw new UnauthorizedException('X-Actor-Id header required');
    req.actor = { id: actorId, ip: req.ip ?? null };
    return true;
  }
}
