import type { AuthProvider, UserRole } from "@prisma/client";

/** JWT 검증 뒤 req.user 에 실리는 사용자 — 역할 · 로그인 방식은 요청마다 DB 의 지금 값 */
export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  provider: AuthProvider;
}
