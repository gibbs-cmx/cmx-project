import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

import { DATE_MESSAGE, DATE_PATTERN } from "../common/date";

export class CreateGanttPlanDto {
  @ApiProperty({ example: "CDP-1004KR 개발 일정" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiProperty({
    example: "2026-11-16",
    description: "일정 시작일 (비근무일이면 계산에서 그 뒤 첫 근무일)",
  })
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  startDate: string;
}

export class UpdateGanttPlanDto {
  @ApiPropertyOptional({ example: "CDP-1004KR 개발 일정" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: "2026-11-16", description: "바뀌면 전체 재계산 + version+1" })
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  startDate?: string;
}

export class DuplicateGanttPlanDto {
  @ApiPropertyOptional({ example: "CDP-1004KR 개발 일정 (사본)", description: "없으면 '원래 이름 (사본)'" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;
}

export class SetGanttMembersDto {
  @ApiProperty({ example: [2, 3], description: "편집자 user id 전체 (교체)" })
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  userIds: number[];
}

/**
 * command 묶음 — commands 의 모양 검사는 @plan/gantt 의 검사 함수가 한다 (화면과 같은 코드).
 * 여기서는 배열인지 · 개수 상한만
 */
export class GanttCommandsDto {
  @ApiProperty({ example: 0, description: "화면이 알고 있는 일정 version — 서버와 다르면 409" })
  @IsInt()
  baseVersion: number;

  @ApiProperty({
    type: "array",
    items: { type: "object" },
    description: "GanttCommand[] (최대 500)",
  })
  @IsArray()
  @ArrayMaxSize(500)
  // 전역 ValidationPipe 의 암시적 변환이 배열 안 객체를 바꾸지 않게 받은 값 그대로
  @Transform(({ obj }: { obj: { commands?: unknown } }) => obj.commands)
  commands: unknown[];
}
