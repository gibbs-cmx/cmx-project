/**
 * E2E 환경 준비 + 안전장치.
 *
 * E2E 는 전용 로컬 DB(…_e2e) 에서만 돈다. 배포된 DB · lab-system API 에 닿는 일이 없도록
 * - DATABASE_URL 의 호스트가 localhost/127.0.0.1 이 아니거나 DB 이름이 `_e2e` 로 끝나지 않으면 즉시 실패
 * - .env 를 읽지 않고, Secrets Manager · lab-system 으로 빠지는 변수를 모두 지운다
 * - lab-system 로그인 주소는 로컬 가짜(E2E_LAB_AUTH_URL, 테스트가 띄운 것)만. 없으면 닿지 않는 주소(→ 503)
 */

export const DEFAULT_E2E_DATABASE_URL = "postgresql://plan:plan1234@localhost:5466/cmx_project_e2e";
export const E2E_JWT_SECRET = "e2e-jwt-secret-not-for-production";
/** 아무도 듣지 않는 포트 (discard) — lab-system 가짜를 띄우지 않은 테스트에서 LAB 로그인은 503 */
const UNREACHABLE_LAB_URL = "http://127.0.0.1:9/api/v1";

/** Secrets Manager · lab-system 으로 빠지는 경로를 여는 변수 */
const DANGEROUS_ENV = [
  // STAGE 가 있으면 resolveRuntimeSecrets 가 DATABASE_URL 을 무시하고 dev DB(터널)로 다시 만든다
  "STAGE",
  "IS_LOCAL",
  "RDS_SECRET_ARN",
  "RDS_ENDPOINT",
  "RDS_DB_NAME",
  "JWT_SECRET_ARN",
  "LAB_AUTH_URL",
  "LAB_AUTH_MODE",
] as const;

function isLocalHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1";
}

/** URL 이 E2E 전용 로컬 DB 인지 확인 — 아니면 throw */
export function assertE2eDatabaseUrl(url: string | undefined): string {
  if (!url) throw new Error("[E2E 안전장치] DATABASE_URL 이 비어 있습니다");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("[E2E 안전장치] DATABASE_URL 형식이 올바르지 않습니다");
  }
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!isLocalHost(parsed.hostname)) {
    throw new Error(`[E2E 안전장치] 로컬 DB 만 허용합니다 (host=${parsed.hostname})`);
  }
  if (!dbName.endsWith("_e2e")) {
    throw new Error(`[E2E 안전장치] DB 이름이 _e2e 로 끝나야 합니다 (db=${dbName})`);
  }
  return url;
}

/** lab-system 주소가 로컬인지 확인 — 배포된 lab-system 을 부르지 않게 */
export function assertLocalLabUrl(url: string): string {
  if (!isLocalHost(new URL(url).hostname)) {
    throw new Error(`[E2E 안전장치] lab-system 주소는 로컬 가짜만 허용합니다 (${url})`);
  }
  return url;
}

/** 프로세스 환경을 E2E 용으로 맞춘다 — 앱·Prisma 를 만들기 전에 호출 */
export function prepareE2eEnv(): string {
  for (const key of DANGEROUS_ENV) delete process.env[key];
  const url = assertE2eDatabaseUrl(process.env.E2E_DATABASE_URL ?? DEFAULT_E2E_DATABASE_URL);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = E2E_JWT_SECRET;
  process.env.CORS_ORIGINS = "http://localhost:3200";
  process.env.NODE_ENV = "test";
  process.env.LAB_AUTH_MODE = "http";
  process.env.LAB_AUTH_URL = assertLocalLabUrl(process.env.E2E_LAB_AUTH_URL ?? UNREACHABLE_LAB_URL);
  return url;
}
