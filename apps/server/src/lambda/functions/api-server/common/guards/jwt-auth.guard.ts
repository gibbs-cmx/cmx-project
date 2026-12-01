import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/** JWT 인증 가드 — 토큰 검증 · 비활성 사용자 거절은 JwtStrategy.validate */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {}
