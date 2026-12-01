import type { User } from "@prisma/client";

/** API 응답용 사용자 — passwordHash 제외 */
export function toUserResponse(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    provider: user.provider,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
  };
}

export type UserResponse = ReturnType<typeof toUserResponse>;
