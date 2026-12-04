import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { forbidden, unauthorized } from '../common/errors';
import { ALLOW_PENDING_LEGAL, IS_PUBLIC, REQUIRED_PERMISSION } from './decorators';
import { assertCan, type Principal } from './principal';
import { SessionService } from './session.service';

export interface AuthedRequest extends Request {
  principal: Principal;
}

export function bearer(req: Request): string | null {
  const h = req.headers.authorization ?? '';
  return h.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() || null : null;
}

/**
 * Global guard (§2A.2): every route needs a valid session unless marked
 * @Public(); @RequirePermission routes also need that staff permission in some
 * scope (handlers check the record's own scope). Hiding a button protects nothing.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true; // WebSocket auth happens in the gateway handshake
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = bearer(req);
    if (!token) throw unauthorized();
    const principal = await this.sessions.authenticate(token, req.ip ?? null);
    req.principal = principal;
    if (principal.legalPending.length > 0 && !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_LEGAL, targets)) {
      throw forbidden('LEGAL_ACCEPTANCE_REQUIRED', { pending: principal.legalPending });
    }
    const permission = this.reflector.getAllAndOverride<string | undefined>(REQUIRED_PERMISSION, targets);
    if (permission) assertCan(principal, permission);
    return true;
  }
}
