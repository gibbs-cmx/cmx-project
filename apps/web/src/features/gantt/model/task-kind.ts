/**
 * 작업 종류 · 마일스톤 종류 — 막대 · 다이아몬드 색과 범례 이름 (간트 재디자인, 지시서 1장). 순수 함수.
 *
 * 1) 작업의 **구분(`category`)** 값이 있으면 그 값으로 정한다 (2026-12-01 — 사용자가 색을 정하게).
 *    - 기존 종류 이름(ES · PP · UX · UI/UX · SW · 기타, 마일스톤은 TS · Test Sample · PP · PP Sample)과 같으면 그 색
 *    - 그 밖의 값은 값의 글자에서 정해지는 고정 팔레트 8색(C0~C7) 가운데 하나 — 같은 값이면 언제나 같은 색
 *    - 대소문자 · 앞뒤 공백은 가리지 않는다 ("hw" = "HW ")
 * 2) 구분이 비어 있으면 예전처럼 이름에서 추측한다 (특정 일정의 이름 규칙 — 다른 일정은 대부분 DEFAULT(회색) · TS).
 */

export type TaskType = "ES" | "PP" | "UX" | "SW" | "DEFAULT";
export type MilestoneType = "TS" | "PP";

/** 구분 값에서 정한 팔레트 색 (차가운 계열 8색, 토큰 `--color-gantt-cat-N-*`) */
export const PALETTE_TONES = ["C0", "C1", "C2", "C3", "C4", "C5", "C6", "C7"] as const;
export type PaletteTone = (typeof PALETTE_TONES)[number];

export type TaskTone = TaskType | PaletteTone;
export type MilestoneTone = MilestoneType | PaletteTone;

/** 작업 종류 — 앞의 규칙이 먼저 (ES → PP → UI/UX → SW/Development → DEFAULT) */
export function taskTypeOf(name: string): TaskType {
  if (/^ES\b/i.test(name)) return "ES";
  if (/^PP\b/i.test(name)) return "PP";
  if (/UI\/?UX/i.test(name)) return "UX";
  if (/SW|Development/i.test(name)) return "SW";
  return "DEFAULT";
}

/** 마일스톤 종류 — PP 로 시작하면 PP Sample, 아니면 Test Sample */
export function milestoneTypeOf(name: string): MilestoneType {
  return /^PP/i.test(name) ? "PP" : "TS";
}

/** 툴팁 · 요약 카드에 쓰는 이름 */
export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  ES: "ES",
  PP: "PP",
  UX: "UI/UX",
  SW: "SW",
  DEFAULT: "기타",
};

/** 이름 추측 마일스톤의 이름 (툴팁) */
export const MILESTONE_TYPE_LABEL: Record<MilestoneType, string> = {
  TS: "Test Sample",
  PP: "PP Sample",
};

/** 구분 값 — 앞뒤 공백을 지우고 비면 null */
export function categoryOf(task: { category?: string | null }): string | null {
  const c = task.category?.trim() ?? "";
  return c === "" ? null : c;
}

/** 글자 → 팔레트 색 (FNV-1a 32비트, 대소문자 무시). 같은 값 = 같은 색 */
export function paletteToneOf(value: string): PaletteTone {
  const s = value.trim().toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return PALETTE_TONES[h % PALETTE_TONES.length]!;
}

const TASK_TYPE_NAMES: Record<string, TaskType> = {
  ES: "ES",
  PP: "PP",
  UX: "UX",
  "UI/UX": "UX",
  UIUX: "UX",
  SW: "SW",
  기타: "DEFAULT",
};

const MILESTONE_TYPE_NAMES: Record<string, MilestoneType> = {
  TS: "TS",
  "TEST SAMPLE": "TS",
  PP: "PP",
  "PP SAMPLE": "PP",
};

export interface Kind<T> {
  tone: T;
  /** 범례 · 툴팁 · 요약 카드에 쓰는 이름 — 구분 값이면 그 글자 */
  label: string;
  /** 구분 값에서 정했으면 그 값 (이름 추측이면 null) */
  category: string | null;
}

/** 작업 종류 — 구분 우선, 없으면 이름 추측 */
export function taskKindOf(task: { name: string; category?: string | null }): Kind<TaskTone> {
  const category = categoryOf(task);
  if (category === null) {
    const tone = taskTypeOf(task.name);
    return { tone, label: TASK_TYPE_LABEL[tone], category: null };
  }
  const tone = TASK_TYPE_NAMES[category.toUpperCase()] ?? paletteToneOf(category);
  return { tone, label: category, category };
}

/** 마일스톤 종류 — 구분 우선, 없으면 이름 추측 */
export function milestoneKindOf(task: {
  name: string;
  category?: string | null;
}): Kind<MilestoneTone> {
  const category = categoryOf(task);
  if (category === null) {
    const tone = milestoneTypeOf(task.name);
    return { tone, label: MILESTONE_TYPE_LABEL[tone], category: null };
  }
  const tone = MILESTONE_TYPE_NAMES[category.toUpperCase()] ?? paletteToneOf(category);
  return { tone, label: category, category };
}
