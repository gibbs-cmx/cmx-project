/** 값 범위 · 형식 — CONTRACT-phase2 (모양 검사와 적용이 함께 쓴다) */

export const ID_MAX_LENGTH = 36;
export const NAME_MAX_LENGTH = 200;
export const OWNER_MAX_LENGTH = 40;
export const NOTE_MAX_LENGTH = 2000;
export const CATEGORY_MAX_LENGTH = 20;
export const DURATION_MAX = 10_000;
export const LAG_LIMIT = 10_000;
export const SORT_KEY_MAX_LENGTH = 255;

const ID_RE = /^[A-Za-z0-9_-]{1,36}$/;

/** 작업 · 의존성 id — 1~36자 [A-Za-z0-9_-] */
export function isValidId(value: unknown): value is string {
  return typeof value === "string" && ID_RE.test(value);
}

/** NUL(\u0000) 또는 짝이 없는 서러게이트 — PostgreSQL text 에 넣을 수 없거나 UTF-8 로 바꿀 수 없는 글자 */
const UNSTORABLE_RE =
  /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * DB(PostgreSQL text)에 그대로 저장할 수 있는 글자만 있는가 — NUL 과 짝이 없는 서러게이트를 거부한다.
 * 줄바꿈 · 탭 · 이모지(짝이 맞는 서러게이트) 같은 그 밖의 글자는 받는다. 길이는 보지 않는다 (서버가 일정 이름에도 쓴다).
 */
export function isStorableText(value: string): boolean {
  return !UNSTORABLE_RE.test(value);
}

/** 작업 이름 — 0~200자, 저장할 수 있는 글자만 */
export function isValidName(value: unknown): value is string {
  return typeof value === "string" && value.length <= NAME_MAX_LENGTH && isStorableText(value);
}

/** 담당 — 1~40자, 저장할 수 있는 글자만 (빈 글자는 "없음"이 아니라 오류 — 없음은 null) */
export function isValidOwner(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= OWNER_MAX_LENGTH &&
    isStorableText(value)
  );
}

/** 비고 — 1~2000자, 저장할 수 있는 글자만. 줄바꿈 허용 (빈 글자는 오류 — 없음은 null) */
export function isValidNote(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= NOTE_MAX_LENGTH &&
    isStorableText(value)
  );
}

/** 구분 — 1~20자, 저장할 수 있는 글자만 (빈 글자는 오류 — 없음은 null) */
export function isValidCategory(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= CATEGORY_MAX_LENGTH &&
    isStorableText(value)
  );
}

export function isValidDuration(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= DURATION_MAX;
}

export function isValidProgress(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;
}

export function isValidLag(value: unknown): value is number {
  return (
    Number.isInteger(value) && (value as number) >= -LAG_LIMIT && (value as number) <= LAG_LIMIT
  );
}
