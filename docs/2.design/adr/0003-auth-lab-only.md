# ADR 0003 — 모든 로그인은 lab-system 계정으로 (자체 계정 없음)

- 날짜: 2026-12-01
- 상태: 채택 (사용자 결정 2026-12-01). `0002-auth.md` 를 대체한다. 열람 · 편집 권한은 **임시 기본값 — 미확정** (아래 4장)

## 배경

`0002-auth.md` 는 `commax.com` 이메일만 lab-system 로그인 API 로 확인하고, 외부 사람은 cmx-project 자체 계정(LOCAL, bcrypt)으로 두었다.
사용자가 2026-12-01 이를 바꿨다 — **"사용자 관리는 모두 lab-system 에서 한다."**
cmx-project 는 자체 계정을 만들지 않는다. 외부 사람도 lab-system 관리자가 lab-system 에 계정을 추가해 주는 방식이다.

## 결정

1. **모든 로그인을 lab-system 로그인 API 로 확인한다 — 이메일 도메인과 상관없다.**
   - `POST {LAB_AUTH_URL}/auth/login {email, password}` → 성공하면 받은 토큰으로 `GET {LAB_AUTH_URL}/users/me` 를 불러 이름을 읽는다.
   - 확인되면 cmx-project `users` 에 upsert(이메일 기준 — 이름만 lab-system 값으로 갱신, 역할 · 사용 여부는 cmx-project 값 유지) → cmx-project JWT(8시간) 발급.
   - **lab-system 비밀번호와 토큰은 저장하지 않는다** (요청 처리 중에만 쓰고 버린다).
2. **cmx-project 는 자기 사용자 표(`users`)와 자기 JWT 를 그대로 갖는다.** `users` 는 일정 소유자 · 편집자 참조용이고, 모든 API 는 cmx-project 토큰으로만 통과한다.
3. **없앤 것**: 자체(LOCAL) 계정 로그인(bcrypt 비교), `POST /admin/users`(외부 계정 만들기), `LAB_AUTH_DOMAINS` 도메인 분기, `bcryptjs` 의존성,
   "LOCAL 사용자는 자기 일정만 본다"는 열람 분기, 관리자 전용 가드(`AdminGuard` — 쓰는 곳이 없어졌다).
4. **DB 열은 지우지 않는다.** `users.provider` · `users.password_hash` 는 스키마에 그대로 두고(`///` 주석에 "더 이상 쓰지 않음 — 삭제는 사람과 상의") 코드에서 읽지 않는다.
   `provider` 는 NOT NULL 이라 새 행에만 `LAB` 을 넣는다. 예전에 만든 LOCAL 행(비밀번호 해시가 있어도)은 그대로 두고, 그 비밀번호로는 들어갈 수 없다 —
   그 이메일도 lab-system 이 확인해야 들어오고, 들어오면 같은 행(id)을 쓴다. API 응답(`users/me`, 로그인의 `user`)에서 `provider` 를 뺐다.
5. **관리자(`users.role = ADMIN`)는 cmx-project 의 값이다** — 지금처럼 lab-system 역할과 맞추지 않는다 (로그인 때 역할을 바꾸지 않는다).
   lab-system `/users/me` 응답에는 `role`(ADMIN/MEMBER) · `access`(역할 · 권한) 가 있어 맞출 수는 있지만, 맞출지는 정하지 않았다 (아래 "열린 질문").
   지금 관리자를 정하는 방법은 DB 의 `users.role` 을 직접 바꾸는 것뿐이다 (로컬은 seed 의 `dev-admin@commax.com`).

### 실패 응답 (0002 와 같다)

| 경우                                                         | 응답                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| lab-system 이 거절 (틀림 · 잠김 · 퇴사 · 없는 계정, 401)     | 401 — lab-system 의 안내 문구 그대로 (없으면 기본 문구)                 |
| lab-system 임시 비밀번호 상태 (`user.passwordChanged=false`) | 403 `LAB_PASSWORD_CHANGE_REQUIRED` — lab-system 에서 먼저 바꾸라는 안내 |
| lab-system 에 닿지 못함 · 5xx · 응답 모양이 다름 · 8초 초과  | 503 `LAB_AUTH_UNAVAILABLE`                                              |
| cmx-project 에서 비활성(`is_active=false`)인 사용자          | 401 (이미 받은 토큰도 다음 요청부터 401)                                |

lab-system 응답 모양은 lab-system `apps/server` 의 auth 컨트롤러 · `toUserResponse` · users/me 를 읽고 맞췄다 (2026-12-01).
lab-system 쪽이 바뀌면 `apps/server/.../auth/lab-auth.client.ts` 의 `HttpLabAuthClient` 만 고친다.

### 테스트 · 개발에서 실제 lab-system 을 부르지 않는다 (0002 와 같다)

- lab-system 호출은 `LabAuthClient` 인터페이스 뒤에 있다.
- `LAB_AUTH_MODE=mock`(로컬 개발): 부르지 않고, cmx-project `users` 에 있는 사용자(seed 된 개발 계정)를 고정 개발 비밀번호 `test1234` 로 통과시킨다.
  **`NODE_ENV=production` 이거나 Lambda(`AWS_LAMBDA_FUNCTION_NAME`)면 앱이 시작하지 않는다.**
- 단위 테스트는 가짜 fetch, 통합 테스트는 테스트가 띄운 로컬 가짜 lab-system(127.0.0.1)만 부른다. 통합 테스트 안전장치가 로컬이 아닌 lab-system 주소를 거절한다.

## 4. 권한 — 임시 기본값 (미확정)

- 역할 `users.role` = `USER | ADMIN` (cmx-project 값).
- **열람**: 로그인한 사용자는 모든 일정. (0002 의 "LOCAL 사용자는 소유 · 편집자 일정만"은 없앴다 — 사용자가 모두 lab-system 계정이다.)
- **편집**: 소유자 · 지정 편집자(`gantt_members`) · 관리자. **관리(삭제 · 편집자 지정)**: 소유자 · 관리자.
- **일정 만들기**: 로그인한 누구나 (만든 사람이 소유자).
- 비활성 사용자는 전부 거절.
- 없는 일정 · 삭제된 일정은 404, 볼 수는 있지만 편집 권한이 없으면 403.

## 결과

- 사용자 계정 · 비밀번호 · 잠금 · 퇴사는 모두 lab-system 이 관리한다. cmx-project 에는 비밀번호 변경 · 초대 · 잠금 기능이 필요 없다.
- lab-system 이 내려가 있으면 아무도 새로 로그인할 수 없다 (이미 받은 cmx-project 토큰은 8시간 동안 그대로).
- lab-system 에서 퇴사 · 삭제된 사람은 다음 로그인부터 막히지만, 그 전에 받은 cmx-project 토큰은 만료(8시간)까지 쓸 수 있다.
- 사용자를 이메일로 맞추므로 lab-system 에서 이메일이 바뀌면 cmx-project 에는 새 사용자로 생긴다.

## 열린 질문 (사용자 확인 필요)

1. lab-system 계정이면 누구나 cmx-project 에 로그인할 수 있게 둘지, lab-system 쪽 권한(역할 · `access`)으로 제한할지. 지금은 누구나 된다.
2. cmx-project 관리자(`ADMIN`)를 lab-system 의 역할 · 권한에서 정할지, 지금처럼 cmx-project DB 값으로 둘지.
3. `users.provider` · `users.password_hash` 열을 언제 지울지 (지금은 남겨 두었다).
