import { startApp, type E2eContext } from "./app";
import type { Seeded, UserKey } from "./seed";

export interface Suite {
  ctx: E2eContext;
  /** 이번 테스트의 시드 결과 (beforeEach 마다 새로) */
  s: Seeded;
  /** 시드 사용자 토큰 */
  token(user: UserKey): string;
}

/**
 * 테스트 파일 공통 — 앱은 파일당 한 번, DB 는 테스트마다 리셋 + 시드 (순서 의존 없음)
 */
export function setupSuite(): Suite {
  const suite = {
    token(user: UserKey) {
      return suite.ctx.tokenFor(suite.s.users[user]);
    },
  } as Suite;
  beforeAll(async () => {
    suite.ctx = await startApp();
  });
  beforeEach(async () => {
    suite.s = await suite.ctx.reset();
  });
  afterAll(async () => {
    await suite.ctx?.close();
  });
  return suite;
}
