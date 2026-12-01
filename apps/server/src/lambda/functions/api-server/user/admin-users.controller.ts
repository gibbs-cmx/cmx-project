import { Body, Controller, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import { AdminGuard } from "../common/guards/admin.guard";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";

import { CreateLocalUserDto } from "./admin-users.dto";
import { UserService } from "./user.service";

@ApiTags("관리자 - 사용자")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller("admin/users")
export class AdminUsersController {
  constructor(private userService: UserService) {}

  @Post()
  @ApiOperation({
    summary:
      "외부(LOCAL) 계정 만들기 → {user, tempPassword} (임시 비밀번호는 이 응답에서만 보인다)",
  })
  create(@Body() dto: CreateLocalUserDto) {
    return this.userService.createLocal(dto);
  }
}
