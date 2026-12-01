import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";

import type { AuthUser } from "../common/auth-user";
import { PrismaService } from "../prisma/prisma.service";

export interface JwtPayload {
  sub: number;
  email: string;
  name: string;
}

export function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET 환경변수가 설정되지 않았습니다");
  return secret;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireJwtSecret(),
    });
  }

  /**
   * 토큰이 유효해도 비활성(is_active=false) · 없는 사용자면 401 — 이미 발급된 토큰으로 계속 쓰지 못하게.
   * 역할 · 로그인 방식은 토큰 값이 아니라 지금 DB 값 (요청마다 사용자 한 줄 조회)
   */
  async validate(payload: JwtPayload): Promise<AuthUser> {
    const row = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!row?.isActive) throw new UnauthorizedException("사용할 수 없는 계정입니다");
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      provider: row.provider,
    };
  }
}
