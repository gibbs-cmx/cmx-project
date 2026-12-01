# 프로젝트 킥오프: 웹 기반 일정 관리 도구 (Gantt + WBS + 의존성)

## 1. 목표

MS Project의 핵심 기능 중 **"작업 작성 → Gantt 시각화 → 의존성 관리"**만 웹 SaaS로 구현한다.
리소스 관리, 실시간 동시 편집, .mpp 호환은 범위 밖이다.
엔진보다 **작성 UX(그리드 편집, 드래그)**가 제품의 핵심이라는 점을 항상 염두에 둔다.

먼저 이 문서를 읽고 **구현 계획(Phase별 작업 목록, 디렉터리 구조, 주요 결정 사항)을 제시한 뒤 내 승인을 받고 시작**해라.
각 Phase가 끝나면 멈추고 결과를 요약해 보고해라.

---

## 2. 기술 스택 (확정)

- 언어: TypeScript (strict), Node.js 22
- 모노레포: pnpm workspace + Turborepo
- 프론트엔드: React + Vite, TanStack Query, Zustand(편집 상태), TanStack Virtual(가상 스크롤)
- Gantt 렌더링: **외부 Gantt 라이브러리 없이 React + SVG로 직접 구현**
- 백엔드: NestJS, AWS Lambda 배포 (로컬은 일반 Node 서버로 실행)
- DB: PostgreSQL (운영: Aurora Serverless v2 + RDS Proxy, 로컬: docker compose)
- ORM: Drizzle (마이그레이션 포함)
- 인증: Cognito. 단, 로컬 개발용 mock 인증을 둘 수 있게 인터페이스로 분리
- IaC: AWS CDK (TypeScript)
- 테스트: Vitest, fast-check(스케줄러 property test), Playwright(E2E 핵심 시나리오)

### 디렉터리 구조 (초안. 개선안이 있으면 제안해라)

```
apps/
  web/          # React 앱
  api/          # NestJS
packages/
  scheduler/    # 순수 TS 스케줄링 엔진 (의존성 0, 프론트/백 공용)
  domain/       # 공용 타입, command 정의, zod 스키마
  db/           # Drizzle 스키마, 마이그레이션
infra/          # CDK
docs/           # ARCHITECTURE.md, DOMAIN.md, ADR
```

---

## 3. 도메인 규칙 (가장 중요. 엔진은 이 규칙을 정확히 따라야 함)

### 3.1 시간 모델

- 모든 일정 계산은 **근무일 인덱스(정수)**로 한다. 날짜는 입출력 경계에서만 변환한다.
- 작업은 `start`(근무일 인덱스)와 `duration`(근무일 수)으로 정의한다.
  `end = start + duration`이고, end는 반열린 구간(exclusive)이다.
- 화면 표시용 종료일: `duration > 0`이면 `date(end - 1)`, 마일스톤(`duration = 0`)이면 `date(start)`.
- 근무일 캘린더: 주말과 공휴일은 제외한다. 공휴일은 DB 테이블로 관리하고 한국 공휴일을 seed로 넣는다.
  외부 API에는 의존하지 않는다. MVP는 프로젝트당 캘린더 1개만 지원한다.

### 3.2 의존성

- 지원 타입: `FS`(Finish-to-Start), `SS`(Start-to-Start). `lag`은 근무일 단위이고 음수(lead)도 허용한다.
  - FS: `succ.start >= pred.end + lag`
  - SS: `succ.start >= pred.start + lag`
- **순환 의존성은 추가 시점에 차단**한다. 클라이언트와 서버 모두 검증한다.
- MVP에서는 요약(상위) 작업에 의존성을 걸 수 없다. 리프 작업과 마일스톤에만 허용한다.

### 3.3 스케줄링 모드

- `auto`: `start = max(프로젝트 시작일, 모든 선행 조건이 요구하는 시작일)`. 선행 작업이 밀리면 함께 밀린다.
- `manual`: 사용자가 지정한 start를 유지한다. 선행 조건을 위반하면 경고만 표시한다(일정을 강제로 바꾸지 않음).
- 계산 방식: 위상 정렬 후 forward pass. 변경된 작업의 하위 그래프만 다시 계산하는 증분 계산을 지원한다.

### 3.4 WBS

- 계층 구조: `parentId`. 형제 간 순서는 fractional index(`sortKey`)로 관리한다.
- 요약 작업의 start, end, 진척률은 하위 작업에서 자동으로 롤업된다(직접 편집 불가).
  진척률은 duration 가중 평균으로 계산한다.
- WBS 번호(1, 1.1, 1.2.3)는 저장하지 않고 렌더링할 때 계산한다.

---

## 4. 데이터 및 동기화 설계

- 테이블: `projects`(version 컬럼 포함), `tasks`, `dependencies`, `calendars`, `holidays`, `project_members`
- **계산된 날짜도 저장**한다. 보고서와 다중 프로젝트 조회에 필요하기 때문이다.
- **모든 편집은 Command**로 표현한다 (`packages/domain`).
  예: `CreateTask`, `UpdateTask`, `MoveTask`, `IndentTask`, `OutdentTask`, `DeleteTask`, `AddDependency`, `RemoveDependency`
  - 클라이언트: command를 적용하고, 스케줄러로 즉시 다시 계산(낙관적 UI). 같은 command를 Undo/Redo에도 사용한다.
  - 서버: `POST /projects/:id/commands { baseVersion, commands[] }`
    → 검증 → 다시 계산 → **변경된 행만 단일 트랜잭션으로 저장** → 새 version과 diff를 반환
- 동시성은 낙관적 락으로 처리한다(`projects.version`). 충돌하면 409를 반환하고 클라이언트는 최신 상태를 다시 로드한다.
- 서버의 재계산 결과가 항상 정답이다. 클라이언트와 서버가 같은 `packages/scheduler`를 사용하므로 결과가 일치해야 한다.

---

## 5. MVP 기능 범위

### 포함
1. 프로젝트 생성, 목록, 삭제, 멤버(읽기/편집 권한)
2. 그리드 + Gantt 일체형 화면 (좌측 그리드, 우측 타임라인, 세로 스크롤 동기화)
3. 그리드 인라인 편집: 이름, 시작일, 기간, 진척률, 모드, 선행 작업(예: `3FS+2`)
4. 키보드 중심 작성: Enter(새 행), Tab / Shift+Tab(들여쓰기/내어쓰기), 방향키 이동, Ctrl+Z / Ctrl+Y
5. Gantt 조작: 막대를 드래그해 이동하거나 기간 조절, 막대 끝을 끌어 의존성 연결, 의존성 선 클릭 후 삭제
6. 줌 단계: 일 / 주 / 월. 오늘 표시선, 주말·공휴일 음영
7. 마일스톤, 진척률 표시, 선행 조건 위반 경고 표시(manual 작업)
8. Excel 내보내기 (exceljs)
9. 작업 1,000개에서 스크롤과 편집이 끊기지 않을 것 (그리드와 Gantt 모두 가상화)

### 제외 (나중에)
리소스, Baseline, FF/SF 의존성, 제약조건, 다중 캘린더, 실시간 협업, .mpp, PDF, 포트폴리오 뷰

---

## 6. 개발 순서

- **Phase 0 — 기반 (리뷰 필요)**
  모노레포 셋업, lint/format, docker compose(Postgres), `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN.md`
- **Phase 1 — 스케줄러 (리뷰 필요)**
  `packages/scheduler`: 근무일 캘린더, 위상 정렬, 순환 검출, forward pass(FS/SS/lag), 롤업, 증분 계산.
  단위 테스트에 더해 property test를 작성한다.
  - 모든 auto 작업은 선행 조건을 만족해야 한다.
  - 같은 입력은 항상 같은 출력을 낸다.
  - 증분 계산 결과와 전체 재계산 결과가 같아야 한다.
- **Phase 2 — 도메인/DB/API**
  command 정의, zod 검증, Drizzle 스키마와 마이그레이션, command 엔드포인트, 낙관적 락, 통합 테스트
- **Phase 3 — 그리드 편집 UX**
  가상화된 그리드, 인라인 편집, 키보드 조작, Undo/Redo
- **Phase 4 — Gantt 렌더링과 드래그**
  SVG 막대, 의존성 선(직각 경로), 드래그 이동·리사이즈·연결, 줌
- **Phase 5 — 마무리**
  Excel 내보내기, 권한, CDK 배포 스택, Playwright E2E(작성 → 의존성 → 일정 연쇄 이동 → 저장 → 새로고침 후 유지)

---

## 7. 작업 원칙

- `packages/scheduler`는 프레임워크, 날짜 라이브러리, IO에 의존하지 않는 순수 함수로 작성한다.
- 도메인 규칙을 바꿔야 할 것 같으면 코드를 고치기 전에 `docs/DOMAIN.md` 수정안을 먼저 제안한다.
- 중요한 기술 결정은 `docs/adr/`에 짧게 기록한다.
- 불확실한 부분은 추측해서 구현하지 말고 질문한다. 특히 UX 동작(드래그 시 auto 작업 처리 등)이 그렇다.
- 커밋은 Phase 내 의미 단위로 나눈다. 모든 테스트가 통과해야 다음 Phase로 넘어간다.
