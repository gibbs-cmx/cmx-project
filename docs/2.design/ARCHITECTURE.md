# cmx-project — 구조

계획 · 결정은 `PLAN.md`, 도메인 규칙은 `DOMAIN.md`, 기술 결정 기록은 `adr/`.
이 문서는 "어디에 무엇이 있고 어떻게 흐르는가"만 적는다. Phase 가 진행되면서 실제 구현에 맞춰 고친다.

## 1. 코드 위치와 의존 방향

```
packages/scheduler   @plan/scheduler — 순수 스케줄링 엔진 (근무일 캘린더, 위상 정렬, forward pass, 롤업, 증분 계산)
        ▲
packages/gantt       @plan/gantt — 타입, command 정의 · 적용 · 검증, sortKey, 선행 작업 표기 파서
        ▲                    ▲
apps/server …/gantt/         apps/web
(NestJS 모듈, 저장, 권한)    (그리드 · 타임라인 · 편집 상태)
```

- 화살표는 import 방향이다. 거꾸로는 안 된다.
- `@plan/scheduler` 는 **의존성 0**: 다른 패키지 · 프레임워크 · 날짜 라이브러리 · IO 를 import 하지 않는다.
  `tsconfig` 에서 `lib` 를 es2021 만, `types` 를 빈 배열로 두어 DOM · Node API 를 쓰면 lint 에서 걸린다.
- `@plan/gantt` 는 `@plan/scheduler` 만 import 한다. NestJS · Prisma · React 금지.
- 두 패키지는 빌드 없이 소스를 직접 참조한다 (`main: ./src/index.ts`). 서버는 workspace 의존성 + `tsconfig` paths 로 소스를 읽는다
  (ts-node · Vitest 는 심볼릭 링크를 따라가 `packages/*/src` 를 그대로 변환). 웹은 `next.config.ts` 의 `transpilePackages` 로 같은 소스를 변환한다.
- 테스트는 패키지마다 Vitest (`pnpm test` = turbo 가 전부 돌린다). lint 는 `tsc --noEmit`. `turbo.json` 의 test · lint 는 캐시를 껐다.

## 2. 서버 (`apps/server`, Phase B)

NestJS 11, 배포는 API Gateway + Lambda(`main.ts` 핸들러, webpack 단일 번들 — 9장), 로컬은 같은 앱을 일반 서버로(`localhost.ts`, 4200).
API · DB · 인증 규칙의 상세는 `apps/server/CLAUDE.md`.

```
auth/    로그인 — 모든 이메일을 lab-system 로그인 API 로 확인 (자체 계정 없음). cmx-project JWT 8h
user/    GET users/me
gantt/   GET/POST plans (목록 요약은 저장된 계산값 SQL 집계 — gantt-list.ts), plans/:planId(/update | /delete | /duplicate | /members | /commands)
user/    GET users/me, users/lookup?email= (편집자 지정 — 한 번 로그인한 사용자만)
holiday/ GET holidays?from&to — 공휴일 목록 (일정 문서 holidays 와 같은 표, 엑셀 가져오기 미리보기가 쓴다)
```

lab-system 의 다른 모듈(주간보고 · PSR · 과제 · 팀 …)은 가져오지 않았다.

## 3. 로그인 흐름 (adr/0003-auth-lab-only.md)

```
POST /api/v1/auth/login {email, password}   — 이메일 도메인과 상관없이
  → LabAuthClient.verify  (http: lab-system POST /auth/login → GET /users/me  |  mock: cmx-project users 에 seed 된 개발 사용자 + test1234)
  → users upsert (이메일 기준, 이름만 갱신 — 역할 · 사용 여부는 cmx-project 값) — lab-system 비밀번호 · 토큰은 저장하지 않는다
  → cmx-project JWT {sub, email, name}

이후 요청: Authorization: Bearer <cmx-project JWT> → JwtStrategy 가 users 한 줄을 읽어 비활성이면 401, role 은 DB 의 지금 값
```

사용자 계정은 lab-system 이 관리한다 — 외부 사람도 lab-system 관리자가 lab-system 에 계정을 추가한다. cmx-project 는 계정을 만들지 않는다.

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

| 표                   | 내용                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`              | 사용자. email, name, role(USER/ADMIN), is_active. provider · password_hash 는 더 이상 안 씀                                                           |
| `gantt_plans`        | 일정 문서. 이름, 시작일, `version`(낙관적 락), 소유자, 마지막으로 고친 사람(`updated_by_id`), 삭제 표시                                               |
| `gantt_tasks`        | 작업. `parent_id`, `sort_key`, 모드, 기간, 진척률, 담당(`owner`, 2차), 비고(`note`) · 구분(`category`, 2026-12-01), **계산된 시작일 · 종료일도 저장** |
| `gantt_dependencies` | 의존성. 선행 · 후행 작업, 타입(FS/SS), lag                                                                                                            |
| `gantt_members`      | 일정별 편집자                                                                                                                                         |
| `holidays`           | 공휴일 (공용 1벌, seed upsert — 2025 ~ 2027)                                                                                                          |

- 일정 표 이름은 lab-system 에서 옮긴 그대로 `gantt_*` 로 둔다 (DOMAIN.md 와 같은 이름). API 주소만 `plans` 로 바꿨다.
- lab-system 에 있던 `gantt_plans.project_id`(연결 과제)는 범위 제외로 뺐다.
- 작업 · 의존성 ID 는 클라이언트가 만드는 문자열이다 (`adr/0001-client-generated-ids.md`).
- 날짜는 날짜로 저장한다. 근무일 인덱스는 계산할 때만 쓴다 (`DOMAIN.md` 2장).

## 6. 권한 — 임시 기본값 (미확정, adr/0003-auth-lab-only.md 4장)

`apps/server/.../gantt/gantt-access.ts` (순수 함수)가 일정마다 계산한다.

- 열람: 로그인한 사용자는 모든 일정 (없거나 삭제된 일정만 404)
- 편집(작업 · 의존성 · 이름 · 시작일): 소유자 · 지정 편집자(`gantt_members`) · 관리자
- 관리(삭제 · 편집자 지정): 소유자 · 관리자
- 비활성 사용자는 전부 거절 (JwtStrategy 401)

## 7. 화면 (`apps/web`, Phase C)

Next.js 16 App Router **정적 export**(`output: "export"`, `trailingSlash`) — 서버 없이 S3 + CloudFront 로 배포한다(9장). 로컬 3200.
lab-system web 과 같은 스택: React 19, Tailwind v4 + base-ui(shadcn), React Query + query-key-factory, Zustand, TanStack Virtual, Vitest.
디자인 토큰 · 화면 패턴은 `DESIGN.md`.

```
src/
├── app/
│   ├── layout.tsx            # 글꼴(Pretendard · IBM Plex Mono) + React Query
│   ├── page.tsx              # / → /plans (화면에서 넘긴다)
│   ├── (auth)/login/         # 로그인 — lab-system 이메일 + 비밀번호, 서버 오류 코드별 문구, 개발 모드 시드 계정 빠른 로그인
│   ├── (main)/               # 로그인 필요 — layout = AuthProvider + 사이드바(메뉴 "일정" · 내 이름 · 이메일 · 로그아웃)
│   │   ├── plans/            # 일정 목록(같은 시간축 막대 · 다음 마일스톤 · 지연 · 정렬, 행 ⋯ 메뉴 — features/plan-list) · 새 일정 대화상자
│   │   └── plans/edit/       # 일정 편집 ?id= (동적 세그먼트 없이 쿼리로)
│   └── (print)/plans/print/  # 인쇄용 보기 ?id= — 사이드바 없음, A3 가로 표 + 정적 SVG 간트 (features/plan-export, 편집 화면 코드 안 씀)
├── features/gantt/
│   ├── model/                # 순수 로직 + 편집 스토어 (spec 테스트 28개 파일)
│   │   ├── store.ts          #   Zustand — 문서 · 선택(칸 · 범위 · 여러 행) · 편집 · Undo/Redo · 자동 저장(묶어 보내기) · 409 · 400 처리
│   │   ├── editor-core.ts    #   command 적용 · 역 command · 서버 결과 맞추기 (@plan/gantt 호출) · 저장 묶음(개수 500 · 90KB)
│   │   ├── keymap.ts         #   키 → 조작 (Excel · MS Project 관례: Tab = 옆 칸, Alt+Shift+방향키 = 구조)
│   │   ├── cell-input.ts     #   칸 입력 해석 (기간 2주 · 날짜 1207 · +3 · 종료일 → 기간 · 담당) · 짧은 날짜 표시
│   │   ├── date-picker.ts    #   날짜 칸 달력 계산 (월요일 시작 42칸 · 쉬는 날 · 달 이동)
│   │   ├── selection.ts      #   여러 행 · 칸 범위 선택 → 행 단위 조작 대상
│   │   ├── row-ops.ts        #   여러 행 들여쓰기 · 내어쓰기 · 삭제 · 순서대로 연결 · 연결 끊기 · 옮기기 · 위에 넣을 자리 · 마일스톤으로 · 자동으로 → command 묶음
│   │   ├── clipboard.ts      #   TSV ↔ 칸, 붙여넣기 → command 묶음 (값 해석은 cell-input 규칙)
│   │   ├── timeline.ts       #   눈금 · 막대 좌표 · 의존성 선 경로 (일 · 주 · 월 · 분기) · 홀수 달 밴드 · 달 이름 따라오기 · 막대 이름 안/밖 · 막대 따라가기 · [맞춤] · Ctrl+휠 단계
│   │   ├── task-kind.ts      #   (재디자인) 작업 종류 · 마일스톤 종류 — 구분(category) 우선(기존 종류 이름 · 팔레트 8색), 없으면 이름 추측
│   │   ├── column-widths.ts  #   표 열 너비 — 기본 · 최소/최대 · 내용 맞춤 · 저장 글자 읽기 · CSS 변수 (끄는 중엔 변수만)
│   │   ├── unscheduled.ts    #   (재디자인) 일정 미정(자리표시 값) 판별 · 묶음 · [날짜 지정] 줄
│   │   ├── milestones.ts     #   (재디자인) D-day · 레인 묶음 · 라벨 위/아래 · 다음 마일스톤
│   │   ├── plan-summary.ts   #   (재디자인) 요약 카드 4개 값 · 진척 미입력
│   │   ├── find-filter.ts    #   (P1-2) 필터 조건 · 맞는 작업 · 보이는 행(맞는 것 + 상위, 건 순간 고정) · 고를 값 · 찾기 · 글자 강조
│   │   ├── lateness.ts       #   (P1-4) 지연 근무일 · 시작 지연 · 요약의 하위 지연 수 (DOMAIN 3장)
│   │   ├── critical.ts       #   (P1-5) @plan/scheduler totalFloat 연결 — 문서(EditorView)마다 한 번, 여유 글자
│   │   ├── fill.ts           #   (P1-7) Ctrl+D 아래로 채우기 → command 묶음
│   │   ├── text-width.ts     #   (재디자인) SVG 라벨 폭 어림
│   │   └── drag.ts           #   막대 드래그(이동 · 길이 · 진척률) · 연결 → command
│   └── ui/                   # gantt-editor(머리 · 토스트) · gantt-summary-cards(요약 카드) · gantt-toolbar · gantt-status-bar(상태바) · gantt-split-view(공용 세로 스크롤 · 폭 조절)
│                             #   · gantt-grid · gantt-menu(우클릭 · ⋯ 메뉴 항목) · date-picker(날짜 칸 달력) · shortcut-panel(?) · gantt-timeline(SVG · 레인 · 툴팁) · new-plan-dialog
│                             #   · gantt-tokens(편집 화면 크기 · 종류 색 var()) · gantt-fonts(Inter + Noto Sans KR, next/font)
├── shared/
│   ├── api/                  # http.ts(fetch 래퍼 · 토큰 · 401 → 로그아웃) · api.ts · types.ts(서버 응답 모양) · queries.ts · query-keys.ts · query-client.tsx
│   ├── auth/auth-context.tsx # AuthProvider — 토큰 · 사용자 localStorage, 미로그인 → /login, 들어올 때 users/me 로 새로 받기
│   ├── lib/                  # cn, todayKst(KST 오늘), sidebar-pref(편집 화면 사이드바 펼침 기억)
│   └── ui/                   # button · card · dialog · input · label · logo(COMMAX Project 로고) · search-input · segmented · table
└── widgets/layout/ui/        # sidebar(232px · 편집 화면은 56px 띠) · page-header
```

- **API 주소**: `NEXT_PUBLIC_API_URL`(서버 오리진, 기본 `http://localhost:4200`) + `/api/v1`.
- **로그인**: `POST auth/login` → `{accessToken, user}` 를 localStorage(`cmx-project-token` · `cmx-project-user`)에 둔다.
  모든 요청에 `Authorization: Bearer`. 401(만료 · 비활성) → 토큰을 지우고 `/login/?next=지금 주소`. 로그인 화면은 401 · 403 `LAB_PASSWORD_CHANGE_REQUIRED` · 503 `LAB_AUTH_UNAVAILABLE` 을 각각 다른 문구로 보여 준다.
- **권한 표시**: 목록의 `canEdit`(열람 칩) · 문서의 `canEdit` 를 그대로 쓴다. `canEdit=false` 면 열람 전용 — 입력칸 readOnly, 실행 취소 버튼 · 막대 손잡이 없음, 안내 배너.
  화면에서 막는 것은 UX 이고 실제로는 서버가 403 으로 막는다.
- **편집**: 4장 흐름 그대로. 그리드와 타임라인은 같은 세로 스크롤 상자, 둘 다 보이는 행만 그린다(TanStack Virtual).
- **여러 행 · 복사 · 옮기기 (UX 개선 1차, `docs/design/ux-review.md` P0-3 · 4 · 5 · 8 · 9 · 10)**: 새 command 종류는 없다 —
  한 조작이 만든 command 묶음을 한 번에 적용하므로 실행 취소도 한 번이다(`store.run`). 선택은 지금 칸 + Shift 칸 범위(`rangeAnchor`) +
  행 번호로 고른 행(`rowSelect`) 세 겹이고, 행 단위 조작은 `selectedTaskIds` 가 고른 작업 가운데 상위가 함께 골라지지 않은 것(`topLevelIds`)에 한다.
  복사 · 붙여넣기는 브라우저 `copy` · `paste` 이벤트(선택 칸의 입력칸)로 TSV 를 주고받는다 — 열 순서는 그리드에서 "모드"를 뺀 것.
  붙여넣기는 command 수가 많고 이름이 길 수 있어 저장 묶음을 개수(500, 서버 DTO 상한)와 크기(90KB, 서버 JSON 본문 상한 100KB 아래)로 나눠 보낸다.
  차트는 고른 행이 바뀌면 그 막대가 화면 밖일 때만 가로로 따라가고, 화면 밖 막대는 보이는 창 끝에 ‹ › 를 그린다(보이는 행만 계산).
- **편집 화면 모습 (UX 개선 2차, ux-review.md P0-1 · 2 · 6 · 7, P1-1 · 6 · 14)**: 열 = 이름 · 기간 · 시작 · 종료 · 선행 · 담당 · 진척(`keymap.ts` `COLUMNS`,
  복사 · 붙여넣기도 같은 순서), 모드 열 없음(수동 = 시작 칸 핀, 되돌리기는 메뉴 "자동 일정으로"). Tab 은 `store.tab`(확정 → 옆 칸, 고칠 수 없는 칸 건너뜀,
  `tabOrigin` 으로 Enter 뒤 다음 줄의 처음 칸). 도구 막대 · 우클릭 메뉴 · ⋯ 메뉴는 스토어 동작(`insertTask` · `indent` · `moveRows` · `linkRows` · `unlinkRows` ·
  `milestoneRows` · `resetToAuto` · `deleteRows`)을 부르는 것뿐이고 메뉴 항목은 `gantt-menu.tsx` 한 곳. 우클릭 메뉴 위치 · 단축키 패널 · 달력 초점 요청 · 막대 보기 요청도 스토어
  (`contextMenu` · `helpOpen` · `pickerFocus` · `revealRequest`). 달력은 편집 중인 날짜 칸 아래 포털(`data-gantt-popup` — 그리드 칸의 blur 확정에서 "밖"으로 치지 않는다).
  종료일 입력은 `cell-input` `durationForEnd` 로 기간을 구해 `UpdateTask { duration }` (새 command 없음, DOMAIN 3장). 담당은 `UpdateTask { owner }`.
- **간트 재디자인 (2026-12-01, `docs/design/gantt-redesign-brief.md` · `gantt-redesign-plan.md`)**: 표현만 바꿨다 — 데이터 · API · command 는 그대로.
  머리글 = 달 · 주 + 마일스톤 레인(그리드는 같은 높이에 레인 요약), 높이는 `gantt-tokens.ts` `HEADER_HEIGHT`(110) · 행 36. 마일스톤이 없으면 레인을 빼 50(스토어 `hasMilestones`, 2026-12-01).
  2026-12-01 후속: 구분 열(`UpdateTask { category }`), 비고 편집 상자(`ui/note-editor.tsx`, 스토어 `noteEditor` · `saveNote`), 요약 작업 의존성(연결 손잡이 · 선행 칸 · 붙여넣기, `drag.ts` `linkProblem` 이 `findDependencyCycle` 로 내포 순환까지),
  열 너비(`ui/column-resizers.tsx` + `colWidths`), [맞춤] 스크롤 — 가로 창에만 따르는 계산(음영 · 눈금 · 달 밴드 · 가이드선)을 `useMemo` 로 세로 스크롤과 떼었다. 종류 · 일정 미정 · 요약 값은 모두 `model/` 의 파생값(저장하지 않는다).
  "마일스톤만 보기"는 스토어 상태(`milestonesOnly`)라 `displayRows` 가 거른다 — 키보드 이동 · 선택도 보이는 줄만. 보통 작업을 만들면 모두 보기로 돌아온다.
  레인 클릭은 `revealRows`(접힌 상위 펴고 행 고르기), [날짜 지정]은 `pickStartDate`(시작 칸 편집 → 달력). `M` = `milestoneRows`(keymap `milestone`).
  편집 화면은 처음 열 때 [맞춤]. 글꼴은 편집 화면 상자에만(`gantt-fonts.ts`).
- **UX 개선 P1 편집 (2026-12-01, ux-review.md P1-2 · 4 · 5 · 7 · 8 일부)**: 서버 · command 는 그대로, 모두 화면 계산.
  필터 · 찾기 · 임계 경로 보기는 스토어 상태(`filter` · `filterSnap` · `find` · `showCritical`, 브라우저 탭 메모리 — 다른 일정을 열면 해제). `displayRows` 가 `filterSnap` 으로 거르므로
  키보드 이동 · 선택 · 복사 · 붙여넣기 · 행 조작 모두 보이는 줄만 대상이다. 필터는 Excel 자동 필터처럼 **건 순간의 결과를 고정**(`FilterSnapshot` = 맞은 작업 + 그때 있던 작업) —
  필터 중 고쳐서 조건에서 벗어나도 행이 바로 사라지지 않고, 새로 만든 작업은 보인다. 찾기 `findStep` 은 접힌 상위를 펴고 이름 칸을 고른다(필터 · 마일스톤만 보기로 숨은 작업은 찾지 않는다).
  임계 경로는 `@plan/scheduler` `totalFloat`(앞 계산 결과 + 뒤에서부터, DOMAIN 4.4)를 `model/critical.ts` 가 문서 객체마다 한 번 부른다(그리드 · 타임라인 공용, 1,000행 1~2ms).
  Ctrl+D 는 keymap `fillDown` → `store.fillDown`(칸 범위는 그 열들, 행 선택이면 채울 수 있는 열 전부 · 요약 행 건너뜀 — `rowFillDownCommands`) → `fill.ts` command 묶음 하나(실행 취소 한 번). 진척률 끌기는 `drag.ts` `progress` 손잡이 → `UpdateTask { progress }`.
- lab-system web 에서 옮기지 않은 것: 권한별 메뉴 · 경로 가드, 연결 과제(project) 표시 · 선택, 비밀번호 변경, `@lab/shared` · `@lab/deck`.

## 8. 개발 환경

- 로컬 DB 는 docker (`pnpm db:up`) — 컨테이너 `cmx-project-db`, `localhost:5466`, 개발 DB `cmx_project`, 통합 테스트 DB `cmx_project_e2e`(같은 컨테이너).
  lab-system 컨테이너(5444 · 5455)와 따로다.
- 로컬 개발은 `LAB_AUTH_MODE=mock` — 실제 lab-system 을 부르지 않는다.
- 화면은 `apps/web` 에서 `pnpm dev`(3200) — 로컬 서버(4200)를 본다. 서버 CORS 기본값이 `http://localhost:3200` 이다.
- 통합 테스트: `pnpm test:e2e` (DB 를 띄우고 스키마 push → 실행).

## 9. 배포 (Phase E — 코드 준비, 배포 전)

순서 · 사람이 처음 한 번 할 일 · 되돌리기는 `docs/3.impl/deploy.md`. CDK 코드는 `apps/server/{bin/cdk.ts, lib/}`, 설정은 `apps/server/cdk.json`.

```
project.commax.biz      → CloudFront → 비공개 S3 (apps/web/.static)                 cmx-project-dev-web
project-api.commax.biz  → API Gateway(REST 프록시) → Lambda(Node.js 24, dist/bundle.js) cmx-project-dev-api
                            └ lab-system VPC 앱 서브넷 → lab-system dev RDS 의 cmx_project DB (전용 계정)
                                                    → NAT → Secrets Manager · lab-api.commax.biz(로그인 확인)
```

- **상태 없는 스택 2개만 만든다.** VPC · RDS · Bastion · `*.commax.biz` 와일드카드 인증서(us-east-1) · `commax.biz` 호스팅 영역은 lab-system 것을 참조만 한다
  (`lib/base/lab-system.ts` — lab-system 이 SSM `/lab-system/dev/*` 에 남긴 값을 배포 때 읽는다. lab-system 스택과 CloudFormation 의존이 없다).
- Lambda 는 lab-system 앱 서브넷에 cmx-project 보안 그룹(나가기만)으로 둔다. lab-system RDS 보안 그룹이 앱 서브넷 CIDR 의 5432 를 허용하므로 lab-system 쪽 규칙을 바꾸지 않는다.
- DB 접속은 사람이 만든 비밀 `cmx-project/dev/db`(전용 계정) → `cmx_project` DB 만. JWT 서명 키는 API 스택이 만든다. 둘 다 콜드 스타트 때 Secrets Manager 에서 읽는다.
- API 도메인 인증서는 REGIONAL API 라 서울 리전에 `project-api.commax.biz` 한 장을 API 스택이 만든다 (lab-system 과 같은 방식). 화면(CloudFront)은 와일드카드 재사용.
- API Gateway 계정 단위 CloudWatch 역할(`AWS::ApiGateway::Account`)은 만들지 않는다 (`cloudWatchRole: false`) — 계정 · 리전에 하나뿐이고 lab-system 이 이미 잡았다.
- 번들: `pnpm build:bundle` = `prisma generate` + webpack(`webpack.config.js`, lab-system 과 같다) → `dist/bundle.js` + Prisma 엔진 `libquery_engine-rhel-openssl-3.0.x.so.node` + `schema.prisma`. Lambda 는 x86_64.
- 로컬 → dev DB: `scripts/tunnel-rds.sh`(lab-system Bastion, 로컬 15466) + `.env.dev` → `prisma/_load-env.ts` 가 `STAGE=dev` 면 Secrets Manager 비밀로 `DATABASE_URL` 을 만든다.
