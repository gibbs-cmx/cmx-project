import { Injectable, NotFoundException } from "@nestjs/common";

import { normalizeEmail } from "../auth/email";
import { PrismaService } from "../prisma/prisma.service";

import { toUserResponse } from "./user.mapper";

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}

  async getById(id: number) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException("사용자를 찾을 수 없습니다");
    return toUserResponse(user);
  }

  /**
   * 이메일로 찾기 — 편집자 지정용. 사용자 표는 로그인할 때 생기므로(자체 계정 없음, adr/0003)
   * COMMAX Project 에 한 번도 로그인하지 않은 lab-system 계정은 아직 없다 → 404 USER_NOT_FOUND. 비활성도 404
   */
  async lookupByEmail(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
    if (!user || !user.isActive) {
      throw new NotFoundException({
        code: "USER_NOT_FOUND",
        message:
          "COMMAX Project 에 로그인한 적이 없는 계정입니다. 그 사람이 연구소 계정으로 한 번 로그인하면 추가할 수 있어요",
      });
    }
    return { id: user.id, email: user.email, name: user.name };
  }
}
