import { SecretsManager } from "@aws-sdk/client-secrets-manager";

const REGION = process.env.AWS_REGION || "ap-northeast-2";

/**
 * NestFactory.create() 전에 호출 — 앱이 쓰는 비밀 값(DATABASE_URL, JWT_SECRET)을 환경변수로 채운다.
 *
 * - 로컬 docker DB: .env 에 DATABASE_URL / JWT_SECRET 이 있으면 아무것도 하지 않음
 * - Lambda: RDS_SECRET_ARN + RDS_ENDPOINT, JWT_SECRET_ARN 으로 Secrets Manager 조회
 *
 * lab-system 의 같은 함수에서 로컬 → 서버 DB 터널 경로(IS_LOCAL · STAGE)는 뺐다 — cmx-project 은 아직 서버 DB 가 없다 (Phase E)
 */
export async function resolveRuntimeSecrets(): Promise<void> {
  const needDb = !process.env.DATABASE_URL;
  const needJwt = !process.env.JWT_SECRET;
  if (!needDb && !needJwt) return;

  const sm = new SecretsManager({ region: REGION });

  if (needDb) {
    const secretArn = process.env.RDS_SECRET_ARN;
    const endpoint = process.env.RDS_ENDPOINT;
    if (!secretArn || !endpoint) {
      throw new Error("DATABASE_URL 또는 RDS_SECRET_ARN + RDS_ENDPOINT 가 필요합니다");
    }
    const res = await sm.getSecretValue({ SecretId: secretArn });
    const secret = JSON.parse(res.SecretString || "{}") as {
      username: string;
      password: string;
      port?: number;
    };
    const port = String(secret.port || 5432);
    const dbName = process.env.RDS_DB_NAME || "cmx_project";
    // Lambda 는 동시 실행마다 인스턴스가 따로 뜨므로 인스턴스당 연결 1개로 제한
    process.env.DATABASE_URL = `postgresql://${encodeUserInfo(secret.username)}:${encodeUserInfo(secret.password)}@${endpoint}:${port}/${dbName}?connection_limit=1`;
  }

  if (needJwt) {
    const jwtArn = process.env.JWT_SECRET_ARN;
    if (!jwtArn) throw new Error("JWT_SECRET 또는 JWT_SECRET_ARN 이 필요합니다");
    const res = await sm.getSecretValue({ SecretId: jwtArn });
    if (!res.SecretString) throw new Error("JWT 시크릿 값이 비어 있습니다");
    process.env.JWT_SECRET = res.SecretString;
  }
}

/** URL user-info 용 인코딩 — unreserved([A-Za-z0-9-_.~]) 외 모든 문자를 percent-encode */
export function encodeUserInfo(value: string): string {
  return [...Buffer.from(value, "utf8")]
    .map((b) => {
      const c = String.fromCharCode(b);
      return /[A-Za-z0-9\-_.~]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    })
    .join("");
}
