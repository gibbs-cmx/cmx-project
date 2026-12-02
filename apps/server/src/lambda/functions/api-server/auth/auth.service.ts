import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { User } from "@prisma/client";

import { PrismaService } from "../prisma/prisma.service";
import { toUserResponse } from "../user/user.mapper";

import type { JwtPayload } from "./jwt.strategy";
import { LAB_AUTH_CLIENT, LabUnavailableError, type LabAuthClient } from "./lab-auth.client";
import { normalizeEmail } from "./email";

export const INVALID_CREDENTIALS = "이메일 또는 비밀번호가 올바르지 않습니다";

/**
 * 로그인 — 모든 이메일을 lab-system 로그인 API 로 확인한다 (자체 계정 없음, adr/0003-auth-lab-only.md).
 * 확인되면 cmx-project users 에 upsert 하고 cmx-project JWT 를 준다. lab-system 비밀번호 · 토큰은 저장하지 않는다
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger("Auth");

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    @Inject(LAB_AUTH_CLIENT) private lab: LabAuthClient,
  ) {}

  async login(rawEmail: string, password: string) {
    const email = normalizeEmail(rawEmail);
    const user = await this.loginLab(email, password);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return { accessToken: this.signToken(updated), user: toUserResponse(updated) };
  }

  /** cmx-project JWT (8시간) — 역할 · 사용 여부는 요청마다 DB 에서 다시 읽는다 (JwtStrategy) */
  signToken(user: User): string {
    const payload: JwtPayload = { sub: user.id, email: user.email, name: user.name };
    return this.jwtService.sign(payload);
  }

  private async loginLab(email: string, password: string): Promise<User> {
    let result;
    try {
      result = await this.lab.verify(email, password);
    } catch (e) {
      if (!(e instanceof LabUnavailableError)) throw e;
      this.logger.error(e.message);
      throw new ServiceUnavailableException({
        code: "LAB_AUTH_UNAVAILABLE",
        message:
          "연구소 업무 시스템(lab-system) 로그인 서버에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요",
      });
    }
    if (result.kind === "invalid") {
      throw new UnauthorizedException(result.message ?? INVALID_CREDENTIALS);
    }
    if (result.kind === "password-change-required") {
      throw new ForbiddenException({
        code: "LAB_PASSWORD_CHANGE_REQUIRED",
        message: "연구소 업무 시스템(lab-system)에서 임시 비밀번호를 먼저 바꾼 뒤 로그인해 주세요",
      });
    }

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing && !existing.isActive) throw new UnauthorizedException(INVALID_CREDENTIALS);
    // 이름만 lab-system 값으로 갱신 — 역할 · 사용 여부는 cmx-project 값 유지.
    // provider 는 더 이상 쓰지 않는 열이지만 NOT NULL 이라 새 행에는 LAB 을 넣는다 (password_hash 는 건드리지 않는다)
    return existing
      ? this.prisma.user.update({ where: { id: existing.id }, data: { name: result.user.name } })
      : this.prisma.user.create({ data: { email, name: result.user.name, provider: "LAB" } });
  }
}
