## 화면 개요

`@plan/web` — Next.js 16 App Router 정적 export(`output: "export"`, `trailingSlash`). 로컬 `pnpm dev` = http://localhost:3200.
구조 · 흐름은 `docs/2.design/ARCHITECTURE.md` 7장, 디자인 토큰 · 화면 패턴은 `docs/2.design/DESIGN.md` (먼저 읽는다).
lab-system web 의 `features/gantt` 를 옮겨 왔다 — 구조 · 관례는 lab-system web 과 같다(FSD 스타일: app / features / shared / widgets).

## 규칙

- **라우트는 동적 세그먼트 없이 쿼리로** (`/plans/edit?id=`) — 정적 배포라 서버 리다이렉트도 없다(`/` → `/plans` 는 화면에서)
- **API 타입은 서버의 실제 응답에 맞춘다** — `shared/api/types.ts` 의 정본은 서버 서비스 반환값(`apps/server/CLAUDE.md` API 표). 서버를 바꾸면 여기도
- 서버 통신은 `shared/api/api.ts` → React Query hook(`queries.ts`, 키는 `query-keys.ts`). 편집 화면의 상태는 Zustand 스토어(`features/gantt/model/store.ts`)가 들고, 처음 문서만 React Query 로 받는다
- 일정 규칙(command 검증 · 적용 · 계산)은 `@plan/gantt` · `@plan/scheduler` 를 부른다 — 화면에서 따로 구현하지 않는다. 서버 결과가 정답
- 키 · 열은 Excel · MS Project 관례 (UX 개선 2차): Tab = 옆 칸, Alt+Shift+→/← = 들여쓰기 · 내어쓰기, Alt+Shift+↑/↓ = 행 옮기기, Insert · Ctrl+Enter = 작업 넣기, `?` = 단축키 패널.
  열 순서는 `keymap.ts` `COLUMNS` 한 곳(복사 · 붙여넣기도 같다 — 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 구분 · 진척). 열 너비는 `model/column-widths.ts`(끄는 중에는 CSS 변수만, 놓을 때 스토어 · localStorage). 비고는 열이 아니라 쪽지 아이콘 · Shift+F2 편집 상자. 도구 막대 · 우클릭 · ⋯ 메뉴는 스토어 동작만 부른다(메뉴 항목은 `ui/gantt-menu.tsx`). 눌러도 안 되는 버튼은 두지 않는다
- 칸 입력 해석(짧은 날짜 · +N · 2주 · 종료일 → 기간 · 담당)은 `model/cell-input.ts` 순수 함수 — 테스트 먼저
- 찾기 · 필터(`model/find-filter.ts`) · 지연(`model/lateness.ts`, DOMAIN 3장) · 임계 경로(`model/critical.ts` → `@plan/scheduler` `totalFloat`, DOMAIN 4.4) · 채우기(`model/fill.ts`)는 순수 함수 + 테스트 (UX 개선 P1).
  필터 · 찾기 · 임계 경로 보기 상태는 스토어에만(탭 메모리, 저장 안 함). 화면 줄은 `displayRows` 가 `filterSnap` 으로 거르니, 새 그리기 코드도 `displayRows` 에 `filterSnap` 을 넘긴다.
  Ctrl/⌘+F 는 `gantt-editor` 의 창 keydown 이 받는다(그리드 keymap 이 아니다 — 편집 중 칸 · 도구 막대에서도 열려야 해서)
- 편집 화면 표현은 **간트 재디자인**(`docs/design/gantt-redesign-brief.md`, DESIGN.md "Gantt 편집 화면 토큰" · 화면 패턴 › 편집) — 그 전 가독성 A안을 바꿨다.
  색 · 크기는 토큰 한 곳(`globals.css` `--color-gantt-*`, `ui/gantt-tokens.ts`)에서만 쓴다. 종류(`task-kind.ts`) · 일정 미정(`unscheduled.ts`) · D-day · 레인(`milestones.ts`) · 요약 카드(`plan-summary.ts`)는 순수 함수(테스트 먼저).
  가독성 A안 때 만든 것 가운데 남은 것: 계산이 드는 표현(처음 가로 위치 `initialScrollLeft` · 화면 밖 ‹ › 대상 `offscreenMarks` · 막대 이름 안/밖 `barLabel` — 재디자인에서 담당 → 이름으로)은
  `model/timeline.ts` 순수 함수(`timeline-legibility.spec.ts`). 화면 표시만 바꾼다 — 복사 · 붙여넣기 글자(`clipboard.ts`)는 그대로
- 여러 행 조작 · 붙여넣기 · 행 옮기기도 command 묶음 하나로 `store.run` 에 넣는다 — 실행 취소 한 번에 통째로 되돌아가야 한다. 묶음을 만드는 순수 함수는 `model/{row-ops,clipboard,selection}.ts`
- 저장 묶음은 개수 500 · JSON 90KB 안에서 나눠 보낸다(`takeBatch`) — 서버 JSON 본문 상한이 100KB 라 넘으면 저장이 500 으로 실패한다
- 엑셀 가져오기(목록 화면 [엑셀에서 가져오기])는 `features/plan-import` — 해석은 `model/*.ts` 순수 함수(머리글 찾기 · 열 연결 · Lv/WBS 구조 · 날짜 → 근무일, 테스트 먼저), 읽기는 `read-excel-file`. 비고 저장은 `NOTE_SUPPORTED` 플래그(서버가 `note` 를 받으면 true)
- 편집 권한은 서버가 준 `canEdit` 로만 판단한다 (화면에서 계산하지 않는다). 화면에서 막는 것은 UX, 실제로는 서버가 403
- 날짜는 `"YYYY-MM-DD"` 문자열, "오늘"은 KST(`shared/lib/date.ts` 의 `todayKst`)
- 토큰 · 사용자는 localStorage(`cmx-project-token` · `cmx-project-user`). 401 이면 `http.ts` 가 지우고 `/login/?next=` 로
- `any` 금지, 파일명 kebab-case, 컴포넌트 PascalCase, Prettier

## 테스트 · 확인

- `pnpm test` — Vitest, `src/**/*.spec.ts` (순수 로직 · 스토어, 화면 렌더링 없음). **테스트를 고쳐서 통과시키지 않는다**
- `pnpm lint` — eslint + `tsc --noEmit`
- `pnpm build` — 정적 export (`out/`)
- 화면을 바꾸면 로컬 서버(4200, `LAB_AUTH_MODE=mock`) + web 을 띄우고 헤드리스 브라우저로 캡처해 확인한다. Playwright 는 레포 의존성에 넣지 않는다(Phase F 에서 정한다)
