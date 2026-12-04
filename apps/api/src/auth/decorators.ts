import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Principal } from './principal';

export const IS_PUBLIC = 'yetari:public';
export const REQUIRED_PERMISSION = 'yetari:permission';
export const ALLOW_PENDING_LEGAL = 'yetari:allowPendingLegal';

/** No sign-in needed (health, public config, sign-in itself). Everything else requires a session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Staff permission needed in at least one scope (§16.25). Handlers then check
 * the record's own scope with `assertCan(principal, permission, target)`.
 */
export const RequirePermission = (permission: string) => SetMetadata(REQUIRED_PERMISSION, permission);

/** Reachable before accepting a new version of the terms (profile, legal, sign-out). */
export const AllowPendingLegal = () => SetMetadata(ALLOW_PENDING_LEGAL, true);

export const CurrentPrincipal = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  const req = ctx.switchToHttp().getRequest<{ principal: Principal }>();
  return req.principal;
});
