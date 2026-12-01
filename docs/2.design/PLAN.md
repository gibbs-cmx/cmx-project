# cmx-project — 구현 계획

일정(Gantt) 관리 서비스. 작업 작성 → Gantt 시각화 → 의존성 관리. 주소는 `project.commax.biz`.
요구사항 원문은 `docs/1.requirements/gantt-kickoff.md`. **이 문서와 원문이 다르면 이 문서가 우선한다.**

상태: **Phase B 구현 끝 · 오케스트레이터 검증 대기** (2026-12-01 — 서버, 로그인(adr/0002), 일정 API 이전, 로컬 docker DB, 단위 · 통합 테스트 통과). Phase A 완료(2026-12-01). Phase 가 끝날 때마다 멈추고 보고한다.

## 1. 배경

처음에는 lab-system(연구소 업무 시스템) 안의 메뉴로 만들었다 (2026-11-17 ~ 18, Phase 0 ~ 4: 스케줄러, 도메인, API, 표 편집, 차트 · 드래그까지).
그때의 계획 · 결정 기록은 `PLAN-lab-system.md` 에 그대로 두었다 (참고용 — 지금 계획이 아니다).
2026-12-01 사용자가 **별도 프로젝트 · 별도 레포**로 분리하기로 했다. 코드는 lab-system 워크트리 `feature/gibbs/gantt` 의 커밋 전 작업에서 가져온다.

## 2. 확정된 결정 (사용자, 2026-12-01)

- **별도 프로젝트 · 별도 git 레포** `cmx-project`. 주소 `project.commax.biz`.
- **구조는 lab-system 에 맞춘다** — pnpm + Turborepo, Next.js(정적 배포), NestJS on Lambda, Prisma + PostgreSQL, CDK. API 는 GET/POST 만, FK 없음, snake_case 등 관례도 같다.
- **데이터베이스는 논리적으로 분리한다** — lab-system DB 의 표를 읽거나 쓰지 않는다. (같은 RDS 인스턴스 안의 별도 데이터베이스 + 전용 계정으로 할지는 3장.)
- **코맥스 구성원은 기존(lab-system) 계정을 그대로 쓴다.** 외부 사람의 계정은 아직 정하지 않았다 (3장).
- **PSR 일정표 연동 · 과제 연결은 이번 범위에서 뺀다.** `DOMAIN.md` 8장과 "연결된 과제의 PM 도 편집" 규칙은 적용하지 않는다. 필요해지면 API 연동으로 따로 설계한다.
- lab-system 에서 정한 도메인 규칙(Q1 ~ Q7, Q9)과 드래그 UX 는 그대로 가져온다 (`DOMAIN.md` 9장).
- 커밋 · 배포는 사용자가 요청했을 때만.

## 3. 아직 정하지 않은 것 (Phase B 전에 묻는다)

1. ~~**로그인 방식**~~ — **확정 (사용자, 2026-12-01)**: cmx-project 이 자기 사용자 표와 자기 토큰을 갖고, `commax.com` 이메일만 lab-system 로그인 API 로 확인한다.
   외부 사람은 cmx-project 자체 계정. → `adr/0002-auth.md`
2. **외부 사람** (지금은 임시 기본값으로 구현 — 외부 사용자는 소유 · 편집자 일정만 열람, 계정은 관리자 API 로만 만든다. `adr/0002-auth.md` 4장) — 누가 초대하는가, 무엇을 볼 수 있는가(초대받은 일정만?), 편집도 되는가.
3. **열람 범위** — lab-system 안에서는 "재직 구성원 전원 열람"이었다. 외부 사람이 생기면 일정마다 공개 범위가 필요하다.
   (임시 기본값: LAB 사용자 · 관리자는 모든 일정)
4. **DB 분리 수준** — 제안: 같은 RDS 인스턴스 안의 별도 데이터베이스 `cmx_project` + 전용 DB 계정.
5. **배포 권한** — 에이전트가 직접 해도 되는 배포 범위 (lab-system 은 dev 의 db push · API · 웹만 허용이었다).

## 4. 구조

```
packages/
  scheduler/   # @plan/scheduler — 순수 스케줄링 엔진. 의존성 0
  gantt/       # @plan/gantt — 타입, command 정의 · 적용 · 검증, sortKey, 선행 작업 표기 파서
apps/
  server/      # (Phase B) NestJS — 로그인, 사용자, 일정 API. Prisma
  web/         # (Phase C) Next.js — 목록, 편집(표 + 차트)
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
- **Phase B — 서버 (구현 끝 · 오케스트레이터 검증 대기)**
  NestJS 뼈대, Prisma 모델(사용자 · 일정 · 작업 · 의존성 · 멤버 · 공휴일), 로그인(3장 1번), 일정 API · command 엔드포인트 · 낙관적 락 이전, 공휴일 seed, 로컬 docker DB.
  → 검증: 단위 테스트(서버 30) + 로컬 DB 통합 테스트(53).
  표 이름은 `gantt_*` 그대로, API 주소는 `plans`. 외부 계정은 `POST /admin/users` 만 (비밀번호 변경 · 초대 · 잠금은 Phase D).
- **Phase C — 화면**
  Next.js 뼈대, 로그인 화면, 포털 틀, 일정 목록 · 편집 화면(표 + 차트 + 드래그) 이전.
  → 검증: 화면 캡처 + 작업 1,000개 스크롤 · 편집.
- **Phase D — 외부 사용자 · 공유**
  외부 계정, 초대, 일정별 공개 범위 · 멤버 관리 화면 (3장 2 · 3번 결정대로).
- **Phase E — 배포**
  CDK(API Gateway + Lambda, S3 + CloudFront), `project.commax.biz`. 상태가 있는 자원(DB · 도메인 · 인증서)은 사람이 한다.
- **Phase F — 마무리**
  Excel 내보내기, Playwright E2E.

## 6. 남은 일 (이전 계획에서 이어짐)

- 2028년 공휴일 — seed 는 2025 ~ 2027 만 있다 (2028 월력요항은 2027-06 발표).
- 사람이 확인해야 하는 것: 한글 IME 입력, 실제 마우스 · 트랙패드 드래그, 드래그 중 창 포커스 전환.
- lab-system 에서 QA 가 남긴 것: 의존성 선의 세로 구간이 사이 행 막대를 지남, 차트 키보드 조작 없음, 월 줌 공휴일 음영.
