import { config } from "dotenv";

import { resolveRuntimeSecrets } from "../src/lambda/functions/api-server/prisma/resolve-runtime-secrets";

/**
 * prisma 헬퍼 스크립트(db-push, seed) 공통 진입점 — lab-system prisma/_load-env.ts 와 같은 방식.
 * - STAGE 없음: .env (로컬 docker DB)
 * - STAGE=dev : .env.dev 를 override 로 로드 → Secrets Manager 의 cmx-project DB 비밀로 DATABASE_URL 을 만든다 (Bastion 터널 필요)
 * 운영(prd)은 없다 — dev 만 받는다.
 */
export async function prepareEnv(): Promise<string> {
  const stage = process.env.STAGE;
  if (!stage) {
    config();
    console.log("[ENV] .env (local)");
  } else {
    if (stage !== "dev") throw new Error(`STAGE 는 dev 만 가능합니다 (입력값: ${stage})`);
    // override: 이미 로드된 .env(로컬 DB)가 남아 엉뚱한 DB 를 건드리지 않게 한다
    config({ path: `.env.${stage}`, override: true });
    console.log(`[ENV] .env.${stage} (override)`);
  }
  await resolveRuntimeSecrets();
  return stage ?? "local";
}
