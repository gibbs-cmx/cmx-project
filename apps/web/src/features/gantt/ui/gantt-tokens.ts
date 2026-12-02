import type { MilestoneTone, PaletteTone, TaskTone } from "../model/task-kind";

/**
 * Gantt 편집 화면 토큰 — 크기 · 종류별 색 (간트 재디자인, docs/design/gantt-redesign-brief.md 1장).
 * 색 값은 globals.css 의 --color-gantt-* 한 곳에 있고, 여기서는 SVG 가 쓰는 var() 이름만 묶는다
 * (이름을 글자 그대로 적는다 — Tailwind 가 소스에서 찾은 변수만 CSS 에 내보낸다).
 * 크기는 가상화 · 좌표 계산이 숫자를 써야 해서 여기 한 곳. DESIGN.md "Gantt 편집 화면 토큰" 과 같게 고친다
 */
export const GANTT_SIZE = {
  /** 행 높이 (A안 30 → 36) */
  rowH: 36,
  /** 왼쪽 표 기본 폭 (경계를 끌어 바꿀 수 있다) */
  leftPaneW: 640,
  /** 머리글 — 위 달 · 아래 주(일 · 월 · 분기) */
  headerMonthH: 28,
  headerWeekH: 22,
  /** 날짜 머리글 바로 아래 마일스톤 레인 */
  milestoneLaneH: 60,
  taskBarH: 20,
  taskBarRadius: 5,
  summaryBarH: 7,
  /** 행 안 마일스톤 다이아몬드 한 변 */
  diamond: 14,
  /** 레인의 다이아몬드 한 변 */
  laneDiamond: 12,
} as const;

/** 머리글 전체 높이 — 날짜 2단 + 마일스톤 레인. 그리드 머리글도 같은 높이 */
export const HEADER_HEIGHT =
  GANTT_SIZE.headerMonthH + GANTT_SIZE.headerWeekH + GANTT_SIZE.milestoneLaneH;
/** 날짜 머리글(레인 위)까지 높이 */
export const DATE_HEADER_HEIGHT = GANTT_SIZE.headerMonthH + GANTT_SIZE.headerWeekH;

/** 구분 팔레트 8색 (이름을 글자 그대로 적는다 — Tailwind 가 찾을 수 있게) */
const PALETTE: Record<PaletteTone, { fill: string; stroke: string; text: string; guide: string }> =
  {
    C0: {
      fill: "var(--color-gantt-cat-0-fill)",
      stroke: "var(--color-gantt-cat-0-stroke)",
      text: "var(--color-gantt-cat-0-text)",
      guide: "var(--color-gantt-cat-0-guide)",
    },
    C1: {
      fill: "var(--color-gantt-cat-1-fill)",
      stroke: "var(--color-gantt-cat-1-stroke)",
      text: "var(--color-gantt-cat-1-text)",
      guide: "var(--color-gantt-cat-1-guide)",
    },
    C2: {
      fill: "var(--color-gantt-cat-2-fill)",
      stroke: "var(--color-gantt-cat-2-stroke)",
      text: "var(--color-gantt-cat-2-text)",
      guide: "var(--color-gantt-cat-2-guide)",
    },
    C3: {
      fill: "var(--color-gantt-cat-3-fill)",
      stroke: "var(--color-gantt-cat-3-stroke)",
      text: "var(--color-gantt-cat-3-text)",
      guide: "var(--color-gantt-cat-3-guide)",
    },
    C4: {
      fill: "var(--color-gantt-cat-4-fill)",
      stroke: "var(--color-gantt-cat-4-stroke)",
      text: "var(--color-gantt-cat-4-text)",
      guide: "var(--color-gantt-cat-4-guide)",
    },
    C5: {
      fill: "var(--color-gantt-cat-5-fill)",
      stroke: "var(--color-gantt-cat-5-stroke)",
      text: "var(--color-gantt-cat-5-text)",
      guide: "var(--color-gantt-cat-5-guide)",
    },
    C6: {
      fill: "var(--color-gantt-cat-6-fill)",
      stroke: "var(--color-gantt-cat-6-stroke)",
      text: "var(--color-gantt-cat-6-text)",
      guide: "var(--color-gantt-cat-6-guide)",
    },
    C7: {
      fill: "var(--color-gantt-cat-7-fill)",
      stroke: "var(--color-gantt-cat-7-stroke)",
      text: "var(--color-gantt-cat-7-text)",
      guide: "var(--color-gantt-cat-7-guide)",
    },
  };

/** 작업 종류별 색 (SVG fill · stroke 용 var()) — 이름 추측 5종 + 구분 팔레트 8색 */
export const TASK_TYPE_COLOR: Record<TaskTone, { fill: string; stroke: string; text: string }> = {
  ...PALETTE,
  ES: {
    fill: "var(--color-gantt-es-fill)",
    stroke: "var(--color-gantt-es-stroke)",
    text: "var(--color-gantt-es-text)",
  },
  PP: {
    fill: "var(--color-gantt-pp-fill)",
    stroke: "var(--color-gantt-pp-stroke)",
    text: "var(--color-gantt-pp-text)",
  },
  UX: {
    fill: "var(--color-gantt-ux-fill)",
    stroke: "var(--color-gantt-ux-stroke)",
    text: "var(--color-gantt-ux-text)",
  },
  SW: {
    fill: "var(--color-gantt-sw-fill)",
    stroke: "var(--color-gantt-sw-stroke)",
    text: "var(--color-gantt-sw-text)",
  },
  DEFAULT: {
    fill: "var(--color-gantt-default-fill)",
    stroke: "var(--color-gantt-default-stroke)",
    text: "var(--color-gantt-default-text)",
  },
};

/** 마일스톤 종류별 색 — TS · PP + 구분 팔레트 (다이아몬드 바탕 = 팔레트 stroke, 칩 = 팔레트 fill) */
export const MILESTONE_COLOR: Record<
  MilestoneTone,
  { fill: string; stroke: string; text: string; chip: string; guide: string }
> = {
  ...(Object.fromEntries(
    Object.entries(PALETTE).map(([k, p]) => [
      k,
      { fill: p.stroke, stroke: p.text, text: p.text, chip: p.fill, guide: p.guide },
    ]),
  ) as Record<
    PaletteTone,
    { fill: string; stroke: string; text: string; chip: string; guide: string }
  >),
  TS: {
    fill: "var(--color-gantt-ms-ts-fill)",
    stroke: "var(--color-gantt-ms-ts-stroke)",
    text: "var(--color-gantt-ms-ts-text)",
    chip: "var(--color-gantt-ms-ts-chip)",
    guide: "var(--color-gantt-ms-ts-guide)",
  },
  PP: {
    fill: "var(--color-gantt-ms-pp-fill)",
    stroke: "var(--color-gantt-ms-pp-stroke)",
    text: "var(--color-gantt-ms-pp-text)",
    chip: "var(--color-gantt-ms-pp-chip)",
    guide: "var(--color-gantt-ms-pp-guide)",
  },
};
