import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";

import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";

import { ListHolidaysQueryDto } from "./holiday.dto";
import { HolidayService } from "./holiday.service";

@ApiTags("공휴일")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("holidays")
export class HolidayController {
  constructor(private holidayService: HolidayService) {}

  @Get()
  @ApiOperation({
    summary: "공휴일 목록 [{date, name}] — from~to(양 끝 포함, 최대 5년), 생략하면 전체",
  })
  list(@Query() query: ListHolidaysQueryDto) {
    return this.holidayService.list(query);
  }
}
