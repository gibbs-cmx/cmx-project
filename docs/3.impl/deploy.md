# dev 배포 — project.commax.biz

cmx-project 를 `https://project.commax.biz`(화면) · `https://project-api.commax.biz/api/v1`(API)로 띄우는 방법.
CDK 코드는 `apps/server/{bin,lib}`, 설정은 `apps/server/cdk.json` 의 `context.env.dev`. 구조는 lab-system 과 같다.

> 상태: **코드만 준비됐다 (2026-12-01). 한 번도 배포하지 않았다.** DB 를 lab-system RDS 안에 따로 두는 방식은 제안 단계다 (PLAN.md 3장 4번).

## 1. 구성

```
브라우저 ─ https://project.commax.biz ──▶ CloudFront ─▶ S3 (apps/web/.static)          [cmx-project-dev-web]
        └ https://project-api.commax.biz ─▶ API Gateway ─▶ Lambda (NestJS, Node.js 24)  [cmx-project-dev-api]
                                                           │  lab-system VPC 의 앱 서브넷
                                                           ├─▶ lab-system dev RDS · DB cmx_project (전용 계정)
                                                           ├─▶ Secrets Manager (NAT 경유)
                                                           └─▶ https://lab-api.commax.biz/api/v1 (로그인 확인, NAT 경유)
```

| 스택                  | 만드는 것                                                                                                            | 배포                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `cmx-project-dev-api` | Lambda · API Gateway(REST 프록시) · Lambda 보안 그룹(나가기만) · JWT 서명 키 비밀 · `project-api` 인증서(서울) · DNS | `pnpm deploy:dev:api` |
| `cmx-project-dev-web` | 비공개 S3 · CloudFront · 폴더 주소 → index.html 함수 · DNS(`project` A/AAAA)                                         | `pnpm deploy:dev:web` |

**만들지 않고 lab-system 것을 참조만 하는 것** — lab-system 스택은 이 레포에서 배포 · 변경하지 않는다.

| 자원                             | 어떻게 찾나                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| VPC · 앱 서브넷 2개              | SSM `/lab-system/dev/VPC_ID` · `APP_SUBNET_ID_1` · `APP_SUBNET_ID_2` (배포 때 해석) |
| RDS 주소                         | SSM `/lab-system/dev/RDS_ENDPOINT`                                                  |
| Bastion (터널)                   | SSM `/lab-system/dev/BASTION_INSTANCE_ID` (`scripts/tunnel-rds.sh`)                 |
| `*.commax.biz` 와일드카드 인증서 | ARN 을 `cdk.json` 의 `cloudfrontCertificateArn` 에 사람이 채운다 (us-east-1)        |
| `commax.biz` 호스팅 영역         | `HostedZone.fromLookup` (합성 때 조회 — 자격 증명 필요)                             |

### Lambda 가 RDS 에 닿는 이유 (lab-system 보안 그룹을 바꾸지 않는다)

- lab-system RDS 보안 그룹은 **앱 서브넷 CIDR 의 5432** 를 허용한다 — 보안 그룹 id 가 아니라 서브넷 주소 범위 기준
  (lab-system `apps/server/lib/stateful/rds-stack.ts` 41~47행).
- Database 서브넷 NACL 은 VPC CIDR 의 5432 를 허용한다 (lab-system `lib/stateful/vpc-stack.ts` 55~68행).
- 앱 서브넷은 NAT 로 밖에 나간다 (같은 파일 35~41행) → Secrets Manager · lab-system 로그인 API 에 닿는다.
- 그래서 cmx-project Lambda 를 **같은 앱 서브넷**에 두면 규칙을 더하지 않아도 닿는다. lab-system 의 Lambda 도 같은 방식이다
  (lab-system `lib/apigateway-stack.ts` 34~41 · 72~73행).

### 앱이 읽는 값

| 환경변수                         | 값                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| `RDS_SECRET_ARN`                 | `cmx-project/dev/db` (사람이 만든 비밀 — 이름으로 읽는다)                               |
| `RDS_ENDPOINT` · `RDS_DB_NAME`   | SSM 의 lab-system RDS 주소 · `cmx_project`                                              |
| `JWT_SECRET_ARN`                 | 스택이 만든 `cmx-project/dev/jwt-secret`                                                |
| `LAB_AUTH_MODE` · `LAB_AUTH_URL` | `http` · `https://lab-api.commax.biz/api/v1` (mock 은 Lambda 에서 앱이 시작하지 않는다) |
| `CORS_ORIGINS`                   | `https://project.commax.biz`                                                            |

비밀 값은 환경변수에 평문으로 넣지 않는다 — 콜드 스타트 때 `resolve-runtime-secrets.ts` 가 Secrets Manager 에서 읽어 `DATABASE_URL`(`connection_limit=1`) · `JWT_SECRET` 을 만든다.
화면 빌드의 `NEXT_PUBLIC_API_URL` 은 `https://project-api.commax.biz`(오리진 — `/api/v1` 은 화면이 붙인다).

## 2. 처음 한 번 — 사람이 할 일 (순서대로)

에이전트는 이 장의 명령을 돌리지 않는다. `<…>` 는 채워 넣을 자리다. 계정 ID · 비밀번호는 문서 · git · 대화에 남기지 않는다.

### 2-0. 준비

- AWS CLI 프로필 `aws-cmx-dev`(lab-system 과 같은 계정), Session Manager 플러그인 (`brew install --cask session-manager-plugin`), `psql`
- CDK bootstrap: lab-system 이 이미 같은 계정 · `ap-northeast-2` 를 bootstrap 했다면 다시 할 필요 없다. 확인만:
  ```bash
  aws cloudformation describe-stacks --stack-name CDKToolkit --region ap-northeast-2 --profile aws-cmx-dev --query "Stacks[0].StackStatus"
  ```
  (cmx-project 는 us-east-1 에 스택을 만들지 않는다 — 인증서를 새로 만들지 않고 재사용하므로)

### 2-1. DB 와 전용 계정 만들기 (lab-system RDS 안에 — lab-system DB 는 건드리지 않음)

터미널 1 — lab-system Bastion 터널 (cmx-project 레포에서. 기본 포트 15466):

```bash
cd apps/server && pnpm tunnel:dev:rds
```

터미널 2 — 마스터 계정으로 접속한다. 마스터 비밀(`lab-system-dev/rds-credentials`)은 **이번 한 번 DB · 계정을 만들 때만** 쓴다. cmx-project 앱은 마스터 비밀을 읽지 않는다.

```bash
# 마스터 비밀번호를 환경변수로만 (화면 · 기록에 남기지 않게)
export PGPASSWORD="$(aws secretsmanager get-secret-value --secret-id lab-system-dev/rds-credentials \
  --query SecretString --output text --profile aws-cmx-dev --region ap-northeast-2 | jq -r .password)"
MASTER_USER="$(aws secretsmanager get-secret-value --secret-id lab-system-dev/rds-credentials \
  --query SecretString --output text --profile aws-cmx-dev --region ap-northeast-2 | jq -r .username)"

# cmx-project 계정 비밀번호 — 특수문자 없이 (URL 에 넣는다)
export CMX_DB_PASSWORD="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-40)"

psql "host=localhost port=15466 dbname=postgres user=$MASTER_USER sslmode=require" \
  -v pw="$CMX_DB_PASSWORD" <<'SQL'
CREATE ROLE cmx_project_app LOGIN PASSWORD :'pw';
-- PostgreSQL 16: OWNER 로 지정하려면 실행하는 계정이 그 역할로 SET ROLE 할 수 있어야 한다
GRANT cmx_project_app TO CURRENT_USER;
CREATE DATABASE cmx_project OWNER cmx_project_app ENCODING 'UTF8';
REVOKE ALL ON DATABASE cmx_project FROM PUBLIC;
SQL
```

- 새 DB 의 `public` 스키마는 DB 소유자(`cmx_project_app`)가 표를 만들 수 있다 (PostgreSQL 15+ 의 `pg_database_owner`) — 그래서 `prisma db push` 를 이 계정으로 한다.
- 시간대(`timezone = Asia/Seoul`)는 인스턴스 파라미터 그룹 값이 그대로 적용된다. 코드는 이미 이를 전제로 한다(`apps/server/CLAUDE.md` 저장 주의).

> **[선택 · lab-system 변경]** 지금 기본 권한이면 `cmx_project_app` 이 `lab_system` DB 에 **접속은 할 수 있다** (PostgreSQL 기본: PUBLIC 에 CONNECT).
> lab-system 표는 마스터 소유라 읽을 수 없지만, 접속까지 막으려면 lab-system 담당자가 판단해서:
> `REVOKE CONNECT ON DATABASE lab_system FROM PUBLIC;` — lab-system 앱은 마스터(소유자)로 붙으므로 영향이 없을 것으로 보지만, lab-system 쪽 변경이므로 따로 확인하고 한다.

### 2-2. DB 계정 비밀 만들기 (Secrets Manager)

```bash
printf '{"username":"cmx_project_app","password":"%s"}' "$CMX_DB_PASSWORD" > /tmp/cmx-db-secret.json
aws secretsmanager create-secret --name cmx-project/dev/db \
  --description "cmx-project dev DB 계정 (lab-system RDS 안의 cmx_project)" \
  --secret-string file:///tmp/cmx-db-secret.json --profile aws-cmx-dev --region ap-northeast-2
rm /tmp/cmx-db-secret.json
unset PGPASSWORD CMX_DB_PASSWORD
```

JWT 서명 키(`cmx-project/dev/jwt-secret`)는 API 스택이 만든다 — 사람이 만들지 않는다.

### 2-3. 와일드카드 인증서 ARN 채우기

lab-system cert 스택(us-east-1)의 출력값을 읽어 `apps/server/cdk.json` 의 `context.env.dev.cloudfrontCertificateArn` 자리표시자를 바꾼다.
cert 스택은 다시 배포하지 않는다 (읽기만).

```bash
aws cloudformation describe-stacks --stack-name lab-system-dev-cert --region us-east-1 --profile aws-cmx-dev \
  --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text
```

자리표시자 그대로면 `cmx-project-dev-web` 합성이 오류로 멈춘다 (API 스택은 영향 없음). ARN 에는 계정 ID 가 들어 있다 — 커밋할지는 사용자가 정한다 (lab-system 은 `cdk.json` 에 계정 ID 를 커밋했다).

### 2-4. 보안 그룹 — 할 일 없음

lab-system RDS 보안 그룹이 앱 서브넷 CIDR 을 허용하므로 바꿀 것이 없다 (1장). 확인만 하려면:

```bash
aws ec2 describe-security-groups --filters Name=group-name,Values=lab-system-dev-rds-sg \
  --query "SecurityGroups[0].IpPermissions" --profile aws-cmx-dev --region ap-northeast-2
```

### 2-5. `.env.dev`

```bash
cd apps/server && cp .env.dev.example .env.dev   # RDS_ENDPOINT 만 실제 값으로 (터널을 쓰므로 값이 있기만 하면 된다)
aws ssm get-parameter --name /lab-system/dev/RDS_ENDPOINT --query Parameter.Value --output text --profile aws-cmx-dev --region ap-northeast-2
```

## 3. 배포 순서 (처음 · 이후 같음)

사용자가 요청했을 때만 에이전트가 돌린다 (`.claude/rules/safety.md`). 모두 `apps/server` 에서.

```bash
# 1. 스키마 · 공휴일 — 터미널 1 에 터널을 열어 둔다
pnpm tunnel:dev:rds          # 터미널 1 (localhost:15466 → lab-system RDS)
pnpm db:dev:push             # 터미널 2 — cmx_project 에만. 지우는 변경이면 prisma 가 멈춘다(--accept-data-loss 금지)
pnpm db:dev:seed             # 공휴일 2025~2027 upsert (서버 DB 라 개발 사용자는 넣지 않는다)

# 2. API — 번들(webpack) 후 cmx-project-dev-api 만
git diff -- prisma/schema.prisma   # 반영 안 된 스키마 변경이 있으면 1 을 먼저
pnpm deploy:dev:api
curl -s https://project-api.commax.biz/api/v1/users/me      # → 401 {"success":false,...}
#   앱은 콜드 스타트 때 비밀을 읽고 DB 에 연결(PrismaService.$connect)한 뒤에야 응답하므로, 401 이 오면 DB 연결까지 된 것. 502 · 503 이면 로그를 본다

# 3. 화면 — 정적 빌드(.static, NEXT_PUBLIC_API_URL=https://project-api.commax.biz) 후 cmx-project-dev-web 만
pnpm deploy:dev:web
```

확인:

1. `https://project.commax.biz` → `/login/` 으로 간다.
2. lab-system **연동 테스트 계정**으로 로그인 → 일정 목록이 뜬다 (실제 직원 계정으로 시험하지 않는다).
3. 실패하면 CloudWatch 로그 `/aws/lambda/cmx-project-dev-api` — 콜드 스타트의 `[DB] Lambda → RDS cmx_project`, 503 `LAB_AUTH_UNAVAILABLE`(lab-system 에 못 닿음) 등.

관리자 지정: cmx-project 관리자는 cmx-project DB 값이다 (adr/0003). 처음 로그인해 `users` 에 행이 생긴 뒤, 사람이 터널로 붙어
`UPDATE users SET role = 'ADMIN' WHERE email = '<관리자 이메일>';` (cmx_project DB 에서, `cmx_project_app` 계정으로).

## 4. 되돌리기

| 무엇                | 방법                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API 코드            | 이전 커밋으로 돌아가 `pnpm deploy:dev:api` 다시 (Lambda 코드만 바뀐다)                                                                                                                                                              |
| 화면                | 이전 커밋으로 `pnpm deploy:dev:web` 다시 (S3 를 통째로 바꾸고 CloudFront 캐시를 비운다)                                                                                                                                             |
| 스키마              | 추가만 했으므로 되돌릴 일이 거의 없다. 열 · 표를 지우는 되돌림은 사람과 상의 (데이터 손실)                                                                                                                                          |
| 스택 통째로 내리기  | **사람만** — `npx cdk destroy cmx-project-dev-web` / `cmx-project-dev-api --profile aws-cmx-dev --context stage=dev`. DNS 기록도 같이 지워진다.                                                                                     |
|                     | API 스택을 지우면 JWT 비밀은 **복구 대기(기본 30일)** 로 들어가 같은 이름으로 바로 다시 만들 수 없다 — 다시 배포하려면 비밀을 복구하거나(`aws secretsmanager restore-secret`) 이름을 바꾼다. 발급된 로그인 토큰은 모두 무효가 된다. |
|                     | Lambda 가 VPC 안에 있어 스택 삭제 때 ENI 정리로 수십 분 걸릴 수 있다.                                                                                                                                                               |
| DB · 계정 · DB 비밀 | 스택을 지워도 남는다 (사람이 만든 것). 지우는 것은 데이터 삭제다 — 사용자 결정 없이는 하지 않는다                                                                                                                                   |

## 5. 주의

- **lab-system 과 같은 RDS(t4g.micro)를 나눠 쓴다.** 연결 수 · CPU · 저장 공간 · 백업 · 유지 보수 시간 · 파라미터(시간대)가 공용이다.
  cmx-project Lambda 는 인스턴스당 연결 1개(`connection_limit=1`)지만 동시 실행이 늘면 연결도 는다. lab-system RDS 스택을 지우거나 바꾸면 cmx-project 도 멈춘다.
- **lab-system 로그인 API 에 의존한다.** lab-system API 가 내려가면 새 로그인이 안 된다 (adr/0003 결과).
- RDS 스냅숏 · 백업은 인스턴스 단위라 cmx_project 만 따로 복원할 수 없다 (필요하면 `pg_dump` 로 따로).
- `cdk.context.json`(호스팅 영역 조회 결과)은 지금 `.gitignore` 에 있다 — lab-system 은 커밋한다. 커밋할지는 사용자 결정.
