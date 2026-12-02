import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import type { AuthUser } from "../common/auth-user";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";

import { LookupUserQueryDto } from "./user.dto";
import { UserService } from "./user.service";

@ApiTags("내 정보")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("users")
export class UserController {
  constructor(private userService: UserService) {}

  @Get("me")
  @ApiOperation({ summary: "내 정보 (role = USER | ADMIN)" })
  getMe(@CurrentUser() user: AuthUser) {
    return this.userService.getById(user.id);
  }

  @Get("lookup")
  @ApiOperation({
    summary: "이메일로 사용자 찾기 (편집자 지정용) — 한 번이라도 로그인한 활성 사용자만, 없으면 404 USER_NOT_FOUND",
  })
  lookup(@Query() query: LookupUserQueryDto) {
    return this.userService.lookupByEmail(query.email);
  }
}
