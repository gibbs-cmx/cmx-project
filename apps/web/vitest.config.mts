import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/** 순수 로직 단위 테스트 (화면 렌더링 없음) — src/**\/*.spec.ts */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts"],
  },
});
