import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, Matches } from "class-validator";

import { DATE_MESSAGE, DATE_PATTERN } from "../common/date";

/** 공휴일 목록 조회 — from · to 는 함께 주거나 함께 생략(전체). 범위 검사는 holiday-range.ts */
export class ListHolidaysQueryDto {
  @ApiPropertyOptional({ example: "2026-01-01", description: "시작일 (포함) — to 와 함께" })
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  from?: string;

  @ApiPropertyOptional({
    example: "2026-12-31",
    description: "종료일 (포함) — from 과 함께, from 부터 최대 5년",
  })
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  to?: string;
}
