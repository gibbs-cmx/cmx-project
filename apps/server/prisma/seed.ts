import "dotenv/config";

import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

import { seedHolidays } from "./seed-holidays";

/**
 * seed — upsert 만, 지우지 않는다. 사용: pnpm db:seed
 *
 * 1. 공휴일 (2025 ~ 2027) — 어느 DB 에나
 * 2. 로컬 개발용 사용자 — DATABASE_URL 이 localhost 일 때만 (가짜 이메일, 알려진 비밀번호라 서버 DB 에 넣지 않는다)
 *    - LAB 사용자는 비밀번호가 없다. 로컬은 LAB_AUTH_MODE=mock 이라 고정 개발 비밀번호(test1234)로 들어간다
 *    - LOCAL 사용자 비밀번호도 test1234
 */
const DEV_PASSWORD = "test1234";

const DEV_USERS = [
  { email: "dev-admin@commax.com", name: "개발관리자", provider: "LAB", role: "ADMIN" },
  { email: "dev-lab1@commax.com", name: "개발연구원일", provider: "LAB", role: "USER" },
  { email: "dev-lab2@commax.com", name: "개발연구원이", provider: "LAB", role: "USER" },
  { email: "guest@example.com", name: "외부손님", provider: "LOCAL", role: "USER" },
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
  const prisma = new PrismaClient();
  const holidays = await seedHolidays(prisma);
  console.log(`공휴일 ${holidays}건 upsert`);

  if (!isLocalDatabase(process.env.DATABASE_URL)) {
    console.log("로컬 DB 가 아니라 개발용 사용자는 넣지 않았습니다");
  } else {
    const passwordHash = await hash(DEV_PASSWORD, 10);
    for (const u of DEV_USERS) {
      const data = {
        name: u.name,
        provider: u.provider,
        role: u.role,
        passwordHash: u.provider === "LOCAL" ? passwordHash : null,
      };
      await prisma.user.upsert({
        where: { email: u.email },
        create: { email: u.email, ...data },
        update: data,
      });
    }
    console.log(`개발용 사용자 ${DEV_USERS.length}명 upsert (비밀번호 ${DEV_PASSWORD})`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
