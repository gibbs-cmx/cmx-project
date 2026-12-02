## 서버 개요

`@plan/server` — NestJS 11 REST API. 배포는 API Gateway + Lambda(`main.ts` 핸들러, webpack 단일 번들, CDK — 아래 "배포"), 로컬은 같은 앱을 일반 서버로(`localhost.ts`, 4200).
구조 · 관례는 lab-system 서버와 같다. 일정 규칙(command 검증 · 적용 · 계산)은 `@plan/gantt` · `@plan/scheduler` — 화면과 같은 코드, 서버 결과가 정답.

## 소스 구조

```
src/lambda/functions/api-server/
├── main.ts            # Lambda 핸들러 (@vendia/serverless-express) — 콜드 스타트 때 앱 1회 생성
├── localhost.ts       # 로컬 개발 서버 (포트 4200, .env)
├── configure-app.ts   # 두 진입점 공용 — CORS, ValidationPipe, prefix /api/v1, Swagger(/api/docs)
├── app.module.ts
├── auth/              # 로그인 (모두 lab-system 으로 확인), JWT 8h, lab-auth.client(인터페이스 · http · mock), email(순수)
├── user/              # GET users/me, user.mapper(passwordHash · provider 제외)
├── gantt/             # 일정 — 문서 · 편집자 · command 저장. gantt-access · gantt-rows 는 순수 함수
├── holiday/           # GET holidays — 공휴일 목록. holiday-range(범위 검사)는 순수 함수
├── prisma/            # PrismaService + resolve-runtime-secrets (Lambda: Secrets Manager)
└── common/            # guards(jwt-auth), decorators, filters(예외 → {success, statusCode, message, code…}), interceptors, date
prisma/                # schema.prisma, seed.ts (공휴일 + 로컬 개발 사용자), seed-holidays.ts, db-push.ts · _load-env.ts (STAGE=dev 면 터널로 dev DB)
test/e2e/              # 통합 테스트 (로컬 docker DB cmx_project_e2e)
bin/cdk.ts             # CDK 앱 (--context stage=dev) — 상태 없는 스택 2개만 (web · api)
lib/                   # base/(BaseStack · 태그 · lab-system SSM 참조), apigateway-stack.ts, web-stack.ts
cdk.json               # context.env.dev — 도메인 · CORS · lab-system 참조 · DB 이름 · 비밀 이름 · 인증서 ARN(사람이 채움)
webpack.config.js      # Lambda 번들 → dist/bundle.js + Prisma 엔진(rhel) — lab-system 과 같다
```

## API 설계 규칙 (lab-system 과 같다)

- **GET/POST 만** — 수정 `POST /resource/:id/update`, 삭제 `POST /resource/:id/delete`, 액션은 명시적 동사
- GET 파라미터는 query, POST 는 body. path param 은 리소스 PK 에만. 날짜는 `"YYYY-MM-DD"` 문자열
- 응답은 감싸지 않는다(서비스 반환값 그대로). 오류는 `GlobalExceptionFilter` → `{success:false, statusCode, message}` + 도메인 코드가 있으면 `code` 등 함께
- 요청 DTO 는 `whitelist + forbidNonWhitelisted` — 모르는 필드는 400

## API — `/api/v1/...`

```
auth/login                POST  {email, password} → {accessToken, user}
                                이메일 도메인과 상관없이 lab-system 로그인 API 로 확인 → users upsert (자체 계정 없음)
                                401 틀림 · 비활성 / 403 LAB_PASSWORD_CHANGE_REQUIRED / 503 LAB_AUTH_UNAVAILABLE
users/me                  GET   내 정보 {id, email, name, role, isActive, lastLoginAt}
users/lookup              GET   ?email= → {id, email, name} — 편집자 지정용. 사용자 표는 로그인할 때 생기므로 한 번도 로그인하지 않은 계정 · 비활성은 404 USER_NOT_FOUND
holidays                  GET   공휴일 목록 ?from=YYYY-MM-DD&to=YYYY-MM-DD → [{date, name}] 날짜순 (양 끝 포함) — 일정 문서 holidays 와 같은 표.
                                from · to 는 함께 주거나 함께 생략(전체), 최대 5년(to < from + 5년), 없는 날짜 · 뒤집힌 범위 400 (holiday/holiday-range.ts)

plans                     GET   일정 목록 (삭제된 것 제외, 최근 수정 순) — 소유자 · updatedAt · updatedByName(마지막으로 고친 사람, 기록 전 일정은 null) · canEdit · canManage
                                + 요약 taskCount · spanStart~spanEnd · progress(최상위 기간 가중) · lateCount(리프, 종료일 < 오늘 KST, 진척 < 100) ·
                                nextMilestone{name, date}(진척 < 100 인 기간 0 리프 중 가장 이른 것, 지났어도). 문서를 계산하지 않고 저장된 계산값을 SQL 한 번으로 모은다
                                (gantt-list.ts) — 일정 50 · 작업 1,980개 6ms (e2e 10). 저장값이라 공휴일이 나중에 바뀌면 다음 편집 전까지 문서와 조금 다를 수 있다
plans                     POST  일정 만들기 {name, startDate} — 만든 사람이 소유자 → {id, version}
plans/:planId             GET   문서 전체 — plan · version · tasks(자기 값 + 계산값) · dependencies · holidays · editors · violations · canEdit · canManage
                                (지금 캘린더로 계산해서 준다, 저장은 안 함)
plans/:planId/update      POST  {name?, startDate?} — 편집 권한. 시작일이 바뀌면 전체 재계산 + version+1. 문서 전체를 돌려준다
plans/:planId/delete      POST  삭제 표시(deleted_at, 행은 남는다) — 소유자 · 관리자
plans/:planId/duplicate   POST  복제 {name?}(없으면 "이름 (사본)") — 작업 · 의존성(자기 값 + 계산값) 그대로, 만든 사람이 소유자, 편집자는 안 옮김. 열람할 수 있으면 누구나 → {id, version}
plans/:planId/members     POST  편집자 전체 교체 {userIds[]} — 소유자 · 관리자 (소유자는 넣지 않음, 비활성 사용자 400) → {editors[{userId, name, email}]}
plans/:planId/commands    POST  작업 · 의존성 편집 {baseVersion, commands[](최대 500)} — 한 트랜잭션: version 조건부 UPDATE 로 차지 →
                                @plan/gantt 로 모양 검사 · 적용 → 전체 계산 → 저장된 값과 달라진 행만 저장(raw UPDATE … FROM VALUES) → version+1.
                                → {version, tasks(바뀌거나 새로 생긴 것), removedTaskIds, dependencies, removedDependencyIds, violations(일정 전체)}.
                                규칙 위반 400 {code, message, commandIndex, …} · version 다름 409 · 편집 권한 403 · 없는/삭제된 일정 404 · 작업 5,000개 초과 400 TOO_MANY_TASKS
```

## 인증 · 권한 (adr/0003-auth-lab-only.md — 0002 대체)

- **사용자 관리는 모두 lab-system 에서 한다.** 모든 로그인을 lab-system 로그인 API 로 확인하고 자체 계정은 없다 (외부 사람도 lab-system 에 계정을 추가한다).
- 모든 API(로그인 제외)에 `JwtAuthGuard`. `JwtStrategy` 가 요청마다 users 한 줄을 읽어 비활성 · 없는 사용자는 401, 역할은 DB 의 지금 값.
- 관리자(`users.role = ADMIN`)는 cmx-project DB 값 — lab-system 역할과 맞추지 않는다. 관리자 전용 API 는 지금 없다.
- **lab-system 비밀번호 · 토큰은 저장하지 않는다.** lab-system 호출은 `LabAuthClient` 뒤에 — 테스트 · 개발에서 실제 lab-system 을 부르지 않는다.
  - `LAB_AUTH_MODE=mock`(로컬 `.env` 기본): cmx-project users 에 있는 사용자(seed 된 개발 계정)를 비밀번호 `test1234` 로 통과. production(`NODE_ENV`) · Lambda 에서는 앱이 시작하지 않는다
  - `LAB_AUTH_MODE=http`(기본값): `LAB_AUTH_URL`(…/api/v1) 필요
- 일정 권한 (`gantt/gantt-access.ts`, **임시 기본값 — 미확정**):
  열람 = 로그인한 사용자 전부 / 편집 = 소유자 · 지정 편집자 · 관리자 / 관리(삭제 · 편집자) = 소유자 · 관리자 / 만들기 = 누구나
- lab-system 에 있던 연결 과제(project) · "연결 과제 PM 도 편집" · 개발대기 스위치 · 임시 비밀번호 강제 변경 · 로그인 실패 잠금 · 매직토큰은 가져오지 않았다

## DB 규칙

- PostgreSQL 16 + Prisma 6. **FK 미사용** — `relationMode = "prisma"`, 인덱스만, relation 필드 없음 → 별도 쿼리로 조인
- 테이블/컬럼 snake_case(`@map`), Prisma 필드 camelCase, **모든 필드에 `///` 주석**. 날짜만 필요한 열은 `@db.Date`
- 스키마 변경: `prisma/schema.prisma` 수정 → `pnpm db:push`. migrate 흐름 미사용. 추가하는 쪽으로만 바꾼다 (지우거나 이름 바꾸는 push 는 사람과 먼저 상의)
- `--force-reset` · `--accept-data-loss` · `migrate reset` 금지. seed 는 upsert 만

## 테이블

```
users               사용자 — email unique(소문자), role USER / ADMIN, is_active. provider · password_hash 는 더 이상 쓰지 않는 열 (삭제는 사람과 상의)
gantt_plans         일정 문서 (name, start_date, version 낙관적 잠금, owner_id, updated_by_id = 마지막으로 고친 사람(만들기 · 이름/시작일 · command, 2026-12-01 추가 열, null 가능), deleted_at = 삭제 표시)
gantt_tasks         작업 — PK (plan_id, id), id = 클라이언트 문자열 (adr/0001). 자기 값(parent_id, sort_key, name, mode, duration, progress, manual_start, owner)
                    + 계산값(start_date, end_date, calc_duration, calc_progress). 요약 작업이 되어도 자기 값은 보관.
                    owner = 담당 자유 글자 varchar(40) nullable (UX 개선 2차 추가 열) — 응답에서는 없으면 필드를 빼고 준다 (@plan/gantt GanttTask.owner?)
                    category = 구분 자유 글자 varchar(20) nullable (2026-12-01 추가 열, 막대 색 · 범례) — owner · note 와 같이 없으면 필드를 뺀다
gantt_dependencies  의존성 — PK (plan_id, id). predecessor_id → successor_id, type FS/SS, lag
gantt_members       일정별 편집자 (plan_id + user_id unique)
holidays            공휴일 (date unique, name) — 공용 1벌, seed upsert (prisma/seed-holidays.ts 에 출처)
```

표 이름은 lab-system 에서 옮긴 그대로 `gantt_*` 를 쓴다 (DOMAIN.md 와 같은 이름, Prisma 모델 GanttPlan 등).

## 순수 함수

`gantt/{gantt-access,gantt-rows,gantt-list}.ts`, `holiday/holiday-range.ts`, `auth/{email,lab-auth.client}.ts` 는 NestJS import 금지(Prisma 는 타입만). 단위 테스트 필수.

## 저장 주의 (lab-system 에서 겪은 것)

- raw SQL 의 수정 시각은 `now()` 가 아니라 JS Date 바인딩(`utcNow()`) — DB 세션 시간대(Asia/Seoul)가 timestamp 열에 들어가 9시간 어긋나는 것을 막는다
- 이름의 NUL · 짝 없는 서러게이트는 PostgreSQL text 에 못 넣는다 — `isStorableText` 로 400

## 로컬 개발

```bash
pnpm db:up        # docker PostgreSQL 16 — 컨테이너 cmx-project-db, localhost:5466, DB cmx_project (볼륨 cmx-project-pgdata)
pnpm db:push      # 스키마 적용
pnpm db:seed      # 공휴일 + 개발 사용자 (localhost DB 일 때만): dev-admin@ · dev-lab1@ · dev-lab2@commax.com — mock 비밀번호 test1234
cd apps/server && pnpm dev   # http://localhost:4200/api/v1, Swagger /api/docs
```

- `apps/server/.env` 는 `.env.example` 복사본 (git 제외)
- 새 클론은 `pnpm install` 이 `prisma generate` 까지 한다 (server postinstall)

## 테스트

- 단위: `pnpm test` (Vitest, `src/**/*.spec.ts`)
- 타입: `pnpm lint` = `tsc --noEmit` (src) + `tsc -p test/e2e/tsconfig.json`
- 통합: `pnpm test:e2e` — 같은 컨테이너 안의 `cmx_project_e2e` (없으면 prisma db push 가 만든다). 실제 AppModule + configureApp 을 띄워 HTTP 로 호출
  - 안전장치(`test/e2e/support/env.ts`): DB 가 localhost 가 아니거나 이름이 `_e2e` 로 끝나지 않으면 실패, lab-system 주소는 로컬 가짜만, `.env` 를 읽지 않는다
  - 테스트마다 TRUNCATE + 시드, 파일은 순차 실행. lab-system 연동은 `support/lab-stub.ts`(127.0.0.1 가짜)
  - SWC(`unplugin-swc`)로 변환 — esbuild 는 데코레이터 메타데이터를 만들지 않는다
  - `E2E_LOG=1` 이면 Nest 로그
- **테스트를 고쳐서 통과시키지 않는다** — 실패하면 코드를 고친다

## 배포 (Phase E — 코드 준비, 한 번도 배포하지 않음)

순서 · 처음 한 번 사람이 할 일(DB · 계정 · 비밀 · 인증서 ARN) · 되돌리기는 `docs/3.impl/deploy.md`. 금지 · 허용은 `.claude/rules/safety.md`.

| 스택                  | 내용                                                                                                     | 배포                  |
| --------------------- | -------------------------------------------------------------------------------------------------------- | --------------------- |
| `cmx-project-dev-api` | Lambda(Node.js 24, x86_64, 1024MB, 30초) + API Gateway REST 프록시 + `project-api.commax.biz` + JWT 비밀 | `pnpm deploy:dev:api` |
| `cmx-project-dev-web` | 비공개 S3 + CloudFront + `project.commax.biz` (lab-system 와일드카드 인증서 재사용)                      | `pnpm deploy:dev:web` |

- **VPC · RDS · Bastion · 인증서 · 호스팅 영역은 lab-system 것을 참조만** 한다 (`lib/base/lab-system.ts`, SSM `/lab-system/dev/*`). lab-system 스택 · 보안 그룹 · 비밀을 바꾸지 않는다.
- DB 는 lab-system dev RDS 안의 `cmx_project` + 전용 계정(비밀 `cmx-project/dev/db`, 사람이 만든다) — 사용자 미확정 제안 (PLAN.md 3장 4번)
- Lambda 환경: `NODE_ENV=production`, `LAB_AUTH_MODE=http`, `LAB_AUTH_URL=https://lab-api.commax.biz/api/v1`, `CORS_ORIGINS=https://project.commax.biz`, 비밀은 ARN · 이름만
- 스크립트 (`apps/server`): `build:bundle` · `build:static`(→ `apps/web/.static`, `NEXT_PUBLIC_API_URL=https://project-api.commax.biz`) · `deploy:dev:api` · `deploy:dev:web` ·
  `tunnel:dev:rds`(lab-system Bastion, 로컬 15466) · `db:dev:push` · `db:dev:seed`(공휴일만) · `cdk:synth:dev` · `cdk:diff:dev`. `deploy --all` · stateful · destroy 스크립트는 없다
- `cdk synth` 는 호스팅 영역 조회(`HostedZone.fromLookup`) 때문에 AWS 자격 증명이 필요하다. 인증서 ARN 이 자리표시자면 web 스택만 합성 오류로 멈춘다

| 비밀 값 처리 (`resolve-runtime-secrets.ts`) | DATABASE_URL                                                             | JWT_SECRET                        |
| ------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------- |
| 로컬 (docker DB)                            | `.env` 값 그대로                                                         | `.env` 값 그대로                  |
| Lambda                                      | Secrets Manager(`RDS_SECRET_ARN`) + `RDS_ENDPOINT`, `connection_limit=1` | Secrets Manager(`JWT_SECRET_ARN`) |
| 로컬 → dev DB (`STAGE=dev`, `.env.dev`)     | Secrets Manager + 터널 `localhost:15466`                                 | `.env.dev` 값 (쓰이지 않음)       |
