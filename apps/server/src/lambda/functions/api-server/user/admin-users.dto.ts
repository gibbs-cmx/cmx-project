import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class CreateLocalUserDto {
  @ApiProperty({
    example: "guest@example.com",
    description: "연동 도메인(commax.com) 이메일은 안 됨",
  })
  @IsEmail({}, { message: "이메일 형식이 올바르지 않습니다" })
  email: string;

  @ApiProperty({ example: "외부손님" })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name: string;

  @ApiPropertyOptional({ enum: ["USER", "ADMIN"], default: "USER" })
  @IsOptional()
  @IsIn(["USER", "ADMIN"])
  role?: "USER" | "ADMIN";
}
