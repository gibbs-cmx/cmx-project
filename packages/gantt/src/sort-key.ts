/**
 * sortKey — 형제 간 순서를 정하는 fractional index (DOMAIN.md 5.1장). 라이브러리 없이 직접 구현한다.
 *
 * 키는 62진 숫자(0-9A-Za-z, 아스키 순)의 소수부 "0.d1d2d3…" 로 본다. 끝 숫자는 '0' 이 아니다
 * (끝이 0 이면 같은 값의 다른 표기가 생기고, 그 바로 앞에 끼울 자리가 없어진다).
 * 문자열 코드 단위 비교(<)가 곧 수 비교라서 정렬은 그냥 문자열 비교로 한다.
 *
 * - 사이에 끼우기: 두 키의 가운데 (길이가 조금씩 는다)
 * - 맨 뒤 · 맨 앞에 붙이기: 가운데 대신 한 자리만 올리거나 내려 키가 짧게 유지되게 한다
 */

import { SORT_KEY_MAX_LENGTH } from "./limits";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;
const SORT_KEY_RE = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

/** 1~255자 [0-9A-Za-z], 끝 글자가 '0' 이 아님 */
export function isValidSortKey(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= SORT_KEY_MAX_LENGTH && SORT_KEY_RE.test(value)
  );
}

function digit(c: string | undefined): number {
  return c === undefined ? 0 : DIGITS.indexOf(c);
}

/** a < b (b 가 null 이면 1) 인 두 소수의 사이 — 끝이 0 이 아닌 가장 짧은 쪽에 가깝게 */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // 공통 앞부분은 그대로 두고 그 뒤에서 가운데를 찾는다 (a 의 빈자리는 0 으로 본다)
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = digit(a[0]);
  const db = b !== null ? digit(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  // 첫 자리가 이웃이다
  if (b !== null && b.length > 1) return b[0]!; // b 의 첫 자리만 — a 보다 크고 b 보다 작다
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

/** 맨 뒤 — a 보다 큰 짧은 키: 올릴 수 있는 첫 자리를 하나 올리고 그 뒤를 버린다 */
function keyAfter(a: string): string {
  for (let i = 0; i < a.length; i++) {
    const d = digit(a[i]);
    if (d < BASE - 1) return a.slice(0, i) + DIGITS[d + 1]!;
  }
  return a + DIGITS[1]!; // 전부 'z' 면 '1' 을 붙인다 — 다음 61번은 끝자리만 올라가 키가 천천히 길어진다
}

/** 맨 앞 — b 보다 작은 짧은 키: 0 이 아닌 첫 자리를 하나 내린다 (0 이 되면 뒤에 'z' 를 붙여 끝이 0 이 아니게) */
function keyBefore(b: string): string {
  let i = 0;
  while (b[i] === "0") i++;
  const d = digit(b[i]);
  return d >= 2 ? b.slice(0, i) + DIGITS[d - 1]! : b.slice(0, i) + "0" + DIGITS[BASE - 1]!;
}

/**
 * 두 키 사이의 새 키. before = null 이면 맨 앞, after = null 이면 맨 뒤, 둘 다 null 이면 첫 키.
 * before >= after 이거나 형식이 틀린 키를 주면 RangeError (프로그래밍 오류).
 * 같은 자리에 아주 많이 끼워 새 키가 255자를 넘게 되면 **RangeError** 를 던진다 (유효하지 않은 키를 돌려주지 않는다).
 * 화면은 이것을 잡아 그 형제들의 키를 sortKeysBetween 으로 다시 매기면(MoveTask 묶음) 된다.
 */
export function sortKeyBetween(before: string | null, after: string | null): string {
  if (before !== null && !isValidSortKey(before)) throw new RangeError(`잘못된 sortKey: ${before}`);
  if (after !== null && !isValidSortKey(after)) throw new RangeError(`잘못된 sortKey: ${after}`);
  if (before !== null && after !== null && before >= after) {
    throw new RangeError(`sortKey 순서가 틀렸다: ${before} >= ${after}`);
  }
  const key =
    before === null && after === null
      ? DIGITS[BASE >> 1]!
      : after === null
        ? keyAfter(before!)
        : before === null
          ? keyBefore(after)
          : midpoint(before, after);
  if (key.length > SORT_KEY_MAX_LENGTH) {
    throw new RangeError(
      `sortKey 가 ${SORT_KEY_MAX_LENGTH}자를 넘는다 — 형제 키를 다시 매겨야 한다`,
    );
  }
  return key;
}

/**
 * 두 키 사이에 n 개의 키를 한꺼번에 (오름차순). 맨 앞 · 맨 뒤는 한 자리씩, 사이는 반씩 나눠 짧게 유지한다.
 * 키가 255자를 넘게 되면 sortKeyBetween 과 같이 RangeError.
 */
export function sortKeysBetween(before: string | null, after: string | null, n: number): string[] {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`n 은 0 이상 정수: ${n}`);
  if (n === 0) return [];
  if (after === null) {
    const keys: string[] = [];
    let k = before;
    for (let i = 0; i < n; i++) keys.push((k = sortKeyBetween(k, null)));
    return keys;
  }
  if (before === null) {
    const keys: string[] = [];
    let k: string = after;
    for (let i = 0; i < n; i++) keys.push((k = sortKeyBetween(null, k)));
    return keys.reverse();
  }
  const mid = sortKeyBetween(before, after);
  const left = Math.floor((n - 1) / 2);
  return [...sortKeysBetween(before, mid, left), mid, ...sortKeysBetween(mid, after, n - 1 - left)];
}
