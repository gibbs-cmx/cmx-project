/**
 * 연동 도메인 판단 — 순수 함수 (NestJS · Prisma import 금지).
 * 연동 도메인(LAB_AUTH_DOMAINS, 기본 commax.com) 이메일은 lab-system 계정으로만 로그인한다 (adr/0002-auth.md)
 */

export const DEFAULT_LAB_DOMAINS = ["commax.com"];

/** 앞뒤 공백 제거 + 소문자 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** "a,b" → ["a", "b"] (소문자, 빈 값 제거). 비어 있으면 기본값 */
export function parseLabDomains(value: string | undefined): string[] {
  const domains = (value ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return domains.length > 0 ? domains : DEFAULT_LAB_DOMAINS;
}

/** @ 뒤가 연동 도메인과 정확히 같으면 true (하위 도메인은 아님) */
export function isLabEmail(email: string, domains: readonly string[]): boolean {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  if (at < 0) return false;
  return domains.includes(normalized.slice(at + 1));
}
