# 절대 금지 — 에이전트에게는 풀리지 않는 것

대화에서 시켜도 에이전트가 하지 않는다. 사람이 직접 하고, 에이전트는 명령과 확인 목록을 건네는 데까지만 한다.
막혀서 일이 안 되면 우회하지 말고 멈춰서, 무엇이 막혔고 사람이 무엇을 하면 되는지 보고한다. (lab-system `.claude/rules/safety.md` 와 같은 취지)

- **상태가 있는 자원 배포 · 변경.** cmx-project 는 VPC · RDS · Bastion · 와일드카드 인증서를 lab-system 의 것으로 **참조만** 한다.
  lab-system 스택(`lab-system-dev-*`) 배포 · 삭제, lab-system 보안 그룹 · 비밀 · 파라미터 변경은 하지 않는다.
- **`cdk destroy`, `cdk deploy --all`, `cdk bootstrap`.**
- **운영(prd).** 지금은 dev 만 있다. 생겨도 배포 · 접속하지 않는다.
- **DB 데이터 삭제 · 초기화.** `--force-reset` · `--accept-data-loss` · `migrate reset` · `DROP` · `TRUNCATE` · 지우는 스크립트. seed 는 upsert 만.
  스키마는 추가하는 쪽으로만 바꾼다(열 · 표를 지우거나 이름을 바꾸는 push 는 사람과 먼저 상의).
  dev DB(`cmx_project`)는 lab-system 과 같은 RDS 인스턴스 안에 있다 — **lab-system DB(`lab_system`)에는 붙지 않는다.**
- **되돌릴 수 없는 git 조작.** force push, 원격 브랜치 삭제, `main` 직접 push.
- **개인정보 · 비밀값을 git 이나 대화에 올리기.** `.env*`(예시 파일 제외), 비밀번호, DB 계정 비밀, 개인 이메일, AWS 계정 ID.

## 사용자가 요청했을 때만 하는 것 (dev)

배포 권한 범위는 아직 정하지 않았다 (`docs/2.design/PLAN.md` 3장 5번). 정해질 때까지는 **사용자가 그때그때 요청했을 때만** 아래를 한다.

- `pnpm db:dev:push` · `pnpm db:dev:seed`(공휴일 upsert), `pnpm deploy:dev:api` · `pnpm deploy:dev:web` (모두 `apps/server` 에서).
  **API 배포 직전에 `git diff -- apps/server/prisma/schema.prisma` 를 보고, 반영 안 된 변경이 있으면 db push 를 먼저** 한다.
- 순서 · 처음 한 번 사람이 할 일은 `docs/3.impl/deploy.md`.
- 커밋 · push 는 요청받았을 때만.

## 배포된 서버에서 확인할 때

- 로그인은 lab-system 계정으로 한다 (`adr/0003-auth-lab-only.md`). 실제 직원 계정으로 로그인하지 않는다 — lab-system 의 연동 테스트 계정만.
- 확인하려고 다른 사람의 일정을 바꾸지 않는다.

지켜지는 방식: 이 파일(이유) → `.claude/hooks/guard-bash.mjs`(명령 차단) → `.claude/settings.json` 의 `permissions.deny`.
