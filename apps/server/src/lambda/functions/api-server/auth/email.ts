/**
 * 이메일 정규화 — 순수 함수 (NestJS · Prisma import 금지).
 * 로그인 식별자 · users.email 은 이 값으로 맞춘다
 */

/** 앞뒤 공백 제거 + 소문자 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
