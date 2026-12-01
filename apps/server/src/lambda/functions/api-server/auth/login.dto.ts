import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsString, MaxLength } from "class-validator";

export class LoginDto {
  @ApiProperty({ example: "dev-lab1@commax.com" })
  @IsEmail({}, { message: "이메일 형식이 올바르지 않습니다" })
  email: string;

  @ApiProperty({ example: "test1234" })
  @IsString()
  @MaxLength(200)
  password: string;
}
