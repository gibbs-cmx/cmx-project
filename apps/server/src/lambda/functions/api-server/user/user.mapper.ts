import type { User } from "@prisma/client";

/** API 응답용 사용자 — passwordHash · provider(더 이상 쓰지 않는 열) 제외 */
export function toUserResponse(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
  };
}

export type UserResponse = ReturnType<typeof toUserResponse>;
