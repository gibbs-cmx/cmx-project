# ADR 0001 — 작업 · 의존성 ID 는 클라이언트가 만든다

- 날짜: 2026-11-17
- 상태: 채택

## 배경

lab-system 의 표는 모두 `Int` 자동 증가 PK 를 쓴다. Gantt 편집은 낙관적 UI 다 — 화면이 command 를 먼저 적용해 그리고, 서버에는 나중에 보낸다.
새 작업을 만들고 응답이 오기 전에 그 작업에 의존성을 걸거나 들여쓰기를 하려면, 서버가 ID 를 주기 전에 ID 가 있어야 한다.
Undo/Redo 도 같다 — 지운 작업을 되살릴 때 같은 ID 여야 그 뒤 command 가 맞는다.

## 결정

`gantt_tasks` · `gantt_dependencies` 의 PK 는 **클라이언트가 만드는 문자열 ID** 로 한다. `gantt_plans` 등 나머지 표는 관례대로 `Int` 자동 증가.

## 결과

- 임시 ID → 서버 ID 로 바꿔 끼우는 단계가 없어 command 를 그대로 재생할 수 있다.
- lab-system 관례와 다르다. Gantt 표에만 적용한다.
- 서버는 ID 형식과 일정 안 중복을 검증해야 한다 (ID 생성 방식은 Phase 2 에서 정한다).
