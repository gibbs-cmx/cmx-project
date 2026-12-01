## 프로젝트 개요

**cmx-project** — 일정(Gantt) 관리 서비스 (`project.commax.biz`). 작업 작성 → Gantt 시각화 → 의존성 관리.
작업 전에 `docs/2.design/PLAN.md`(계획 · 확정된 결정 · 진행 상태)를 먼저 읽는다. 도메인 규칙은 `docs/2.design/DOMAIN.md`.

lab-system(연구소 업무 시스템)에서 분리한 프로젝트다. 구조 · 관례는 lab-system 과 맞추지만 **레포와 데이터베이스는 따로**다 — lab-system DB 의 표를 읽거나 쓰지 않는다.

## 구조

```
packages/
├── scheduler/ # @plan/scheduler — 순수 스케줄링 엔진. 의존성 0, 프레임워크 · 날짜 라이브러리 · IO import 금지
└── gantt/     # @plan/gantt — 일정 문서 타입 · command · 검증. @plan/scheduler 만 import
apps/
└── server/    # @plan/server — NestJS (로그인 · 일정 API, Prisma). 규칙은 apps/server/CLAUDE.md. web 은 Phase C
docs/          # 1.requirements, 2.design
```

- pnpm workspaces + Turborepo, TypeScript, Vitest. Node 24 / pnpm 10 (`mise.toml`)
- `pnpm lint` (tsc) · `pnpm test` · `pnpm test:e2e` (로컬 docker DB) · `pnpm db:up` / `db:push` / `db:seed`

## 핵심 규칙

- 일정 계산은 근무일 인덱스(정수)로만. 날짜("YYYY-MM-DD")는 입출력 경계에서만 바꾼다. 화면과 서버가 같은 `@plan/scheduler` 를 쓰고 서버 결과가 정답
- 도메인 규칙을 바꿀 일이 생기면 코드보다 `DOMAIN.md` 수정안을 먼저 낸다
- UX 동작이 불확실하면 추측해서 만들지 않고 묻는다. Phase 가 끝나면 멈추고 보고한다

## 코딩 스타일 · 운영 규칙

- Prettier. 파일명 kebab-case, 컴포넌트 PascalCase, DB snake_case
- **`any` 금지** — `unknown` + 타입 가드
- 문서 · 주석 · 변경 로그는 한글. Conventional Commits
- **커밋 · push · 배포는 사용자가 요청했을 때만**
- **DB 데이터 삭제 · 초기화 금지**, 개인정보 · 비밀값(`.env*`, 비밀번호, 개인 이메일)을 git 이나 대화에 올리지 않는다
- 작업 방식은 `.claude/rules/work.md`
