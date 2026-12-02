import { PrismaClient } from "@prisma/client";

import { prepareEnv } from "./_load-env";
import { seedHolidays } from "./seed-holidays";

/**
 * seed — upsert 만, 지우지 않는다. 사용: pnpm db:seed (로컬) · pnpm db:dev:seed (dev, 터널 필요 — 공휴일만 들어간다)
 *
 * 1. 공휴일 (2025 ~ 2027) — 어느 DB 에나
 * 2. 로컬 개발용 사용자 — STAGE 가 없고 DATABASE_URL 이 localhost 일 때만 (가짜 이메일이라 서버 DB 에 넣지 않는다)
 *    - 비밀번호는 저장하지 않는다. 로컬은 LAB_AUTH_MODE=mock 이라 고정 개발 비밀번호(test1234)로 들어간다
 *    - 자체(LOCAL) 계정은 더 이상 만들지 않는다 (adr/0003-auth-lab-only.md). 예전에 넣은 행은 지우지 않는다
 */
const DEV_PASSWORD = "test1234";

const DEV_USERS = [
  { email: "dev-admin@commax.com", name: "개발관리자", role: "ADMIN" },
  { email: "dev-lab1@commax.com", name: "개발연구원일", role: "USER" },
  { email: "dev-lab2@commax.com", name: "개발연구원이", role: "USER" },
] as const;

function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

async function main() {
  await prepareEnv();
  const prisma = new PrismaClient();
  const holidays = await seedHolidays(prisma);
  console.log(`공휴일 ${holidays}건 upsert`);

  // STAGE=dev 는 Bastion 터널이라 주소가 localhost 로 보인다 — STAGE 가 있으면 무조건 서버 DB 로 본다
  if (process.env.STAGE || !isLocalDatabase(process.env.DATABASE_URL)) {
    console.log("로컬 DB 가 아니라 개발용 사용자는 넣지 않았습니다");
  } else {
    for (const u of DEV_USERS) {
      // provider 는 더 이상 쓰지 않는 열이지만 NOT NULL 이라 새 행에는 LAB 을 넣는다
      await prisma.user.upsert({
        where: { email: u.email },
        create: { email: u.email, name: u.name, role: u.role, provider: "LAB" },
        update: { name: u.name, role: u.role },
      });
    }
    console.log(`개발용 사용자 ${DEV_USERS.length}명 upsert (mock 비밀번호 ${DEV_PASSWORD})`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
