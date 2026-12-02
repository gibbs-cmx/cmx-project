import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class LookupUserQueryDto {
  @ApiProperty({ example: "someone@commax.com", description: "lab-system 계정 이메일 (대소문자 · 앞뒤 공백 무시)" })
  @IsString()
  @MinLength(3)
  @MaxLength(254)
  email: string;
}
