import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient, type User } from "@prisma/client";

import { AppModule } from "../../../src/lambda/functions/api-server/app.module";
import { AuthService } from "../../../src/lambda/functions/api-server/auth/auth.service";
import { configureApp } from "../../../src/lambda/functions/api-server/configure-app";
import { resolveRuntimeSecrets } from "../../../src/lambda/functions/api-server/prisma/resolve-runtime-secrets";

import { assertE2eDatabaseUrl, prepareE2eEnv } from "./env";
import { createClient, type ApiClient } from "./http";
import { resetAndSeed, type Seeded } from "./seed";

export interface E2eContext {
  app: INestApplication;
  /** 시드 · 검증용 (앱과 별도 연결) */
  prisma: PrismaClient;
  api: ApiClient;
  /** 로그인 응답과 같은 토큰 (AuthService.signToken) — 로그인 자체를 시험하지 않을 때 */
  tokenFor(user: User): string;
  reset(): Promise<Seeded>;
  close(): Promise<void>;
}

/**
 * 실제 앱(AppModule + configureApp)을 main.ts 와 같은 순서로 띄운다.
 * resolveRuntimeSecrets 는 E2E 환경(DATABASE_URL · JWT_SECRET 있음)에서 아무것도 하지 않아야 한다.
 */
export async function startApp(): Promise<E2eContext> {
  const url = prepareE2eEnv();
  await resolveRuntimeSecrets();
  if (process.env.DATABASE_URL !== url) {
    throw new Error("[E2E 안전장치] resolveRuntimeSecrets 가 DATABASE_URL 을 바꿨습니다");
  }
  assertE2eDatabaseUrl(process.env.DATABASE_URL);

  // 4xx 도 interceptor 가 ERROR 로 남겨 시끄럽다 — E2E_LOG=1 일 때만 출력
  const app = await NestFactory.create(AppModule, {
    logger: process.env.E2E_LOG ? ["error", "warn"] : false,
  });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const port = typeof address === "object" && address ? address.port : 0;

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const auth = app.get(AuthService);

  return {
    app,
    prisma,
    api: createClient(`http://127.0.0.1:${port}/api/v1`),
    tokenFor: (user) => auth.signToken(user),
    reset: () => resetAndSeed(prisma),
    close: async () => {
      await prisma.$disconnect();
      await app.close();
    },
  };
}
