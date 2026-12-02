import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 정적 파일로 내보내 S3 + CloudFront 로 배포한다 (서버 없이). 주소는 /plans/ 처럼 끝에 / 를 붙인 폴더형
  output: "export",
  trailingSlash: true,
  // 배포 빌드는 별도 폴더로 — 실행 중인 개발 서버(.next)와 섞이지 않게 (apps/server 의 pnpm build:static → apps/web/.static)
  ...(process.env.STATIC_DIST_DIR ? { distDir: process.env.STATIC_DIST_DIR } : {}),
  // 일정 패키지는 빌드 없이 소스(.ts)를 직접 참조한다
  transpilePackages: ["@plan/gantt", "@plan/scheduler"],
};

export default nextConfig;
