> **참고용 기록** — lab-system 안에서 만들 때의 계획이다. 지금 계획은 `PLAN.md`.

# Gantt 일정 관리 — 구현 계획

MS Project 의 핵심 기능(작업 작성 → Gantt 시각화 → 의존성 관리)을 lab-system 포털 안에 만든다.
요구사항 원문은 `docs/1.requirements/gantt-kickoff.md`. **이 문서와 원문이 다르면 이 문서가 우선한다** (아래 2장에 달라진 점을 적었다).

상태: **계획 승인됨** (2026-11-17, 4장 1~5번 확정). Phase 0 · Phase 1 완료 (2026-11-18, 역할별 에이전트로 진행 · QA 독립 검증 통과). Phase 2 완료 (Q1 · Q2 · Q4 · Q9 확정, QA 검증 통과). 배포 DB 반영(`db:dev:push` → `seed:dev:holidays` → `deploy:dev:api`)은 아직 안 함. Phase 3 완료 (Q6 확정, 메뉴 = 홈 아래 "일정 관리", 시안 없이 DESIGN.md 토큰으로. 한글 IME 입력은 사람이 확인해야 함). **Phase 4 완료** (2026-11-18, Q7 드래그 UX 는 추천안으로 진행 — 사용자가 화면을 보고 바꿀 수 있음. QA 독립 검증 뒤 지적 수정, 수정분의 QA 재검증은 안 함. 실제 마우스 · 창 포커스 전환은 사람이 확인해야 함). 다음은 Phase 5 — 시작 전에 PSR 연동 규칙(`DOMAIN.md` 8장)을 묻는다. **개발대기 메뉴** (2026-11-18 사용자 요청): 개발 중인 기능은 맨 아래 "개발대기" 메뉴 그룹에 두고, 사용자별 스위치(`users.dev_preview`, 설정 › 사용자)를 켠 사람만 본다 — Gantt 는 출시 전까지 이 스위치가 켜진 사람만 열람 · 사용한다 (4장 2번 "전원 열람"은 출시 때 되돌린다). Phase 가 끝날 때마다 멈추고 보고한다.

## 1. 확정된 결정 (사용자)

- **lab-system 안에 만든다.** 별도 레포 · 별도 서비스가 아니다.
- **기술 스택은 lab-system 을 따른다.** 원문 2장의 "확정 스택"은 따르지 않는다.
- **로그인은 기존 것을 그대로 쓴다.** 계정을 따로 만들게 하지 않는다 (Cognito 없음).
- 작업 위치: Orca `lab-system` 프로젝트의 워크트리 `gantt`, 브랜치 `feature/gibbs/gantt` (`main` f131889 기준).

## 2. 원문에서 달라진 점

| 원문                            | 여기서는                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| React + Vite                    | Next.js 16 — `apps/web` 포털의 `/gantt` 화면. 정적 배포 규칙대로 `/gantt/edit?id=`       |
| Drizzle + 마이그레이션          | Prisma 6 + `db push`. FK 없음(`relationMode="prisma"`), snake_case, 모든 필드 `///` 주석 |
| Cognito, `project_members`      | 기존 JWT 로그인 · `users` · 권한 모델(`packages/shared/src/access.ts`)                   |
| `POST /projects/:id/commands`   | `POST /gantt-plans/:planId/commands` (GET/POST 만 쓰는 API 규칙)                         |
| zod                             | 새 라이브러리 없이 `@plan/gantt` 안의 순수 검증 함수 (클라이언트 · 서버 공용)            |
| exceljs                         | 이미 쓰는 `write-excel-file` (브라우저에서 생성)                                         |
| CDK 스택, Aurora, RDS Proxy     | 추가 없음 — 기존 Lambda 에 NestJS 모듈만 더한다                                          |
| Node 22                         | Node 24 (`mise.toml`)                                                                    |
| 커밋을 Phase 안에서 의미 단위로 | 저장소 규칙대로 — 사용자가 요청할 때만 커밋한다 (4장 5번)                                |

원문 3장(도메인 규칙) · 4장(command, 낙관적 락, 서버 재계산이 정답) · 5장(MVP 범위)은 그대로다.
원문에 없던 **PSR 일정표 연동**이 MVP 에 더해졌다 (4장 3번, Phase 5).

새 의존성: Zustand(편집 상태), TanStack Virtual(가상 스크롤), fast-check(스케줄러 property test), Playwright(E2E).

## 3. 구조

이름은 `gantt` 로 통일한다. `projects` 는 과제, `schedule` 은 PSR 주 단위 일정표(`packages/shared/src/schedule.ts`, `project_tasks`)가 이미 쓴다.

```
packages/
  scheduler/   # @plan/scheduler — 순수 스케줄링 엔진. 의존성 0, 프레임워크 · 날짜 라이브러리 · IO 없음
  gantt/       # @plan/gantt — 타입, command 정의 · 적용 · 검증, sortKey(fractional index), 선행 작업 표기(3FS+2) 파서
apps/server/src/lambda/functions/api-server/gantt/   # 모듈 · command 엔드포인트 · 낙관적 락
apps/web/src/features/gantt/                         # 그리드 · 타임라인 · 편집 상태(Zustand)
apps/web/src/app/(main)/gantt/                       # 목록, edit(편집 화면)
docs/2.design/gantt/                                 # PLAN.md(이 문서), DOMAIN.md, ARCHITECTURE.md, adr/
```

두 패키지는 `@lab/shared` 와 같은 방식(소스 직접 참조 + web 의 `transpilePackages`)으로 붙인다.

### 테이블 (새 표만 추가 — 기존 표는 건드리지 않는다)

| 표                   | 내용                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------ |
| `gantt_plans`        | 일정 문서. 이름, 시작일, `version`(낙관적 락), 소유자, 연결 과제(선택)               |
| `gantt_tasks`        | 작업. `parent_id`, `sort_key`, 모드, 기간, 진척률, **계산된 시작일 · 종료일도 저장** |
| `gantt_dependencies` | 의존성. 선행 · 후행 작업, 타입(FS/SS), lag                                           |
| `gantt_members`      | 일정별 편집자                                                                        |
| `holidays`           | 공휴일 (한국 공휴일 seed, 외부 API 없음)                                             |

작업 · 의존성 ID 는 lab-system 관례(Int 자동 증가)와 달리 **클라이언트가 만드는 문자열 ID** 를 쓴다. 낙관적 UI 와 Undo/Redo 가 서버 응답 전에 ID 를 알아야 하기 때문이다 (ADR 로 남긴다).

변경된 행만 한 트랜잭션에 저장하는 부분은 Prisma 에 "행마다 다른 값 일괄 UPDATE"가 없어 raw SQL(`UPDATE … FROM (VALUES …)`)로 쓴다.

### 권한 · 메뉴

- 새 화면은 `packages/shared/src/portal-nav.ts` 의 NAV 에 경로 · 권한을 함께 등록하고, 서버는 `PermissionGuard` 로 막는다.
- 권한 키를 새로 둘지(`gantt.read` 등), 메뉴를 어느 그룹에 둘지는 Phase 2 설계 때 `access.ts` · `DESIGN.md` 를 보고 제안한다.

## 4. 사용자가 확정한 것 (2026-11-17)

1. **일정과 과제의 관계** — 과제 연결은 선택. 누구나 일정을 만들고 만든 사람이 소유자, 과제에 연결하면 그 과제 PM 도 편집.
2. **열람 권한** — 재직 구성원 전원 열람. 편집은 소유자 · 지정 편집자 · 관리자 (+ 연결된 과제의 PM).
   **개발대기 동안은** 개발 미리보기 스위치(`users.dev_preview`)를 켠 사람만 열람한다 (2026-11-18). 출시할 때 `access.ts` 의 `gantt.read` 를 전원으로 되돌리고 메뉴를 옮긴다.
3. **기존 PSR 일정표와의 관계** — **MVP 에 연동을 넣는다** (추천안과 다르게 확정). Gantt 일정에서 PSR 장표 일정표를 만든다.
   방향 · 대응 규칙은 아직 정하지 않았다 — Phase 5 시작 전에 묻는다 (`DOMAIN.md` 8장에 정할 것 목록).
4. **공휴일** — 연구소 공용 1벌, seed 만. 일정별 캘린더 · 관리 화면 없음.
5. **커밋** — 저장소 규칙대로. Claude 는 요청받았을 때만 커밋한다. Phase 보고 때 커밋 단위를 제안한다.

### 남은 일

- **2028년 공휴일** — seed 는 2025~2027 만 들어 있다. 2028 월력요항(2027-06 발표)이 나오면 `apps/server/prisma/seed-holidays.ts` 에 더한다. 그 전까지 2028년 공휴일은 근무일로 계산된다.

### 아직 물어야 하는 것

- **자동 작업의 시작일을 손으로 바꿀 때 · 요약 작업으로 바뀌는 작업의 의존성** (`DOMAIN.md` 9장) — Phase 1 리뷰 때 / Phase 2 시작 전.
- **Gantt 드래그 UX** (auto 작업을 드래그하면 manual 로 바꿀지, 막을지 등) — Phase 4 시작 전.
- **PSR 일정표 연동 규칙** — Phase 5 시작 전.

## 5. Phase

각 Phase 는 테스트가 모두 통과해야 끝난다. 끝나면 멈추고 요약 보고한다.

- **Phase 0 — 기반 (리뷰 필요)**
  패키지 두 개 뼈대(lint · test 연결), `DOMAIN.md`(원문 3장을 lab-system 날짜 규칙에 맞춰 정리), `ARCHITECTURE.md`, 루트 `CLAUDE.md` 보강.
  → 검증: `pnpm lint` · `pnpm test` 가 새 패키지를 포함해 통과.
- **Phase 1 — 스케줄러 (리뷰 필요)**
  근무일 캘린더, 위상 정렬, 순환 검출, forward pass(FS/SS/lag), 롤업(시작 · 종료 · duration 가중 진척률), 증분 계산.
  → 검증: 단위 테스트 + property test 3종 (auto 작업은 선행 조건 만족 / 같은 입력 같은 출력 / 증분 = 전체 재계산).
- **Phase 2 — 도메인 / DB / API**
  command 정의 · 적용 · 검증, Prisma 모델, 공휴일 seed(upsert), command 엔드포인트, 낙관적 락(409), 권한.
  → 검증: 서버 vitest + 로컬 docker DB 통합 테스트 (저장 → 다시 읽기, 버전 충돌, 순환 차단).
- **Phase 3 — 그리드 편집 UX**
  가상화 그리드, 인라인 편집(이름 · 시작일 · 기간 · 진척률 · 모드 · 선행 작업), 키보드(Enter, Tab/Shift+Tab, 방향키, Ctrl+Z/Y), Undo/Redo.
  → 검증: 화면 캡처 + 작업 1,000개에서 스크롤 · 편집.
- **Phase 4 — Gantt 렌더링과 드래그**
  SVG 막대 · 마일스톤 · 진척률, 의존성 선(직각 경로), 드래그 이동 · 리사이즈 · 연결, 선 삭제, 줌(일/주/월), 오늘 선, 주말 · 공휴일 음영, 위반 경고.
- **Phase 5 — PSR 일정표 연동 (시작 전 규칙 확인 · 리뷰 필요)**
  과제에 연결된 Gantt 일정에서 PSR 일정표(`project_tasks`, 파트 × 작업 × 주)를 만든다. 기존 PSR 코드 · 화면을 고치는 유일한 Phase.
  → 검증: 변환 순수 함수 단위 테스트 + 기존 PSR · 장표 테스트 그대로 통과 + 화면 캡처.
- **Phase 6 — 마무리**
  Excel 내보내기, 권한 마무리, Playwright E2E (작성 → 의존성 → 일정 연쇄 이동 → 저장 → 새로고침 후 유지).

## 6. 작업 규칙 (이 기능에서 특히)

- 개발 · 시험은 **로컬 docker DB**(`pnpm db:up`, `cd apps/server && pnpm dev:local`)로 한다. 배포된 dev DB 에는 실제 연구원 데이터가 있다.
  `apps/web/.env.local` 의 API 주소가 배포 주소면 화면이 로컬 API 를 보지 않으니 확인한다.
- 스키마는 새 표를 추가하기만 한다 (PSR 연동에서 기존 표에 열이 필요해지면 추가만, 먼저 상의). `db:dev:push` · `deploy:dev:*` 는 사용자가 배포를 요청했을 때만.
- 도메인 규칙을 바꿔야 할 것 같으면 코드보다 `DOMAIN.md` 수정안을 먼저 낸다. 중요한 기술 결정은 `adr/` 에 짧게.
- UX 동작이 불확실하면 추측해서 만들지 않고 묻는다.
- 그 밖은 루트 `CLAUDE.md`, `apps/server/CLAUDE.md`, `.claude/rules/` 를 따른다.
