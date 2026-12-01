import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

/**
 * API 레벨 E2E — 실제 AppModule 을 띄워 HTTP 로 호출한다 (전용 로컬 DB …_e2e 에서만).
 * 단위 테스트(vitest.config.mts, src/**\/*.spec.ts)와 분리.
 * SWC: esbuild 는 데코레이터 타입 메타데이터를 만들지 않아 Nest DI · ValidationPipe 변환이 실제와 달라진다
 */
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: "es6" },
      jsc: {
        target: "es2021",
        parser: { syntax: "typescript", decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    globals: true,
    environment: "node",
    include: ["test/e2e/**/*.e2e.ts"],
    globalSetup: ["test/e2e/support/global-setup.ts"],
    setupFiles: ["test/e2e/support/setup-file.ts"],
    // DB 하나를 공유하므로 파일은 순차 실행
    fileParallelism: false,
    pool: "forks",
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
