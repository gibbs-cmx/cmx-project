import type { PrismaClient, User } from "@prisma/client";

import { assertE2eDatabaseUrl } from "./env";

/** 모든 테이블 (schema.prisma 의 @@map) */
const TABLES = [
  "users",
  "gantt_plans",
  "gantt_tasks",
  "gantt_dependencies",
  "gantt_members",
  "holidays",
];

/** E2E DB 비우기 — 안전장치를 다시 확인한 뒤에만 */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  assertE2eDatabaseUrl(process.env.DATABASE_URL);
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  if (!db.endsWith("_e2e")) throw new Error(`[E2E 안전장치] 연결된 DB 가 ${db} 입니다`);
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`,
  );
}

interface UserSeed {
  email: string;
  name: string;
  role?: "USER" | "ADMIN";
  isActive?: boolean;
}

/** 가짜 이메일만 — 모두 lab-system 계정으로 로그인한 사용자 */
const USER_SEEDS = {
  admin: { email: "e2e-admin@commax.com", name: "관리자", role: "ADMIN" },
  member1: { email: "e2e-member1@commax.com", name: "김구성" },
  member2: { email: "e2e-member2@commax.com", name: "박구성" },
  member3: { email: "e2e-member3@commax.com", name: "이구성" },
  inactive: { email: "e2e-inactive@commax.com", name: "퇴사자", isActive: false },
} satisfies Record<string, UserSeed>;

export type UserKey = keyof typeof USER_SEEDS;

export interface Seeded {
  users: Record<UserKey, User>;
}

/** 리셋 + 기본 시드 (사용자만 — 공휴일은 테스트마다 비어 있다) */
export async function resetAndSeed(prisma: PrismaClient): Promise<Seeded> {
  await truncateAll(prisma);
  const entries = Object.entries(USER_SEEDS) as [UserKey, UserSeed][];
  // 키 순서대로 id 1, 2, … — admin = 1
  // provider 는 더 이상 쓰지 않는 열 (NOT NULL 이라 LAB)
  await prisma.user.createMany({ data: entries.map(([, u]) => ({ ...u, provider: "LAB" })) });
  const rows = await prisma.user.findMany();
  const users = Object.fromEntries(
    entries.map(([key, u]) => [key, rows.find((r) => r.email === u.email)]),
  ) as Seeded["users"];
  return { users };
}
