import { execSync } from "child_process";

import { prepareEnv } from "./_load-env";

/**
 * STAGE 환경의 DB 에 스키마 반영 (prisma db push) — 사용: 터미널 1 `pnpm tunnel:dev:rds` → 터미널 2 `pnpm db:dev:push`.
 * 붙는 DB 는 .env.dev 의 RDS_DB_NAME(cmx_project) 하나뿐이고 계정도 그 DB 전용이다 (docs/3.impl/deploy.md).
 * 데이터를 지우는 옵션(--accept-data-loss · --force-reset)은 받지 않는다 — 지워야 하는 변경이면 prisma 가 멈추고, 사람과 상의한다.
 */
const FORBIDDEN_ARGS = ["--accept-data-loss", "--force-reset"];

async function main() {
  const extraArgs = process.argv.slice(2);
  const bad = extraArgs.filter((a) => FORBIDDEN_ARGS.includes(a));
  if (bad.length > 0)
    throw new Error(`${bad.join(", ")} 는 쓰지 않는다 (DB 데이터 삭제 · 초기화 금지)`);
  const stage = await prepareEnv();
  const cmd = `npx prisma db push${extraArgs.length ? ` ${extraArgs.join(" ")}` : ""}`;
  console.log(`[DB Push:${stage}] ${cmd}`);
  execSync(cmd, { stdio: "inherit", env: process.env });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
