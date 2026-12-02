# 간트 화면 디자인 개선 — 작업 지시서 (사용자 제공, 2026-12-01)

> 대상 화면: `/plans/edit?id=:id` (간트 편집 화면)
> 목표: **마일스톤 가시성 강화** + 전반적 가독성 개선. 기능 로직은 유지하고 표현 계층(UI)을 중심으로 변경한다.
> 디자인 시안: Claude Design 캔버스 "NaviComm 간트 디자인 개선" (Main 아트보드)

---

## 0. 작업 원칙

1. 먼저 현재 간트 컴포넌트 구조(표 영역 / 타임라인 영역 / 툴바 / 상태바)를 파악하고, **변경 계획을 짧게 요약한 뒤** 구현한다.
2. 기존 데이터 모델·API·편집 동작(Tab/Enter/들여쓰기, 드래그 등)은 깨지 않는다. 새 필드가 필요하면 **파생값(클라이언트 계산)** 으로 먼저 해결한다.
3. 색상·크기는 하드코딩하지 말고 아래 **디자인 토큰**으로 한 곳에 정의한다 (CSS 변수 또는 theme 객체).
4. 단계별로 커밋 가능하게 진행한다: ① 토큰 ② 마일스톤 ③ 작업 바 ④ 헤더/오버레이 ⑤ 요약·툴바 ⑥ 상태 표시.

---

## 1. 디자인 토큰

```ts
export const ganttTokens = {
  font: `Inter, 'Noto Sans KR', system-ui, sans-serif`, // 숫자는 font-feature-settings: 'tnum'
  color: {
    appBg: "#F5F6F8",
    surface: "#FFFFFF",
    border: "#E5E7EB",
    rowLine: "#F0F1F4",
    text: "#111827",
    textSub: "#374151",
    textMuted: "#6B7280", // muted도 4.5:1 이상 유지
    primary: "#4338CA",
    today: "#DC2626",
    groupRowBg: "#FAFAFB",
    milestoneRowBg: "#FFFBF0",
    milestoneLaneBg: "#FFFDF7",
    monthBand: "rgba(15,23,42,0.025)",
    warn: "#D97706",
  },
  // 작업 종류별 (차가운 계열) — fill: 바 배경, stroke: 테두리/진척, text: 바 안 라벨
  taskType: {
    ES: { fill: "#E0F2FE", stroke: "#0284C7", text: "#075985" },
    PP: { fill: "#EDE9FE", stroke: "#7C3AED", text: "#5B21B6" },
    UX: { fill: "#CCFBF1", stroke: "#0D9488", text: "#115E59" },
    SW: { fill: "#E0E7FF", stroke: "#4F46E5", text: "#3730A3" },
    DEFAULT: { fill: "#F3F4F6", stroke: "#6B7280", text: "#374151" },
  },
  // 마일스톤 종류별 (따뜻한 계열, 밝기도 다르게)
  milestone: {
    TS: {
      fill: "#F59E0B",
      stroke: "#B45309",
      text: "#92400E",
      chip: "#FCD34D",
      guide: "rgba(217,119,6,0.45)",
    },
    PP: {
      fill: "#EA580C",
      stroke: "#9A3412",
      text: "#9A3412",
      chip: "#FDBA74",
      guide: "rgba(234,88,12,0.40)",
    },
  },
  size: {
    rowH: 36,
    leftPaneW: 520,
    headerMonthH: 28,
    headerWeekH: 22,
    milestoneLaneH: 60,
    taskBarH: 20,
    taskBarRadius: 5,
    summaryBarH: 7,
    diamond: 14,
  },
} as const;
```

**작업 종류 / 마일스톤 종류 판별** (새 필드가 없다면 이름 기반 파생):

```ts
const taskTypeOf = (name: string) =>
  /^ES\b/i.test(name)
    ? "ES"
    : /^PP\b/i.test(name)
      ? "PP"
      : /UI\/?UX/i.test(name)
        ? "UX"
        : /SW|Development/i.test(name)
          ? "SW"
          : "DEFAULT";

const milestoneTypeOf = (name: string) => (/^PP/i.test(name) ? "PP" : "TS");
```

> 추후 `task.category` 필드로 대체할 수 있게 함수 하나로 격리할 것.

---

## 2. 마일스톤 (최우선)

### 2-1. 행 안 마일스톤

- 다이아몬드: 14px 정사각형 `rotate(45deg)`, fill/stroke(2px)는 `milestone[type]`, radius 2px
  `box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(180,83,9,.35)`
- 다이아몬드 오른쪽에 **pill 칩**: `날짜(M/D, bold)` + `D-n`(type.text 색). 테두리는 `chip` 색
- 마일스톤 행 전체 배경 `milestoneRowBg` (왼쪽 표 + 타임라인 모두)
- 왼쪽 표의 이름 앞에 작은 다이아몬드 아이콘(9px), 이름은 semibold
- 기간 열은 `0일`, 종료 열은 비움

### 2-2. 마일스톤 레인 (신규)

- 날짜 헤더 바로 아래, 높이 60px, 배경 `milestoneLaneBg`
- 왼쪽 고정 영역: `◆ 마일스톤 · N개 · 다음 D-n` + 범례(Test Sample / PP Sample)
- 타임라인 영역: 가운데 가로선 1개, 그 위에 프로젝트 전체 마일스톤 다이아몬드(12px)
- **클러스터링**: `(날짜, 종류)`가 같으면 하나로 묶음
  - 1개: `3/19 PP · Lobby` / 여러 개: `3/2 TS ×2`
- **라벨 충돌 회피**: 날짜순 정렬 후 인덱스 짝수는 위(top 6px), 홀수는 아래(top 38px)
- 줌 단위가 커지면(분기) 같은 주 단위로 묶도록 클러스터 키를 줌에 따라 바꿀 수 있게 설계
- 레인 아이템 클릭 → 해당 마일스톤 행으로 스크롤 + 행 하이라이트

### 2-3. 마일스톤 가이드선

- 마일스톤 날짜마다 차트 전체 높이의 세로 점선 `1.5px dashed guide색`
- 툴바 토글 `마일스톤 가이드` (기본 ON, aria-pressed)
- 같은 날짜는 1줄만

### 2-4. 기타

- 툴바 `마일스톤만 보기` 토글: 그룹 + 마일스톤 행만 표시
- 단축키 `M`: 선택 행을 마일스톤으로 전환 (상태바 힌트에 추가)
- D-day 계산: `differenceInCalendarDays(date, today)`, 지난 것은 `D+n`

---

## 3. 작업 바 / 그룹 바

- **작업 바**: 높이 20px, 행 중앙 정렬(top 8px), fill + 1px stroke (`taskType`)
  - 진척률은 stroke 색으로 왼쪽부터 채움
  - **라벨 배치**: `barWidth > name.length * 6.6 + 18` 이면 바 안(11px, 600, type.text), 아니면 바 오른쪽 6px 바깥(11px, textSub)
  - 최소 폭 6px
- **그룹 요약 바**: 높이 7px, `#1F2937`, 양 끝에 아래로 향하는 삼각 캡(5px) — MS Project 스타일
- **그룹 행**: 배경 `groupRowBg`, 굵은 이름 + 하위 개수 칩, 접기/펼치기 chevron은 `<button aria-label>`
- **일정 미정 그룹/작업** (시작=종료=프로젝트 시작일 같은 placeholder 데이터): 1일짜리 바 대신
  오늘 위치에 점선 버튼 `일정 미정 · N개 작업 — 날짜 지정` 표시, 표의 날짜는 `—`
  > 판별 기준은 기존 데이터에서 확인 후 결정 (예: `start === end === plan.startDate && duration <= 1`). 가능하면 `isScheduled` 플래그로.
- 호버 툴팁(다크): 종류 색 점 + `종류 · 그룹명`, 기간(시작 → 종료 · n일), 진척, 담당, 연결 마일스톤

---

## 4. 헤더 / 오버레이

- 헤더 2단: 월(28px, 600, `2026년 11월`, 1월에는 연도 표기) / 주(22px, 월요일 날짜, 10px muted)
- **월 밴드**: 홀수 달에 `monthBand` 배경 (차트 전체 높이)
- **오늘선**: 2px `today` 색, 상단에 `오늘 M/D` 라벨 칩
- z-index 순서: 행 배경 < 월 밴드/가이드선 < 바·다이아몬드 < 오늘선(2) < 고정 왼쪽 열(3) < 헤더 고정(4) < 툴팁(20)
- 왼쪽 표는 `position: sticky; left: 0`으로 가로 스크롤 시 고정 (현재 구조가 분리 스크롤이면 세로 스크롤 동기화 유지)
- 행 번호를 WBS 번호로: `1`, `1.1`, `1.2` … (들여쓰기 레벨 기반 계산)

---

## 5. 상단 요약 + 툴바

- 헤더 아래 카드 4개 (auto-fit 그리드, min 240px):
  1. 프로젝트 기간 `26.10.01 → 27.06.18` / `n일 · 작업 n개 · 완료 n`
  2. **다음 마일스톤** (앰버 강조 카드): `D-n`, 이름 ×개수, 날짜·요일, 대상 그룹들
  3. 이번 주 진행 중 작업 수 (+ 종류별 내역)
  4. 확인 필요: `진척 미입력 n건` (시작일 ≤ 오늘 && 진척 0%)
- 툴바 재구성
  - 왼쪽: `+ 작업`, `◆ 마일스톤`(앰버 스타일) | 내어쓰기·들여쓰기·위/아래·연결·삭제 (아이콘 버튼, aria-label 필수)
  - 오른쪽: `마일스톤 가이드` · `마일스톤만 보기` · `기준선` 토글 | 일/주/월/분기 세그먼트 | 오늘 | 맞춤
- 날짜 표기 통일: `26.11.16 월` (tabular-nums)

---

## 6. 상태 표시

- 진척 열: 28px 미니 바 + `n%`
- 시작일이 지났는데 진척 0% → 진척 열에 7px 앰버 점 (`title="시작일이 지났지만 진척 0%"`, `aria-label`)
- 상태바: `작업 n · 완료 n · 끝나는 날` + 단축키 힌트(kbd 스타일): Tab, Enter, M, ?

---

## 7. 성능 / 품질

- 행이 많아질 수 있으므로 **행 가상화** 적용 (TanStack Virtual 권장, 왼쪽 표·타임라인 동일 virtualizer 공유)
- 위치 계산(`x = dayIndex * pxPerDay`, 클러스터, D-day)은 `useMemo`로 묶고 줌/데이터 변경 시에만 재계산
- 날짜 계산은 타임존 이슈 방지 위해 UTC 기준 day index 사용
- 접근성: 모든 컨트롤 `<button>`, 아이콘 버튼 `aria-label`, 토글 `aria-pressed`, 텍스트 대비 4.5:1

---

## 8. 완료 기준 (Acceptance Criteria)

- [ ] 마일스톤 레인에 전체 마일스톤이 표시되고, 같은 날짜·종류는 묶여서 `×n`으로 보인다
- [ ] 레인 라벨이 서로 겹치지 않는다 (위/아래 교차)
- [ ] 마일스톤 행이 배경색·다이아몬드·D-day 칩으로 작업 행과 즉시 구분된다
- [ ] 가이드선 토글이 동작하고, `마일스톤만 보기`가 그룹+마일스톤만 남긴다
- [ ] 작업 바가 종류별 색으로 표시되고, 긴 바는 이름이 바 안에 들어간다
- [ ] 일정 미정 항목이 1일짜리 바가 아니라 `날짜 지정` 버튼으로 보인다
- [ ] 오늘선·월 밴드·WBS 번호·요약 카드 4개가 표시된다
- [ ] 기존 편집 동작(Tab/Enter/들여쓰기/저장/실행 취소)이 그대로 동작한다
- [ ] 500행 이상에서도 스크롤이 부드럽다 (가상화)

## 9. 이번 범위 밖 (후속)

- 의존성 화살표 + 크리티컬 패스 (현재 `선행` 데이터 비어 있음)
- 마일스톤 상태 스타일(예정 / 임박 D-14 / 완료 / 지연)
- 기준선(baseline) 대비 표시
