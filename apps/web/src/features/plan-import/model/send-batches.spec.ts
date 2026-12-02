/**
 * 묶음 보내기 — 가짜 전송 함수로 실패 시나리오를 확인한다.
 * 서버처럼 묶음 하나는 통째로 성공하거나 통째로 실패한다(실패하면 아무것도 들어가지 않는다).
 */
import { describe, expect, it } from "vitest";

import { sendInBatches } from "./send-batches";

/** 가짜 서버 — bad 에 든 값이 묶음에 있으면 그 첫 번호를 commandIndex 로 거절, withIndex=false 면 번호 없이 */
function fakeServer(bad: ReadonlySet<number>, withIndex = true) {
  const saved: number[] = [];
  const requests: number[][] = [];
  const send = async (batch: number[]) => {
    requests.push(batch);
    const i = batch.findIndex((x) => bad.has(x));
    if (i >= 0) {
      throw Object.assign(new Error(`거절 ${batch[i]}`), withIndex ? { commandIndex: i } : {});
    }
    saved.push(...batch);
  };
  return { saved, requests, send };
}

const indexOf = (e: unknown): number | null =>
  typeof e === "object" && e !== null && "commandIndex" in e && typeof e.commandIndex === "number"
    ? e.commandIndex
    : null;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 20개씩 나누는 가짜 묶음 나누기 */
const split20 = (items: readonly number[]) => {
  const out: number[][] = [];
  for (let i = 0; i < items.length; i += 20) out.push(items.slice(i, i + 20));
  return out;
};
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("묶음 보내기", () => {
  it("실패가 없으면 묶음 수만큼만 요청한다", async () => {
    const s = fakeServer(new Set());
    const r = await sendInBatches(range(102), s.send, {
      split: split20,
      failedIndex: indexOf,
      message: messageOf,
    });
    expect(s.requests).toHaveLength(6);
    expect(r).toMatchObject({ sent: range(102), failed: [], requests: 6 });
  });

  it("commandIndex 로 실패한 것만 빼고 나머지를 다시 보낸다 — 실패 k 개면 묶음당 k 번 더", async () => {
    const s = fakeServer(new Set([3, 7, 45]));
    const r = await sendInBatches(range(50), s.send, {
      split: split20,
      failedIndex: indexOf,
      message: messageOf,
    });
    expect(r.failed.map((f) => [f.item, f.message])).toEqual([
      [3, "거절 3"],
      [7, "거절 7"],
      [45, "거절 45"],
    ]);
    expect([...r.sent].sort((a, b) => a - b)).toEqual(
      range(50).filter((x) => ![3, 7, 45].includes(x)),
    );
    expect(s.saved.sort((a, b) => a - b)).toEqual(r.sent.slice().sort((a, b) => a - b));
    // 묶음 3개 + 실패 3번 다시
    expect(r.requests).toBe(6);
  });

  it("오류에 번호가 없으면 반으로 나눠 다시 — 하나만 남으면 실패로", async () => {
    const s = fakeServer(new Set([5]), false);
    const r = await sendInBatches(range(16), s.send, {
      split: (items) => [items.slice()],
      failedIndex: indexOf,
      message: messageOf,
    });
    expect(r.failed.map((f) => f.item)).toEqual([5]);
    expect(r.sent.slice().sort((a, b) => a - b)).toEqual(range(16).filter((x) => x !== 5));
    // 16 → 8(실패) · 8 → 4(실패) · 4 → 2 · 2(실패) → 1(실패) · 1 = 1+2+2+2+2
    expect(r.requests).toBe(9);
  });

  it("번호가 묶음 밖이면 믿지 않고 반으로 나눈다", async () => {
    const send = async (batch: number[]) => {
      if (batch.includes(1)) throw Object.assign(new Error("x"), { commandIndex: 99 });
    };
    const r = await sendInBatches([0, 1, 2], send, {
      split: (items) => [items.slice()],
      failedIndex: indexOf,
      message: messageOf,
    });
    expect(r.failed.map((f) => f.item)).toEqual([1]);
    expect(r.sent.slice().sort()).toEqual([0, 2]);
  });

  it("진행 상황 — 처리한 수(성공 + 실패) / 전체", async () => {
    const s = fakeServer(new Set([1]));
    const seen: number[] = [];
    await sendInBatches(range(4), s.send, {
      split: (items) => [items.slice()],
      failedIndex: indexOf,
      message: messageOf,
      onProgress: (done, total) => {
        expect(total).toBe(4);
        seen.push(done);
      },
    });
    expect(seen.at(-1)).toBe(4);
  });

  it("멈출 오류(연결 실패 · 401 · 409 · 5xx)면 나누지 않고 바로 멈춘다 — 남은 것 = 그 묶음 + 뒤 묶음", async () => {
    const requests: number[][] = [];
    const saved: number[] = [];
    // 두 번째 묶음에서 서버 오류
    const send = async (batch: number[]) => {
      requests.push(batch);
      if (requests.length === 2) throw Object.assign(new Error("서버 오류"), { status: 500 });
      saved.push(...batch);
    };
    const seen: number[] = [];
    const r = await sendInBatches(range(50), send, {
      split: split20,
      failedIndex: indexOf,
      message: messageOf,
      shouldStop: (e) => typeof e === "object" && e !== null && "status" in e && e.status !== 400,
      onProgress: (done) => seen.push(done),
    });
    expect(requests).toHaveLength(2);
    expect(r.requests).toBe(2);
    expect(r.sent).toEqual(range(20));
    expect(saved).toEqual(range(20));
    expect(r.failed).toEqual([]);
    expect(r.stopped).toEqual({ message: "서버 오류", remaining: range(50).slice(20) });
    expect(seen.at(-1)).toBe(20);
  });

  it("남은 것만 다시 보내면 모두 들어간다 (다시 시도)", async () => {
    let down = true;
    const saved: number[] = [];
    const send = async (batch: number[]) => {
      if (down) throw Object.assign(new Error("연결 실패"), { status: 0 });
      saved.push(...batch);
    };
    const opts = {
      split: split20,
      failedIndex: indexOf,
      message: messageOf,
      shouldStop: (e: unknown) =>
        typeof e === "object" && e !== null && "status" in e && e.status !== 400,
    };
    const first = await sendInBatches(range(30), send, opts);
    expect(first.sent).toEqual([]);
    expect(first.stopped?.remaining).toEqual(range(30));
    down = false;
    const again = await sendInBatches(first.stopped!.remaining, send, opts);
    expect(again.stopped).toBeNull();
    expect(saved).toEqual(range(30));
    expect(again.requests).toBe(2);
  });

  it("멈출 오류가 아니면(400) 번호로 빼거나 반으로 나누는 것을 그대로 한다", async () => {
    const s = fakeServer(new Set([5]), false);
    const r = await sendInBatches(range(16), s.send, {
      split: (items) => [items.slice()],
      failedIndex: indexOf,
      message: messageOf,
      shouldStop: () => false,
    });
    expect(r.failed.map((f) => f.item)).toEqual([5]);
    expect(r.stopped).toBeNull();
    expect(r.requests).toBe(9);
  });
});
