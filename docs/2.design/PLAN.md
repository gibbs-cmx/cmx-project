# cmx-project — 구현 계획

일정(Gantt) 관리 서비스. 작업 작성 → Gantt 시각화 → 의존성 관리. 주소는 `project.commax.biz`.
요구사항 원문은 `docs/1.requirements/gantt-kickoff.md`. **이 문서와 원문이 다르면 이 문서가 우선한다.**

상태: **Phase E 배포 코드 준비 (배포 전)** (2026-12-01 — `docs/3.impl/deploy.md`). Phase C 구현 · 검증 끝 (작업 1,000개 헤드리스 확인까지) (2026-12-01 — 화면: 로그인, 포털 틀, 일정 목록 · 편집 이전, web 단위 테스트 124 통과, 정적 export 빌드, 헤드리스 화면 확인. 같은 날 인증을 lab-system 전용으로 바꿈 — `adr/0003-auth-lab-only.md`). Phase B 완료(2026-12-01). Phase A 완료(2026-12-01). Phase 가 끝날 때마다 멈추고 보고한다.

## 1. 배경

처음에는 lab-system(연구소 업무 시스템) 안의 메뉴로 만들었다 (2026-11-17 ~ 18, Phase 0 ~ 4: 스케줄러, 도메인, API, 표 편집, 차트 · 드래그까지).
그때의 계획 · 결정 기록은 `PLAN-lab-system.md` 에 그대로 두었다 (참고용 — 지금 계획이 아니다).
2026-12-01 사용자가 **별도 프로젝트 · 별도 레포**로 분리하기로 했다. 코드는 lab-system 워크트리 `feature/gibbs/gantt` 의 커밋 전 작업에서 가져온다.

## 2. 확정된 결정 (사용자, 2026-12-01)

- **별도 프로젝트 · 별도 git 레포** `cmx-project`. 주소 `project.commax.biz`.
- **구조는 lab-system 에 맞춘다** — pnpm + Turborepo, Next.js(정적 배포), NestJS on Lambda, Prisma + PostgreSQL, CDK. API 는 GET/POST 만, FK 없음, snake_case 등 관례도 같다.
- **데이터베이스는 논리적으로 분리한다** — lab-system DB 의 표를 읽거나 쓰지 않는다. (같은 RDS 인스턴스 안의 별도 데이터베이스 + 전용 계정으로 할지는 3장.)
- **코맥스 구성원은 기존(lab-system) 계정을 그대로 쓴다.**
- **사용자 관리는 모두 lab-system 에서 한다 (사용자, 2026-12-01).** cmx-project 는 자체 계정을 만들지 않는다 — 외부 사람도 lab-system 관리자가
  lab-system 에 계정을 추가해 주는 방식이다. 모든 로그인을 이메일 도메인과 상관없이 lab-system 로그인 API 로 확인한다. → `adr/0003-auth-lab-only.md` (0002 대체)
- **PSR 일정표 연동 · 과제 연결은 이번 범위에서 뺀다.** `DOMAIN.md` 8장과 "연결된 과제의 PM 도 편집" 규칙은 적용하지 않는다. 필요해지면 API 연동으로 따로 설계한다.
- lab-system 에서 정한 도메인 규칙(Q1 ~ Q7, Q9)과 드래그 UX 는 그대로 가져온다 (`DOMAIN.md` 9장).
- 커밋 · 배포는 사용자가 요청했을 때만.

## 3. 아직 정하지 않은 것 (Phase B 전에 묻는다)

1. ~~**로그인 방식**~~ — **확정 (사용자, 2026-12-01)**: cmx-project 이 자기 사용자 표와 자기 토큰을 갖고, **모든 이메일을 lab-system 로그인 API 로 확인한다** (자체 계정 없음).
   → `adr/0003-auth-lab-only.md` (처음 결정이던 "commax.com 만 연동 · 외부는 자체 계정"의 `adr/0002-auth.md` 를 대체)
2. ~~**외부 사람의 계정**~~ — **확정 (사용자, 2026-12-01)**: lab-system 관리자가 lab-system 에 계정을 추가해 준다. cmx-project 에서는 만들지 않는다.
   남은 질문: lab-system 계정이면 누구나 로그인할 수 있게 둘지, lab-system 쪽 권한으로 제한할지 (지금은 누구나). cmx-project 관리자(ADMIN)를 lab-system 역할에서 정할지 (지금은 cmx-project DB 값).
3. **열람 범위** — lab-system 안에서는 "재직 구성원 전원 열람"이었다. 외부 사람이 들어오면 일정마다 공개 범위가 필요한지 정해야 한다.
   (임시 기본값: 로그인한 사용자는 모든 일정 열람, 편집 = 소유자 · 지정 편집자 · 관리자)
4. **DB 분리 수준** — 제안: 같은 RDS 인스턴스 안의 별도 데이터베이스 `cmx_project` + 전용 DB 계정.
   Phase E 배포 코드는 이 제안을 전제로 짰다 (lab-system dev RDS 를 참조, 새 RDS 없음). 아직 사용자 확정 전.
5. **배포 권한** — 에이전트가 직접 해도 되는 배포 범위 (lab-system 은 dev 의 db push · API · 웹만 허용이었다).

## 4. 구조

```
packages/
  scheduler/   # @plan/scheduler — 순수 스케줄링 엔진. 의존성 0
  gantt/       # @plan/gantt — 타입, command 정의 · 적용 · 검증, sortKey, 선행 작업 표기 파서
apps/
  server/      # (Phase B) NestJS — 로그인, 사용자, 일정 API. Prisma
  web/         # @plan/web — Next.js 정적 export. 로그인, 목록, 편집(표 + 차트)
docs/
  1.requirements/   # 요구사항 원문
  2.design/         # PLAN.md(이 문서), DOMAIN.md, ARCHITECTURE.md, adr/
```

`ARCHITECTURE.md` 는 Phase B 에서 새 구조에 맞게 고쳤다.

## 5. Phase

각 Phase 는 테스트가 모두 통과해야 끝난다. 끝나면 멈추고 보고한다.

- **Phase A — 뼈대와 패키지 (완료)**
  레포 뼈대, `@plan/scheduler`(98 테스트) · `@plan/gantt`(155 테스트) 이전, 설계 문서 이전.
  → 검증: `pnpm lint` · `pnpm test` 통과.
- **Phase B — 서버 (완료)**
  NestJS 뼈대, Prisma 모델(사용자 · 일정 · 작업 · 의존성 · 멤버 · 공휴일), 로그인(3장 1번), 일정 API · command 엔드포인트 · 낙관적 락 이전, 공휴일 seed, 로컬 docker DB.
  → 검증: 단위 테스트(서버 30) + 로컬 DB 통합 테스트(53).
  표 이름은 `gantt_*` 그대로, API 주소는 `plans`. 외부 계정은 `POST /admin/users` 만 (비밀번호 변경 · 초대 · 잠금은 Phase D).
  → 2026-12-01 인증 전략 변경(`adr/0003-auth-lab-only.md`)으로 자체 계정 로그인 · `POST /admin/users` · 도메인 분기 · LOCAL 열람 분기를 없앴다 (단위 25 · 통합 49 로 바뀜).
- **Phase C — 화면 (구현 · 검증 끝)**
  Next.js 뼈대, 로그인 화면, 포털 틀, 일정 목록 · 편집 화면(표 + 차트 + 드래그) 이전.
  → 검증: 화면 캡처 + 작업 1,000개 스크롤 · 편집.
  한 것: web 단위 테스트(옮긴 spec 6개 파일 124), lint(eslint + tsc), 정적 export 빌드, 헤드리스 chromium 으로 로그인 오류 · 로그인 · 일정 만들기 ·
  작업 입력 · 의존성 · 막대 드래그 · Undo · 새로고침 유지 · 열람 전용(편집자 아닌 사용자) · 로그아웃 확인.
  작업 1,000개(요약 160 · 3단 들여쓰기 · 의존성 1,118) 헤드리스 확인 (2026-12-01, 정적 빌드): 열기 56~86ms(GET 문서 15~17ms, 310KB), 스크롤 · 막대 드래그 중 프레임 16.7ms 유지
  (CPU 4배 느리게 해도 33ms 넘는 프레임 0~1), 가운데 행 기간 수정 → 아래 작업 반영 16ms(CPU 4배 56ms), 저장 요청 40~70ms(바뀐 작업 514개). 이름 칸 · 행 번호 가로 고정(sticky), 깊은 WBS 줄바꿈 수정.
  사람이 실제 브라우저 · 트랙패드로 확인하는 것은 남았다 (6장).
- **Phase D — 외부 사용자 · 공유**
  외부 계정, 초대, 일정별 공개 범위 · 멤버 관리 화면 (3장 2 · 3번 결정대로).
  → 외부 사람의 계정은 lab-system 이 만든다(3장 2번)고 정해져 **계정 · 비밀번호 · 초대 계정 만들기는 이 Phase 에서 빠진다.** 남는 것은 일정별 공개 범위 · 멤버(편집자) 관리 화면.
- **Phase E — 배포 (코드 준비 · 배포 전)**
  CDK(API Gateway + Lambda, S3 + CloudFront), `project.commax.biz`. 상태가 있는 자원(DB · 도메인 · 인증서)은 사람이 한다.
  2026-12-01 코드만 준비했다 — **배포 · bootstrap · DB 만들기는 한 번도 하지 않았다.** 순서 · 사람이 할 일은 `docs/3.impl/deploy.md`.
  - 상태 없는 스택 2개만: `cmx-project-dev-web`(S3 + CloudFront + `project.commax.biz`) · `cmx-project-dev-api`(Lambda Node.js 24 + API Gateway + `project-api.commax.biz`).
  - VPC · RDS · Bastion · `*.commax.biz` 인증서는 lab-system 것을 **참조만** (SSM `/lab-system/dev/*`, 인증서 ARN 은 `cdk.json` 에 사람이 채운다).
    DB 는 lab-system dev RDS 안의 별도 DB `cmx_project` + 전용 계정 — 3장 4번 제안대로 가정했다 (**사용자 미확정**).
  - Lambda 는 lab-system 앱 서브넷에 둔다 — lab-system RDS 보안 그룹이 앱 서브넷 CIDR 을 허용해 lab-system 쪽 변경 없이 닿는다.
  - 확인한 것: 번들(webpack) 빌드, 번들 핸들러를 Lambda Node.js 24 컨테이너(x86_64, rhel 엔진)에서 로컬 docker DB 로 호출,
    자격 증명 없이 더미 계정 · 더미 호스팅 영역으로 합성. 남은 것: 실제 `cdk synth`(호스팅 영역 조회) · 배포 · 배포 뒤 화면 확인.
- **Phase F — 마무리**
  Excel 내보내기, Playwright E2E.

- **UX 개선 P1 목록 · 내보내기 (구현 · 검증 끝, 2026-12-01 — 커밋 전)** — P1-13 목록 요약(같은 시간축 막대 · 다음 마일스톤 · 지연 칩 · 정렬, 서버 SQL 집계 일정 50 · 작업 1,980개 6ms) · P1-11 행 ⋯ 메뉴(이름 · 시작일 · 편집자(이메일) · 링크 · 복제(`POST plans/:id/duplicate`) · 삭제(표시만)) · P1-9 Excel 내보내기(가져오기와 왕복, `features/plan-export`) · 인쇄용 보기(`/plans/print?id=`). `gantt_plans.updated_by_id` 추가.
- **UX 개선 P1 편집 (구현 · 검증 끝, 2026-12-01 — 커밋 전, DOMAIN 수정안 2 사용자 확인 대기)** — `docs/design/ux-review.md` P1-2 찾기 · 필터(Ctrl+F, 담당 · 구분 · 상태 · 기간, 필터 중 띠) ·
  P1-4 지연 표시(DOMAIN 3장 "지연") · P1-5 임계 경로(`@plan/scheduler` `totalFloat`, DOMAIN 4.4 — 저장 안 함, 1,000행 1~2ms) · P1-7 Ctrl+D 아래로 채우기 · P1-8 일부 진척률 끌기(5% · Shift 1%).
  서버 · DB 변경 없음. 열 켜고 끄기(P1-3 나머지) · 차트 키보드(P1-8 나머지) · 채우기 손잡이 끌기는 범위 밖.
- **재디자인 후속 (구현 · 검증 끝, 2026-12-01 — 커밋 전)** — 왼쪽 표 640 · 마일스톤 없으면 레인 없음 · 작업 구분(`gantt_tasks.category` 추가, DOMAIN 3장 수정안) · 비고 쪽지 · 편집 상자 · 요약 작업 의존성 화면 · 일정 미정 좁힘 · [맞춤] 1,000행 스크롤(CPU 4배 33ms 넘는 프레임 11~23 → 0~2) · 열 너비 조절.
- **간트 재디자인 (구현 · 검증 끝, 2026-12-01 — 커밋 전)** — 사용자가 준 지시서(`docs/design/gantt-redesign-brief.md`, Claude Design 시안)대로 마일스톤 레인 · 가이드선 · 마일스톤만 보기 · M 키 · 종류 색 막대 · 일정 미정 [날짜 지정] · 분기 확대 · 요약 카드 · WBS 번호 · 36px 행 · Inter + Noto Sans KR. 화면만(서버 · packages 변경 없음). 계획 · 실제와 다른 점은 `docs/design/gantt-redesign-plan.md`.
- **가독성 A안 (구현 · 검증 끝, 2026-12-01)** — 사용자가 `docs/design/legibility-review.md` 의 A(차분한 안)를 골랐다: 작업 막대 cobalt 테두리 · 요약 행 띠 · 핀 작고 옅게 · 빈 칸 "—" 없앰 · 0% 막대 없앰 · 기간 숫자만 · 요일 muted · 행 선 line · ‹ › 고른 행만 · 처음 위치 오늘 1주 전 등. 화면만(서버 · packages 변경 없음). DESIGN.md 문구 + `weekend` 토큰 하나 추가.
- **UX 개선 2차 (구현 · 검증 끝, 2026-12-01)** — 사용자가 목업 추천안을 모두 승인: P0-1(접힌 사이드바 · 30px 행 · 열 구성 · 짧은 날짜 · 모드 열 → 핀) · P0-2(Tab = 옆 칸, Alt+Shift+→/← 들여쓰기) · P0-6(도구 막대 · 우클릭 메뉴 · 단축키 패널 · 요약 띠) · P0-7(달력 · 짧은 입력) · P1-1(담당 — `gantt_tasks.owner` 열 추가) · P1-6(종료일 → 기간, DOMAIN 3장) · P1-14(COMMAX Project 이름 · 로고, 로그인 · 목록 · 빈 화면). 찾기 · 필터 · 열 너비 · 임계 경로 · 지연 · 채우기 · 기준선 · 내보내기 · 링크 복사는 범위 밖.
- **UX 개선 1차 (구현 · 검증 끝, 2026-12-01)** — `docs/design/ux-review.md` 의 사용자 결정이 필요 없는 P0(3 여러 행 선택 · 4 복사 · 붙여넣기 · 5 행 옮기기 · 8 막대 찾기 · 9 선 강조 · 10 삭제 확인 창 없애기). 화면만 바꿨다(서버 · packages 변경 없음). 남은 P0(1 · 2 · 6 · 7)은 사용자 결정 대기.

## 6. 남은 일 (이전 계획에서 이어짐)

- 2028년 공휴일 — seed 는 2025 ~ 2027 만 있다 (2028 월력요항은 2027-06 발표).
- 사람이 확인해야 하는 것: 한글 IME 입력, 실제 마우스 · 트랙패드 드래그, 드래그 중 창 포커스 전환.
- lab-system 에서 QA 가 남긴 것: 의존성 선의 세로 구간이 사이 행 막대를 지남, 차트 키보드 조작 없음, 월 줌 공휴일 음영.
