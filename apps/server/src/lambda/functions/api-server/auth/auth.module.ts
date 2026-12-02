import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";

import { PrismaService } from "../prisma/prisma.service";

import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtStrategy, requireJwtSecret } from "./jwt.strategy";
import { createLabAuthClient, LAB_AUTH_CLIENT } from "./lab-auth.client";

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      useFactory: () => ({ secret: requireJwtSecret(), signOptions: { expiresIn: "8h" } }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    {
      provide: LAB_AUTH_CLIENT,
      inject: [PrismaService],
      // mock 은 cmx-project users 에 있는 사용자(seed 된 개발 계정)를 lab-system 계정처럼 본다
      useFactory: (prisma: PrismaService) =>
        createLabAuthClient(process.env, async (email) => {
          const row = await prisma.user.findUnique({ where: { email } });
          return row ? { email: row.email, name: row.name } : null;
        }),
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
