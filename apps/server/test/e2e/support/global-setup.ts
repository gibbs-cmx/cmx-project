import { execFileSync } from "child_process";
import path from "path";

import { prepareE2eEnv } from "./env";

/**
 * E2E 전체 시작 전 1회 — 안전장치 확인 후 전용 DB 에 스키마를 맞춘다
 * (prisma db push — DB 가 없으면 만든다. 데이터 손실이 필요한 변경이면 실패한다)
 */
export default function globalSetup(): void {
  const url = prepareE2eEnv();
  const serverDir = path.resolve(__dirname, "../../..");
  try {
    execFileSync(
      "npx",
      ["prisma", "db", "push", "--skip-generate", "--schema", "prisma/schema.prisma"],
      {
        cwd: serverDir,
        // .env 를 읽더라도 이미 있는 변수는 덮지 않으므로 이 DATABASE_URL 이 쓰인다
        env: { ...process.env, DATABASE_URL: url },
        stdio: "pipe",
      },
    );
  } catch (e) {
    const out = e instanceof Error && "stderr" in e ? String(e.stderr) : String(e);
    throw new Error(
      `[E2E] 스키마 적용 실패 — DB 컨테이너가 떠 있는지 확인하세요 (pnpm db:up)\n${out}`,
    );
  }
}
