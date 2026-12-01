import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { hash } from "bcryptjs";
import { randomBytes } from "crypto";

import { isLabEmail, normalizeEmail, parseLabDomains } from "../auth/lab-domains";
import { PrismaService } from "../prisma/prisma.service";

import type { CreateLocalUserDto } from "./admin-users.dto";
import { toUserResponse } from "./user.mapper";

/** 임시 비밀번호 — 12자, 영문 대소문자/숫자/-_ */
function generateTempPassword(): string {
  return randomBytes(9).toString("base64url");
}

@Injectable()
export class UserService {
  private readonly labDomains = parseLabDomains(process.env.LAB_AUTH_DOMAINS);

  constructor(private prisma: PrismaService) {}

  async getById(id: number) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException("사용자를 찾을 수 없습니다");
    return toUserResponse(user);
  }

  /**
   * 외부(LOCAL) 계정 — 임시 비밀번호를 응답으로 1회만 돌려준다.
   * 연동 도메인 이메일은 lab-system 계정으로만 로그인하므로 만들 수 없다. 같은 이메일이 있으면 409 (예외 필터 P2002)
   */
  async createLocal(dto: CreateLocalUserDto) {
    const email = normalizeEmail(dto.email);
    if (isLabEmail(email, this.labDomains)) {
      throw new BadRequestException({
        code: "LAB_DOMAIN_EMAIL",
        message: "연구소 업무 시스템(lab-system) 계정 도메인은 외부 계정으로 만들 수 없습니다",
      });
    }
    const tempPassword = generateTempPassword();
    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        provider: "LOCAL",
        role: dto.role ?? "USER",
        passwordHash: await hash(tempPassword, 10),
      },
    });
    return { user: toUserResponse(user), tempPassword };
  }
}
