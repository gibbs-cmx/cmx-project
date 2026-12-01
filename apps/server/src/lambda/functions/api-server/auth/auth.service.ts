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
import { compare } from "bcryptjs";

import { PrismaService } from "../prisma/prisma.service";
import { toUserResponse } from "../user/user.mapper";

import type { JwtPayload } from "./jwt.strategy";
import { LAB_AUTH_CLIENT, LabUnavailableError, type LabAuthClient } from "./lab-auth.client";
import { isLabEmail, normalizeEmail, parseLabDomains } from "./lab-domains";

export const INVALID_CREDENTIALS = "이메일 또는 비밀번호가 올바르지 않습니다";

/**
 * 로그인 — 연동 도메인 이메일은 lab-system 으로 확인(LAB), 그 밖은 자체 계정(LOCAL). adr/0002-auth.md
 * 어느 쪽이든 발급하는 토큰은 cmx-project JWT 다. lab-system 비밀번호 · 토큰은 저장하지 않는다
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger("Auth");
  private readonly labDomains = parseLabDomains(process.env.LAB_AUTH_DOMAINS);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    @Inject(LAB_AUTH_CLIENT) private lab: LabAuthClient,
  ) {}

  async login(rawEmail: string, password: string) {
    const email = normalizeEmail(rawEmail);
    const user = isLabEmail(email, this.labDomains)
      ? await this.loginLab(email, password)
      : await this.loginLocal(email, password);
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
    // 연동 도메인은 LOCAL 계정을 만들 수 없지만, 나중에 도메인을 연동에 더하면 그 도메인의 LOCAL 계정이 남아 있을 수 있다 —
    // 이제 lab-system 이 확인하므로 LAB 으로 바꾸고 자체 비밀번호는 지운다
    const data = { name: result.user.name, provider: "LAB" as const, passwordHash: null };
    return existing
      ? this.prisma.user.update({ where: { id: existing.id }, data })
      : this.prisma.user.create({ data: { email, ...data } });
  }

  private async loginLocal(email: string, password: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive || user.provider !== "LOCAL" || !user.passwordHash) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (!(await compare(password, user.passwordHash))) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    return user;
  }
}
