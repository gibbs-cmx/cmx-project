import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isValidSortKey, sortKeyBetween, sortKeysBetween } from "./sort-key";

describe("sortKey", () => {
  it("형식 — 끝 글자 '0' 금지, 영숫자만, 255자까지", () => {
    expect(isValidSortKey("V")).toBe(true);
    expect(isValidSortKey("0V")).toBe(true);
    expect(isValidSortKey("V0")).toBe(false);
    expect(isValidSortKey("")).toBe(false);
    expect(isValidSortKey("a-b")).toBe(false);
    expect(isValidSortKey("a".repeat(255))).toBe(true);
    expect(isValidSortKey("a".repeat(256))).toBe(false);
    expect(isValidSortKey(3)).toBe(false);
  });

  it("첫 키 · 맨 뒤 · 맨 앞 · 사이", () => {
    expect(sortKeyBetween(null, null)).toBe("V");
    expect(sortKeyBetween("V", null)).toBe("W");
    expect(sortKeyBetween(null, "V")).toBe("U");
    expect(sortKeyBetween("V", "W")).toBe("VV");
    expect(sortKeyBetween("V", "X")).toBe("W");
    expect(sortKeyBetween("z", null)).toBe("z1");
    expect(sortKeyBetween(null, "1")).toBe("0z");
  });

  it("순서가 틀리거나 형식이 틀리면 RangeError", () => {
    expect(() => sortKeyBetween("W", "V")).toThrow(RangeError);
    expect(() => sortKeyBetween("V", "V")).toThrow(RangeError);
    expect(() => sortKeyBetween("V0", null)).toThrow(RangeError);
  });

  it("255자를 넘게 되면 유효하지 않은 키 대신 RangeError", () => {
    let lo = sortKeyBetween(null, null);
    const hi = sortKeyBetween(lo, null);
    let thrown: unknown = null;
    for (let i = 0; i < 5000 && thrown === null; i++) {
      try {
        const k = sortKeyBetween(lo, hi);
        expect(isValidSortKey(k)).toBe(true);
        lo = k;
      } catch (e) {
        thrown = e;
      }
    }
    expect(thrown).toBeInstanceOf(RangeError);
    expect(() => sortKeysBetween(lo, hi, 3)).toThrow(RangeError);
  });

  it("맨 뒤에 1,000번 붙여도 키가 짧다", () => {
    let k: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const next: string = sortKeyBetween(k, null);
      if (k !== null) expect(next > k).toBe(true);
      k = next;
    }
    expect(k!.length).toBeLessThanOrEqual(20);
  });

  it("맨 앞에 1,000번 붙여도 키가 짧다", () => {
    let k: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const next: string = sortKeyBetween(null, k);
      if (k !== null) expect(next < k).toBe(true);
      k = next;
    }
    expect(k!.length).toBeLessThanOrEqual(20);
  });

  it("n 개 한꺼번에 — 오름차순, 모두 사이, 겹치지 않음", () => {
    for (const [a, b] of [
      [null, null],
      ["V", null],
      [null, "V"],
      ["V", "W"],
    ] as const) {
      const keys = sortKeysBetween(a, b, 50);
      expect(keys).toHaveLength(50);
      expect(new Set(keys).size).toBe(50);
      const all = [a, ...keys, b].filter((k): k is string => k !== null);
      for (let i = 1; i < all.length; i++) expect(all[i - 1]! < all[i]!).toBe(true);
      for (const k of keys) expect(isValidSortKey(k)).toBe(true);
    }
    expect(sortKeysBetween("V", "W", 0)).toEqual([]);
  });

  // property 4
  it("property — 사이 키는 항상 둘 사이이고, 반복해서 끼워도 순서가 유지된다", () => {
    // 매번 [앞, 뒤, 아무 두 키 사이] 중 하나에 끼운다
    const ops = fc.array(fc.tuple(fc.nat(), fc.nat({ max: 2 })), { minLength: 1, maxLength: 200 });
    fc.assert(
      fc.property(ops, (steps) => {
        const keys: string[] = [];
        for (const [pick, where] of steps) {
          let k: string;
          if (keys.length === 0) k = sortKeyBetween(null, null);
          else if (where === 0) k = sortKeyBetween(null, keys[0]!);
          else if (where === 1) k = sortKeyBetween(keys[keys.length - 1]!, null);
          else {
            const i = pick % keys.length;
            const a = keys[i]!;
            const b = keys[i + 1] ?? null;
            k = sortKeyBetween(a, b);
            expect(k > a).toBe(true);
            if (b !== null) expect(k < b).toBe(true);
          }
          expect(isValidSortKey(k)).toBe(true);
          expect(keys).not.toContain(k);
          keys.push(k);
          keys.sort();
        }
        for (let i = 1; i < keys.length; i++) expect(keys[i - 1]! < keys[i]!).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("property — 아무 두 유효한 키 사이", () => {
    const key = fc
      .string({
        unit: fc.constantFrom(..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"),
        minLength: 1,
        maxLength: 8,
      })
      .filter(isValidSortKey);
    fc.assert(
      fc.property(key, key, (x, y) => {
        fc.pre(x !== y);
        const [a, b] = x < y ? [x, y] : [y, x];
        const k = sortKeyBetween(a, b);
        expect(isValidSortKey(k)).toBe(true);
        expect(a < k && k < b).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});
