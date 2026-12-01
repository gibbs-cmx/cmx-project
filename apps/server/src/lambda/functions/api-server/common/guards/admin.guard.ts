import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";

import type { AuthUser } from "../auth-user";

/** 관리자(users.role = ADMIN)만 — JwtAuthGuard 뒤에 붙인다 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (user?.role !== "ADMIN") throw new ForbiddenException("관리자만 할 수 있습니다");
    return true;
  }
}
