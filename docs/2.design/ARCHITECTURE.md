# cmx-project — 구조

계획 · 결정은 `PLAN.md`, 도메인 규칙은 `DOMAIN.md`, 기술 결정 기록은 `adr/`.
이 문서는 "어디에 무엇이 있고 어떻게 흐르는가"만 적는다. Phase 가 진행되면서 실제 구현에 맞춰 고친다.

## 1. 코드 위치와 의존 방향

```
packages/scheduler   @plan/scheduler — 순수 스케줄링 엔진 (근무일 캘린더, 위상 정렬, forward pass, 롤업, 증분 계산)
        ▲
packages/gantt       @plan/gantt — 타입, command 정의 · 적용 · 검증, sortKey, 선행 작업 표기 파서
        ▲                    ▲
apps/server …/gantt/         apps/web (Phase C)
(NestJS 모듈, 저장, 권한)    (그리드 · 타임라인 · 편집 상태)
```

- 화살표는 import 방향이다. 거꾸로는 안 된다.
- `@plan/scheduler` 는 **의존성 0**: 다른 패키지 · 프레임워크 · 날짜 라이브러리 · IO 를 import 하지 않는다.
  `tsconfig` 에서 `lib` 를 es2021 만, `types` 를 빈 배열로 두어 DOM · Node API 를 쓰면 lint 에서 걸린다.
- `@plan/gantt` 는 `@plan/scheduler` 만 import 한다. NestJS · Prisma · React 금지.
- 두 패키지는 빌드 없이 소스를 직접 참조한다 (`main: ./src/index.ts`). 서버는 workspace 의존성 + `tsconfig` paths 로 소스를 읽는다
  (ts-node · Vitest 는 심볼릭 링크를 따라가 `packages/*/src` 를 그대로 변환). 웹은 Phase C 에서 `transpilePackages` 에 추가한다.
- 테스트는 패키지마다 Vitest (`pnpm test` = turbo 가 전부 돌린다). lint 는 `tsc --noEmit`. `turbo.json` 의 test · lint 는 캐시를 껐다.

## 2. 서버 (`apps/server`, Phase B)

NestJS 11, 배포는 API Gateway + Lambda(`main.ts` 핸들러 — CDK 는 Phase E), 로컬은 같은 앱을 일반 서버로(`localhost.ts`, 4200).
API · DB · 인증 규칙의 상세는 `apps/server/CLAUDE.md`.

```
auth/    로그인 — 연동 도메인(commax.com) = lab-system 로그인 API 로 확인(LAB), 그 밖 = 자체 계정(LOCAL). cmx-project JWT 8h
user/    GET users/me, POST admin/users (외부 계정 만들기)
gantt/   GET/POST plans, plans/:planId(/update | /delete | /members | /commands)
```

lab-system 의 다른 모듈(주간보고 · PSR · 과제 · 팀 …)은 가져오지 않았다.

## 3. 로그인 흐름 (adr/0002-auth.md)

```
POST /api/v1/auth/login {email, password}
  ├─ 이메일 도메인이 LAB_AUTH_DOMAINS (기본 commax.com)
  │    → LabAuthClient.verify  (http: lab-system POST /auth/login → GET /users/me  |  mock: seed 된 LAB 사용자 + test1234)
  │    → users upsert (provider LAB, 이름 갱신, password_hash null) — lab-system 비밀번호 · 토큰은 저장하지 않는다
  └─ 그 밖 → users(provider LOCAL) 의 bcrypt 해시로 확인
  → cmx-project JWT {sub, email, name}

이후 요청: Authorization: Bearer <cmx-project JWT> → JwtStrategy 가 users 한 줄을 읽어 비활성이면 401, role · provider 는 DB 의 지금 값
```

lab-system 은 cmx-project DB 를 모르고, cmx-project 은 lab-system DB 를 읽지 않는다 — 둘 사이는 lab-system 로그인 API 호출뿐이다.

## 4. 편집 흐름

```
[화면] 사용자 조작
   → command 만들기 (@plan/gantt)
   → 로컬 상태에 적용 + 스케줄러로 다시 계산 → 바로 그린다 (낙관적 UI) · Undo 스택에 쌓는다
   → POST /api/v1/plans/:planId/commands { baseVersion, commands[] }

[서버] 한 트랜잭션 안에서
   → 권한 확인 → baseVersion 조건부 UPDATE 로 일정 행 차지 (다르면 409)
   → 일정 읽기 → 지금 캘린더로 계산 → command 검증 · 적용 (@plan/gantt, 화면과 같은 코드) → 다시 계산 (@plan/scheduler)
   → 저장된 값과 달라진 행만 저장 → version + 1
   → { version, 바뀐 작업 · 의존성, violations } 응답

[화면] 응답으로 로컬 상태를 맞춘다 (서버 결과가 정답). 409 면 최신 상태를 다시 불러온다
```

- API 는 GET/POST 만 쓴다. 일정 문서의 생성 · 이름 · 시작일 · 삭제 · 편집자는 일반 엔드포인트, 작업 · 의존성 편집은 command 엔드포인트 하나.
- 바뀐 행만 저장하는 부분은 Prisma 에 "행마다 다른 값 일괄 UPDATE"가 없어 raw SQL(`UPDATE … FROM (VALUES …)`)로 쓴다. 값은 모두 바인딩 파라미터,
  수정 시각은 JS Date 바인딩 (`now()` 는 DB 세션 시간대 때문에 어긋난다).

## 5. 저장

FK 없음(`relationMode="prisma"`), snake_case, 모든 필드에 `///` 주석. 데이터베이스는 lab-system 과 따로다 (로컬 `cmx_project`).

| 표                   | 내용                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `users`              | 사용자. email, name, provider(LAB/LOCAL), password_hash(LOCAL 만), role(USER/ADMIN), is_active |
| `gantt_plans`        | 일정 문서. 이름, 시작일, `version`(낙관적 락), 소유자, 삭제 표시                               |
| `gantt_tasks`        | 작업. `parent_id`, `sort_key`, 모드, 기간, 진척률, **계산된 시작일 · 종료일도 저장**           |
| `gantt_dependencies` | 의존성. 선행 · 후행 작업, 타입(FS/SS), lag                                                     |
| `gantt_members`      | 일정별 편집자                                                                                  |
| `holidays`           | 공휴일 (공용 1벌, seed upsert — 2025 ~ 2027)                                                   |

- 일정 표 이름은 lab-system 에서 옮긴 그대로 `gantt_*` 로 둔다 (DOMAIN.md 와 같은 이름). API 주소만 `plans` 로 바꿨다.
- lab-system 에 있던 `gantt_plans.project_id`(연결 과제)는 범위 제외로 뺐다.
- 작업 · 의존성 ID 는 클라이언트가 만드는 문자열이다 (`adr/0001-client-generated-ids.md`).
- 날짜는 날짜로 저장한다. 근무일 인덱스는 계산할 때만 쓴다 (`DOMAIN.md` 2장).

## 6. 권한 — 임시 기본값 (미확정, adr/0002-auth.md 4장)

`apps/server/.../gantt/gantt-access.ts` (순수 함수)가 일정마다 계산한다.

- 열람: LAB 사용자 · 관리자 = 모든 일정, LOCAL(외부) 사용자 = 소유자이거나 편집자인 일정만 (아니면 404)
- 편집(작업 · 의존성 · 이름 · 시작일): 소유자 · 지정 편집자(`gantt_members`) · 관리자
- 관리(삭제 · 편집자 지정): 소유자 · 관리자
- 비활성 사용자는 전부 거절 (JwtStrategy 401)

## 7. 화면 (Phase C 에서 구체화)

- 경로는 정적 배포 규칙대로 동적 세그먼트 없이 쿼리로 (예: `/plans/edit?id=`).
- 왼쪽 그리드 + 오른쪽 타임라인(SVG, 외부 Gantt 라이브러리 없음), 세로 스크롤 동기화, 둘 다 가상화(TanStack Virtual).
- 편집 상태(작업 · 의존성 · 선택 · Undo 스택)는 Zustand, 서버 통신은 React Query.
- lab-system 의 `apps/web/src/features/gantt/` 를 옮긴다.

## 8. 개발 환경

- 로컬 DB 는 docker (`pnpm db:up`) — 컨테이너 `cmx-project-db`, `localhost:5466`, 개발 DB `cmx_project`, 통합 테스트 DB `cmx_project_e2e`(같은 컨테이너).
  lab-system 컨테이너(5444 · 5455)와 따로다.
- 로컬 개발은 `LAB_AUTH_MODE=mock` — 실제 lab-system 을 부르지 않는다.
- 통합 테스트: `pnpm test:e2e` (DB 를 띄우고 스키마 push → 실행).
