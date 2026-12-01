/**
 * QA — 엔진과 다른 방식(반복 완화법 + 재귀 롤업)으로 짠 느린 참조 구현과 무작위 비교,
 * 그리고 DONE 의 changedTaskIds 규칙을 따로 구현해 증분 = 전체를 확인한다.
 * 생성기는 엔진 쪽 test-arbitraries.ts 를 쓰지 않고 새로 짰다 (깊은 계층 · 긴 사슬 · 음수 lag · manual 음수 시작).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createWorkCalendar,
  reschedule,
  schedule,
  validateSchedule,
  type ScheduleInput,
  type ScheduleOutput,
  type ScheduledTask,
  type SchedulerDependency,
  type SchedulerTask,
} from "./index";

// ---------- 결정적 난수 ----------
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => {
    const v = xs[int(0, xs.length - 1)];
    if (v === undefined) throw new Error("빈 배열");
    return v;
  };
  return { next, int, pick };
}
type Rng = ReturnType<typeof rng>;

const lt = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- 참조 구현 ----------
function reference(input: ScheduleInput): Map<string, ScheduledTask> {
  const children = new Map<string, string[]>();
  for (const t of input.tasks) {
    if (t.parentId !== null) {
      const list = children.get(t.parentId) ?? [];
      list.push(t.id);
      children.set(t.parentId, list);
    }
  }
  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const leaves = input.tasks.filter((t) => !children.has(t.id));
  const start = new Map<string, number>();
  for (const t of leaves) start.set(t.id, t.mode === "manual" ? (t.manualStart ?? 0) : 0);
  const req = (dep: SchedulerDependency): number => {
    const p = byId.get(dep.predecessorId);
    const ps = start.get(dep.predecessorId);
    if (!p || ps === undefined) throw new Error("참조: 선행 없음");
    return (dep.type === "FS" ? ps + p.duration : ps) + dep.lag;
  };
  // 반복 완화: 바뀌는 것이 없을 때까지 (비순환이면 리프 수 + 1 번 안에 멈춘다)
  for (let round = 0; ; round++) {
    if (round > leaves.length + 1) throw new Error("참조: 수렴 안 함");
    let changed = false;
    for (const t of leaves) {
      if (t.mode !== "auto") continue;
      let s = 0;
      for (const dep of input.dependencies) if (dep.successorId === t.id) s = Math.max(s, req(dep));
      if (s !== start.get(t.id)) {
        start.set(t.id, s);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const out = new Map<string, ScheduledTask>();
  for (const t of leaves) {
    const s = start.get(t.id) ?? 0;
    const violations =
      t.mode === "manual"
        ? input.dependencies
            .filter((dep) => dep.successorId === t.id && s < req(dep))
            .map((dep) => dep.id)
            .sort(lt)
        : [];
    out.set(t.id, { id: t.id, start: s, end: s + t.duration, progress: t.progress, violations });
  }
  const roll = (id: string): ScheduledTask => {
    const done = out.get(id);
    if (done) return done;
    const kids = (children.get(id) ?? []).map(roll);
    const s = Math.min(...kids.map((k) => k.start));
    const e = Math.max(...kids.map((k) => k.end));
    const w = kids.reduce((acc, k) => acc + (k.end - k.start), 0);
    const p =
      w === 0
        ? Math.round(kids.reduce((acc, k) => acc + k.progress, 0) / kids.length)
        : Math.round(kids.reduce((acc, k) => acc + (k.end - k.start) * k.progress, 0) / w);
    const r = { id, start: s, end: e, progress: p, violations: [] };
    out.set(id, r);
    return r;
  };
  for (const t of input.tasks) roll(t.id);
  return out;
}

// ---------- 생성기 ----------
function leafIds(tasks: readonly SchedulerTask[]): Set<string> {
  const parents = new Set(tasks.map((t) => t.parentId).filter((p): p is string => p !== null));
  return new Set(tasks.filter((t) => !parents.has(t.id)).map((t) => t.id));
}

/** a 에서 b 로 의존성 경로가 있는가 */
function reaches(deps: readonly SchedulerDependency[], a: string, b: string): boolean {
  const seen = new Set<string>();
  const stack = [a];
  while (stack.length) {
    const x = stack.pop() as string;
    if (x === b) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    for (const dep of deps) if (dep.predecessorId === x) stack.push(dep.successorId);
  }
  return false;
}

/** 요약 · 없는 작업 · 자기 자신 · 쌍 중복 · 순환을 만드는 의존성을 뺀다 */
function sanitize(tasks: SchedulerTask[], deps: SchedulerDependency[]): ScheduleInput {
  const leaves = leafIds(tasks);
  const kept: SchedulerDependency[] = [];
  const pairs = new Set<string>();
  for (const dep of [...deps].sort((x, y) => lt(x.id, y.id))) {
    if (!leaves.has(dep.predecessorId) || !leaves.has(dep.successorId)) continue;
    if (dep.predecessorId === dep.successorId) continue;
    const key = `${dep.predecessorId}>${dep.successorId}`;
    if (pairs.has(key)) continue;
    if (reaches(kept, dep.successorId, dep.predecessorId)) continue;
    pairs.add(key);
    kept.push(dep);
  }
  return { tasks, dependencies: kept };
}

let idSeq = 0;
function newId(r: Rng): string {
  // 길이가 다른 id 를 섞어 문자열 순서("t10" < "t9")를 건드린다
  return `${r.pick(["t", "T", "x", "t0", ""])}${idSeq++}`;
}

function randomTask(r: Rng, id: string, parentId: string | null): SchedulerTask {
  const manual = r.next() < 0.3;
  return {
    id,
    parentId,
    mode: manual ? "manual" : "auto",
    manualStart: manual ? r.int(-10, 30) : r.next() < 0.2 ? r.int(-5, 5) : null,
    duration: r.next() < 0.15 ? 0 : r.int(1, 8),
    progress: r.pick([0, 0, 100, r.int(0, 100), r.int(0, 100)]),
  };
}

function randomDep(r: Rng, leaves: string[]): SchedulerDependency {
  return {
    id: `d${idSeq++}`,
    predecessorId: r.pick(leaves),
    successorId: r.pick(leaves),
    type: r.next() < 0.6 ? "FS" : "SS",
    lag: r.next() < 0.5 ? 0 : r.int(-6, 6),
  };
}

function randomInput(seed: number): ScheduleInput {
  const r = rng(seed);
  const n = r.int(1, 40);
  const tasks: SchedulerTask[] = [];
  for (let i = 0; i < n; i++) {
    const prev = tasks[tasks.length - 1];
    // 바로 앞 작업 밑으로 자주 넣어 깊은 계층을 만든다
    const parent =
      tasks.length === 0 || r.next() < 0.35
        ? null
        : r.next() < 0.4 && prev
          ? prev.id
          : r.pick(tasks).id;
    tasks.push(randomTask(r, newId(r), parent));
  }
  const leaves = [...leafIds(tasks)];
  const deps: SchedulerDependency[] = [];
  // 긴 사슬: 리프를 섞어 이어 붙인다
  const order = [...leaves].sort(() => r.next() - 0.5);
  for (let i = 1; i < order.length; i++) {
    if (r.next() < 0.5) {
      const dep = randomDep(r, leaves);
      deps.push({ ...dep, predecessorId: order[i - 1] as string, successorId: order[i] as string });
    }
  }
  const extra = r.int(0, leaves.length * 2);
  for (let i = 0; i < extra; i++) deps.push(randomDep(r, leaves));
  return sanitize(tasks, deps);
}

function descendants(tasks: readonly SchedulerTask[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks) {
      if (t.parentId !== null && out.has(t.parentId) && !out.has(t.id)) {
        out.add(t.id);
        grew = true;
      }
    }
  }
  return out;
}

function edit(input: ScheduleInput, r: Rng): ScheduleInput {
  let tasks = input.tasks.map((t) => ({ ...t }));
  let deps = input.dependencies.map((x) => ({ ...x }));
  const ops = r.int(1, 4);
  for (let k = 0; k < ops; k++) {
    const op = r.int(0, 7);
    if (op === 0 && tasks.length) {
      // 값 바꾸기
      const t = r.pick(tasks);
      const field = r.int(0, 3);
      if (field === 0) {
        t.mode = t.mode === "auto" ? "manual" : "auto";
        if (t.mode === "manual") t.manualStart = r.int(-10, 30);
      } else if (field === 1) t.duration = r.next() < 0.3 ? 0 : r.int(1, 8);
      else if (field === 2) t.progress = r.int(0, 100);
      else if (t.mode === "manual") t.manualStart = r.int(-10, 30);
    } else if (op === 1) {
      // 작업 추가 (리프 밑이면 그 리프가 요약이 된다)
      const parent = tasks.length && r.next() < 0.7 ? r.pick(tasks).id : null;
      tasks.push(randomTask(r, newId(r), parent));
    } else if (op === 2 && tasks.length) {
      // 작업 삭제 (하위 · 걸린 의존성 함께) — 상위가 리프가 될 수 있다
      const gone = descendants(tasks, r.pick(tasks).id);
      tasks = tasks.filter((t) => !gone.has(t.id));
      deps = deps.filter((x) => !gone.has(x.predecessorId) && !gone.has(x.successorId));
    } else if (op === 3 && tasks.length) {
      // 이동
      const t = r.pick(tasks);
      const banned = descendants(tasks, t.id);
      const cands = tasks.filter((x) => !banned.has(x.id));
      t.parentId = cands.length && r.next() < 0.7 ? r.pick(cands).id : null;
    } else if (op === 4 || op === 5) {
      const leaves = [...leafIds(tasks)];
      if (leaves.length) deps.push(randomDep(r, leaves));
    } else if (op === 6 && deps.length) {
      const gone = r.pick(deps).id;
      deps = deps.filter((x) => x.id !== gone);
    } else if (op === 7 && deps.length) {
      const x = r.pick(deps);
      if (r.next() < 0.5) x.lag = r.int(-6, 6);
      else x.type = x.type === "FS" ? "SS" : "FS";
    }
  }
  return sanitize(tasks, deps);
}

/** DONE 에 적힌 changedTaskIds 규칙을 그대로 따로 구현 */
function changedIds(before: ScheduleInput, after: ScheduleInput): string[] {
  const old = new Map(before.tasks.map((t) => [t.id, t]));
  const out = new Set<string>();
  for (const t of after.tasks) {
    const o = old.get(t.id);
    if (
      !o ||
      o.mode !== t.mode ||
      o.manualStart !== t.manualStart ||
      o.duration !== t.duration ||
      o.progress !== t.progress ||
      o.parentId !== t.parentId
    )
      out.add(t.id);
  }
  const incoming = (input: ScheduleInput, id: string) =>
    input.dependencies
      .filter((x) => x.successorId === id)
      .map((x) => `${x.id}|${x.predecessorId}|${x.type}|${x.lag}`)
      .sort()
      .join(",");
  const kids = (input: ScheduleInput, id: string) =>
    input.tasks
      .filter((x) => x.parentId === id)
      .map((x) => x.id)
      .sort()
      .join(",");
  for (const t of after.tasks) {
    if (incoming(before, t.id) !== incoming(after, t.id)) out.add(t.id);
    if (kids(before, t.id) !== kids(after, t.id)) out.add(t.id);
  }
  return [...out];
}

function plain(out: ScheduleOutput): ScheduledTask[] {
  return [...out.values()].map((v) => ({ ...v })).sort((a, b) => lt(a.id, b.id));
}

function okTasks(input: ScheduleInput): ScheduleOutput {
  const r = schedule(input);
  if (!r.ok) throw new Error(`검증 실패: ${JSON.stringify(r.errors)}`);
  return r.tasks;
}

function deepFreeze(input: ScheduleInput): ScheduleInput {
  for (const t of input.tasks) Object.freeze(t);
  for (const x of input.dependencies) Object.freeze(x);
  Object.freeze(input.tasks);
  Object.freeze(input.dependencies);
  return Object.freeze(input);
}

const seeds = fc.integer({ min: 0, max: 2 ** 31 - 1 });

describe("QA 참조 구현 비교", () => {
  it("생성기는 유효한 입력만 만든다", () => {
    fc.assert(
      fc.property(seeds, (s) => {
        expect(validateSchedule(randomInput(s))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it("schedule = 참조 구현 (start · end · progress · violations · 키 집합)", () => {
    fc.assert(
      fc.property(seeds, (s) => {
        const input = randomInput(s);
        expect(plain(okTasks(input))).toEqual(plain(reference(input)));
      }),
      { numRuns: 2000 },
    );
  });

  it("입력 순서를 섞어도, 얼린 입력이어도 같은 결과이고 입력을 바꾸지 않는다", () => {
    fc.assert(
      fc.property(seeds, seeds, (s, s2) => {
        const input = randomInput(s);
        const snapshot = JSON.stringify(input);
        const r = rng(s2);
        const shuffled = deepFreeze({
          tasks: [...input.tasks].sort(() => r.next() - 0.5),
          dependencies: [...input.dependencies].sort(() => r.next() - 0.5),
        });
        expect(plain(okTasks(shuffled))).toEqual(plain(okTasks(input)));
        expect(JSON.stringify(input)).toBe(snapshot);
      }),
      { numRuns: 500 },
    );
  });
});

describe("QA 증분 계산 = 전체 계산 (changedTaskIds 를 따로 구현)", () => {
  it("편집 1~3번 연속, 이전 결과는 직전 reschedule 결과", () => {
    let compared = 0;
    fc.assert(
      fc.property(seeds, (s) => {
        const r = rng(s ^ 0x5bd1e995);
        let before = randomInput(s);
        let prev = okTasks(before);
        const steps = r.int(1, 3);
        for (let i = 0; i < steps; i++) {
          const after = deepFreeze(edit(before, r));
          const snapshot = JSON.stringify(plain(prev));
          const inc = reschedule(after, prev, changedIds(before, after));
          if (!inc.ok) throw new Error(`증분 검증 실패: ${JSON.stringify(inc.errors)}`);
          expect(plain(inc.tasks)).toEqual(plain(okTasks(after)));
          expect(JSON.stringify(plain(prev))).toBe(snapshot); // 이전 결과를 바꾸지 않는다
          compared++;
          before = after;
          prev = inc.tasks;
        }
      }),
      { numRuns: 2000 },
    );
    expect(compared).toBeGreaterThan(2000);
  });
});

describe("QA 증분 — 겨냥한 사례", () => {
  const T = (id: string, over: Partial<SchedulerTask> = {}): SchedulerTask => ({
    id,
    parentId: null,
    mode: "auto",
    manualStart: null,
    duration: 2,
    progress: 0,
    ...over,
  });
  const check = (before: ScheduleInput, after: ScheduleInput, changed: string[]) => {
    const inc = reschedule(after, okTasks(before), changed);
    if (!inc.ok) throw new Error(JSON.stringify(inc.errors));
    expect(plain(inc.tasks)).toEqual(plain(okTasks(after)));
  };

  it("의존성 삭제로 후행이 당겨진다", () => {
    const a = T("a", { duration: 5 });
    const before = {
      tasks: [a, T("b"), T("c")],
      dependencies: [
        { id: "d1", predecessorId: "a", successorId: "b", type: "FS" as const, lag: 0 },
        { id: "d2", predecessorId: "b", successorId: "c", type: "FS" as const, lag: 0 },
      ],
    };
    check(before, { ...before, dependencies: [before.dependencies[1]!] }, ["b"]);
  });

  it("선행 작업 삭제 (의존성도 함께 사라짐) — 후행 · 옛 상위를 넘긴다", () => {
    const before: ScheduleInput = {
      tasks: [T("S"), T("a", { parentId: "S", duration: 5 }), T("x", { parentId: "S" }), T("b")],
      dependencies: [{ id: "d1", predecessorId: "a", successorId: "b", type: "FS", lag: 0 }],
    };
    const after: ScheduleInput = {
      tasks: [T("S"), T("x", { parentId: "S" }), T("b")],
      dependencies: [],
    };
    check(before, after, ["a", "b", "S"]);
  });

  it("마지막 하위를 옮겨 요약이 리프가 되고, 리프가 요약이 된다", () => {
    const before: ScheduleInput = {
      tasks: [
        T("P", { mode: "manual", manualStart: 20, duration: 7, progress: 40 }),
        T("c", { parentId: "P", duration: 3, progress: 100 }),
        T("Q", { mode: "manual", manualStart: 9, duration: 1 }),
        T("top"),
        T("P2", { parentId: "top" }),
      ],
      dependencies: [],
    };
    // P 의 마지막 하위 c 를 Q 밑으로 → P 는 리프(manual 20), Q 는 요약
    const after: ScheduleInput = {
      ...before,
      tasks: before.tasks.map((t) => (t.id === "c" ? { ...t, parentId: "Q" } : t)),
    };
    check(before, after, ["c", "P", "Q"]);
  });

  it("상위 요약 아래 깊은 곳 리프 값 변경 — 조상 전부 갱신", () => {
    const before: ScheduleInput = {
      tasks: [
        T("L1"),
        T("L2", { parentId: "L1" }),
        T("L3", { parentId: "L2" }),
        T("leaf", { parentId: "L3", duration: 2, progress: 10 }),
        T("sib", { parentId: "L1", duration: 4, progress: 90 }),
      ],
      dependencies: [],
    };
    const after: ScheduleInput = {
      ...before,
      tasks: before.tasks.map((t) => (t.id === "leaf" ? { ...t, duration: 9, progress: 70 } : t)),
    };
    check(before, after, ["leaf"]);
  });

  it("manual 시작을 앞으로 당기면 후행 사슬이 함께 당겨진다", () => {
    const before: ScheduleInput = {
      tasks: [
        T("m", { mode: "manual", manualStart: 10 }),
        T("a"),
        T("b"),
        T("S"),
        T("k", { parentId: "S" }),
      ],
      dependencies: [
        { id: "d1", predecessorId: "m", successorId: "a", type: "FS", lag: 1 },
        { id: "d2", predecessorId: "a", successorId: "k", type: "SS", lag: -1 },
        { id: "d3", predecessorId: "k", successorId: "b", type: "FS", lag: 0 },
      ],
    };
    const after: ScheduleInput = {
      ...before,
      tasks: before.tasks.map((t) => (t.id === "m" ? { ...t, manualStart: -3 } : t)),
    };
    check(before, after, ["m"]);
  });
});

describe("QA 캘린더 — 하루씩 세는 참조와 무작위 비교", () => {
  const DAY = 86400000;
  const fmt = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
  const base = Date.UTC(2026, 0, 1) / DAY;

  it("시작일 · 공휴일 무작위 (시작일이 공휴일 · 주말인 경우 포함), ±3년", () => {
    fc.assert(
      fc.property(seeds, (s) => {
        const r = rng(s);
        const origin = base + r.int(0, 730);
        const holidays = Array.from({ length: r.int(0, 40) }, () => fmt(origin + r.int(-800, 800)));
        if (r.next() < 0.3) holidays.push(fmt(origin), fmt(origin + 1), fmt(origin + 2));
        const hs = new Set(holidays);
        const working = (n: number) => {
          const w = new Date(n * DAY).getUTCDay();
          return w !== 0 && w !== 6 && !hs.has(fmt(n));
        };
        let o = origin;
        while (!working(o)) o++;
        const c = createWorkCalendar(fmt(origin), holidays);
        if (!c.ok) throw new Error("캘린더 실패");
        expect(c.calendar.originDate).toBe(fmt(o));
        // 하루씩 세어 인덱스 표를 만든다
        const idx = new Map<number, number>();
        let i = 0;
        for (let n = o; n <= o + 1100; n++) if (working(n)) idx.set(n, i++);
        i = -1;
        for (let n = o - 1; n >= o - 1100; n--) if (working(n)) idx.set(n, i--);
        for (let k = 0; k < 50; k++) {
          const n = o + r.int(-1000, 1000);
          let m = n;
          while (!working(m)) m++;
          const want = idx.get(m);
          expect(c.calendar.toIndex(fmt(n))).toBe(want);
          expect(c.calendar.isWorkingDay(fmt(n))).toBe(working(n));
          if (want !== undefined) expect(c.calendar.toDate(want)).toBe(fmt(m));
        }
      }),
      { numRuns: 300 },
    );
  });
});
