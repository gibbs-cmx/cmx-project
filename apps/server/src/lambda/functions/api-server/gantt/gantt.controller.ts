import { Body, Controller, Get, Param, ParseIntPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import type { AuthUser } from "../common/auth-user";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";

import {
  CreateGanttPlanDto,
  DuplicateGanttPlanDto,
  GanttCommandsDto,
  SetGanttMembersDto,
  UpdateGanttPlanDto,
} from "./gantt.dto";
import { GanttService } from "./gantt.service";

/**
 * 일정 — 열람 · 편집 권한은 일정마다 서비스가 계산한다 (gantt-access.ts, 임시 기본값)
 */
@ApiTags("일정")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("plans")
export class GanttController {
  constructor(private ganttService: GanttService) {}

  @Get()
  @ApiOperation({ summary: "일정 목록 (삭제된 것 제외)" })
  list(@CurrentUser() user: AuthUser) {
    return this.ganttService.list(user);
  }

  @Post()
  @ApiOperation({ summary: "일정 만들기 — 만든 사람이 소유자" })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateGanttPlanDto) {
    return this.ganttService.create(user, dto);
  }

  @Get(":planId")
  @ApiOperation({ summary: "일정 문서 전체 — 작업 · 의존성 · 공휴일 · 편집자 · canEdit · version" })
  get(@CurrentUser() user: AuthUser, @Param("planId", ParseIntPipe) planId: number) {
    return this.ganttService.get(user, planId);
  }

  @Post(":planId/update")
  @ApiOperation({ summary: "이름 · 시작일 수정 — 시작일이 바뀌면 전체 재계산 + version+1" })
  update(
    @CurrentUser() user: AuthUser,
    @Param("planId", ParseIntPipe) planId: number,
    @Body() dto: UpdateGanttPlanDto,
  ) {
    return this.ganttService.update(user, planId, dto);
  }

  @Post(":planId/delete")
  @ApiOperation({ summary: "삭제 (표시만) — 소유자 · 관리자" })
  remove(@CurrentUser() user: AuthUser, @Param("planId", ParseIntPipe) planId: number) {
    return this.ganttService.remove(user, planId);
  }

  @Post(":planId/duplicate")
  @ApiOperation({ summary: "복제 — 작업 · 의존성을 그대로 새 일정으로 (만든 사람이 소유자)" })
  duplicate(
    @CurrentUser() user: AuthUser,
    @Param("planId", ParseIntPipe) planId: number,
    @Body() dto: DuplicateGanttPlanDto,
  ) {
    return this.ganttService.duplicate(user, planId, dto);
  }

  @Post(":planId/members")
  @ApiOperation({ summary: "편집자 전체 교체 — 소유자 · 관리자" })
  setMembers(
    @CurrentUser() user: AuthUser,
    @Param("planId", ParseIntPipe) planId: number,
    @Body() dto: SetGanttMembersDto,
  ) {
    return this.ganttService.setMembers(user, planId, dto);
  }

  @Post(":planId/commands")
  @ApiOperation({
    summary: "작업 · 의존성 편집 command 묶음 — baseVersion 이 다르면 409, 규칙 위반 400",
  })
  commands(
    @CurrentUser() user: AuthUser,
    @Param("planId", ParseIntPipe) planId: number,
    @Body() dto: GanttCommandsDto,
  ) {
    return this.ganttService.applyCommands(user, planId, dto);
  }
}
