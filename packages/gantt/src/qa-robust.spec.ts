/**
 * QA — 모양 검사에 나쁜 입력, sortKey 길이 · 순서, 선행 작업 표기 왕복,
 * 그리고 엔진 쪽 test-arbitraries 를 쓰지 않는 새 생성기로 되돌리기 · 다시 하기 · 증분 = 전체 · 불변성.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyCommand,
  applyCommands,
  computeState,
  formatPredecessors,
  isValidSortKey,
  parseCommand,
  parseCommands,
  parsePredecessors,
  predecessorCommands,
  predecessorText,
  recomputeState,
  sortKeyBetween,
  sortKeysBetween,
  taskRows,
  type GanttCommand,
  type GanttState,
  type PredecessorEntry,
} from "./index";

// ---------- 공통 ----------
const EMPTY: GanttState = {
  startDate: "2026-11-14", // 토요일 → 11-16(월)
  holidays: ["2026-11-18", "2026-12-25", "2027-01-01"],
  tasks: [],
  dependencies: [],
};

function computed(state: GanttState) {
  const c = computeState(state);
  if (!c.ok) throw new Error(`계산 실패: ${JSON.stringify(c.error)}`);
  return c;
}

function canon(state: GanttState) {
  return {
    startDate: state.startDate,
    holidays: [...state.holidays].sort(),
    tasks: [...state.tasks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((t) => ({ ...t })),
    dependencies: [...state.dependencies]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((d) => ({ ...d })),
  };
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object") {
    for (const x of Object.values(v as object)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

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
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
  return { next, int, pick };
}

// ---------- 1. 모양 검사 ----------
const BASES: Record<string, Record<string, unknown>> = {
  CreateTask: {
    type: "CreateTask",
    taskId: "t1",
    parentId: null,
    sortKey: "V",
    name: "이름",
    mode: "manual",
    duration: 3,
    progress: 10,
    manualStart: "2026-11-16",
  },
  UpdateTask: { type: "UpdateTask", taskId: "t1", name: "a", duration: 2, progress: 5 },
  MoveTask: { type: "MoveTask", taskId: "t1", parentId: "p1", sortKey: "a1" },
  IndentTask: { type: "IndentTask", taskId: "t1" },
  DeleteTask: { type: "DeleteTask", taskId: "t1" },
  AddDependency: {
    type: "AddDependency",
    dependencyId: "d1",
    predecessorId: "a",
    successorId: "b",
    dependencyType: "SS",
    lag: -2,
  },
  UpdateDependency: { type: "UpdateDependency", dependencyId: "d1", dependencyType: "FS", lag: 3 },
  RemoveDependency: { type: "RemoveDependency", dependencyId: "d1" },
};

const NASTY: unknown[] = [
  null,
  true,
  0,
  -1,
  1.5,
  NaN,
  Infinity,
  -Infinity,
  1e20,
  -0,
  "",
  "x".repeat(100_000),
  "2026-02-30",
  "2026-1-5",
  " t1",
  "t1\n",
  "가",
  "__proto__",
  "constructor",
  {},
  [],
  ["t1"],
  { valueOf: () => 1 },
  new Date(0),
  BigInt(1),
  Symbol("s"),
];

describe("QA 모양 검사 — 나쁜 값", () => {
  it("올바른 기준 command 는 통과한다", () => {
    for (const base of Object.values(BASES)) {
      const r = parseCommand(JSON.parse(JSON.stringify(base)));
      expect(r.ok, JSON.stringify(base)).toBe(true);
    }
  });

  it("필드마다 나쁜 값을 넣어도 예외 없이 결과가 나오고, 명백히 틀린 값은 INVALID_COMMAND", () => {
    const thrown: string[] = [];
    const accepted: string[] = [];
    for (const [type, base] of Object.entries(BASES)) {
      for (const field of Object.keys(base)) {
        for (const bad of NASTY) {
          const cmd = { ...base, [field]: bad };
          let r: ReturnType<typeof parseCommand>;
          try {
            r = parseCommand(cmd);
          } catch (e) {
            thrown.push(`${type}.${field}=${String(bad).slice(0, 20)}: ${String(e)}`);
            continue;
          }
          if (r.ok) accepted.push(`${type}.${field}=${String(bad).slice(0, 30)}`);
          else expect(r.error.code).toBe("INVALID_COMMAND");
        }
      }
    }
    expect(thrown).toEqual([]);
    // 통과해도 되는 것: name 의 짧은 문자열("", " t1", "t1\n", "가", "__proto__", "constructor", "2026-..." 형태),
    // UpdateTask · CreateTask 의 lag 없음, AddDependency/UpdateDependency lag 의 -1 · 0 · -0,
    // duration/progress 의 0 · -0, parentId null. 그 밖은 모두 거부해야 한다.
    const allowed = new Set([
      ...["", " t1", "t1\n", "가", "__proto__", "constructor", "2026-02-30", "2026-1-5"].map(
        (s) => `name=${s.slice(0, 30)}`,
      ),
      "parentId=null",
      "duration=0",
      "progress=0",
      "lag=0",
      "lag=-1",
      // __proto__ · constructor 는 id 형식([A-Za-z0-9_-])에 맞는 글자다 — id 로는 유효
      ...["taskId", "parentId", "dependencyId", "predecessorId", "successorId"].flatMap((f) => [
        `${f}=__proto__`,
        `${f}=constructor`,
      ]),
      // sortKey 형식([0-9A-Za-z])에 맞는 값
      "sortKey=constructor",
      // 날짜 모양 글자도 id 형식에 맞다
      ...["taskId", "parentId", "dependencyId", "predecessorId", "successorId"].flatMap((f) => [
        `${f}=2026-02-30`,
        `${f}=2026-1-5`,
      ]),
    ]);
    const unexpected = accepted.filter((a) => !allowed.has(a.slice(a.indexOf(".") + 1)));
    expect(unexpected).toEqual([]);
  });

  it("CreateTask 의 mode · manualStart 짝: manual 인데 manualStart 없음, auto 인데 manualStart 있음은 거부", () => {
    const { manualStart: _omit, ...noStart } = BASES.CreateTask as Record<string, unknown>;
    void _omit;
    expect(parseCommand({ ...noStart, mode: "manual" }).ok).toBe(false);
    expect(parseCommand({ ...noStart, mode: "manual", manualStart: null }).ok).toBe(false);
    expect(parseCommand({ ...BASES.CreateTask, mode: "auto" }).ok).toBe(false);
    expect(parseCommand({ ...noStart, mode: "auto", manualStart: null }).ok).toBe(true);
  });

  it("모르는 필드 · __proto__ · constructor 키는 거부, 프로토타입에 숨긴 필드는 쓰지 않는다", () => {
    for (const base of Object.values(BASES)) {
      const json = JSON.stringify(base);
      for (const key of ["__proto__", "constructor", "prototype", "extra"]) {
        const v: unknown = JSON.parse(`${json.slice(0, -1)},"${key}":{"x":1}}`);
        const r = parseCommand(v);
        expect(r.ok, `${key} in ${json}`).toBe(false);
      }
    }
    // 파싱이 Object.prototype 을 오염시키지 않는다
    parseCommand(JSON.parse('{"type":"DeleteTask","taskId":"t1","__proto__":{"polluted":1}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("[버그 재현] 프로토타입에서 물려받은 필드만 있는 객체는 command 가 아니다", () => {
    // JSON.parse 로는 생기지 않지만, 모양 검사가 ok 를 주고 돌려준 command 는 JSON 으로 {} 이다
    const hidden = Object.create({ type: "DeleteTask", taskId: "t1" }) as object;
    expect(parseCommand(hidden).ok).toBe(false);
  });

  it("type 이 없거나 모르는 값 · command 가 아닌 값", () => {
    for (const v of [
      undefined,
      null,
      1,
      "DeleteTask",
      [],
      [BASES.DeleteTask],
      {},
      { type: "OutdentTask", taskId: "t1" },
      { type: "deletetask", taskId: "t1" },
      { type: "toString", taskId: "t1" },
      { type: "__proto__", taskId: "t1" },
      { type: "UpdateTask", taskId: "t1" }, // 바꿀 값이 하나도 없음
      { type: "UpdateDependency", dependencyId: "d1" }, // 바꿀 값이 하나도 없음
    ]) {
      const r = parseCommand(v);
      expect(r.ok, JSON.stringify(v) ?? String(v)).toBe(false);
    }
  });

  it("parseCommands — 배열이 아니면 오류, 틀린 항목의 commandIndex", () => {
    for (const v of [undefined, null, {}, { 0: BASES.DeleteTask, length: 1 }, "[]"]) {
      expect(parseCommands(v).ok).toBe(false);
    }
    const r = parseCommands([BASES.DeleteTask, BASES.IndentTask, { type: "DeleteTask" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.commandIndex).toBe(2);
    // 구멍 난 배열
    // eslint-disable-next-line no-sparse-arrays
    expect(parseCommands([BASES.DeleteTask, , BASES.DeleteTask]).ok).toBe(false);
  });

  it("거대한 묶음 · 거대한 문자열도 예외 없이 처리한다", () => {
    const many = Array.from({ length: 50_000 }, (_, i) => ({
      type: "DeleteTask",
      taskId: `t${i}`,
    }));
    // 시간은 단언하지 않는다 (부하에 따라 흔들림) — 측정값은 DONE 에만
    const r = parseCommands(many);
    expect(r.ok).toBe(true);
    const big = parseCommand({ type: "DeleteTask", taskId: "a".repeat(5_000_000) });
    expect(big.ok).toBe(false);
  });
});

// ---------- 2. sortKey ----------
describe("QA sortKey", () => {
  it("같은 자리에 반복 끼우기 — 255자에 닿기 전까지 횟수 (왼쪽 · 오른쪽으로 몰기)", () => {
    /** side = "left": 새 키가 다음 hi (늘 lo 바로 뒤에 끼움) / "right": 새 키가 다음 lo (늘 hi 바로 앞) */
    const measure = (side: "left" | "right") => {
      let lo = sortKeyBetween(null, null);
      let hi = sortKeyBetween(lo, null);
      let n = 0;
      for (;;) {
        let k: string;
        try {
          k = sortKeyBetween(lo, hi);
        } catch {
          return { n, reason: "throw" };
        }
        if (!(lo < k && k < hi)) return { n, reason: "order" };
        const len = k.length;
        if (!isValidSortKey(k)) return { n, reason: `invalid(len ${len})` };
        n++;
        if (side === "left") hi = k;
        else lo = k;
        if (n > 100_000) return { n, reason: "limit" };
      }
    };
    const left = measure("left");
    const right = measure("right");
    // 측정값(2026-11-18): 왼쪽 1,524번 · 오른쪽 1,270번까지 유효, 그다음에 256자 키를 예외 없이 돌려준다
    expect(left.n).toBeGreaterThan(1000);
    expect(right.n).toBeGreaterThan(1000);
    // [버그 재현] 255자를 넘는 키를 돌려주면 안 된다 — 던지거나(RangeError) 유효한 키여야 한다
    expect(left.reason).not.toMatch(/^invalid/);
    expect(right.reason).not.toMatch(/^invalid/);
  });

  it("맨 앞 · 맨 뒤에 반복 추가", () => {
    let first = sortKeyBetween(null, null);
    let last = first;
    let maxLen = 0;
    for (let i = 0; i < 2000; i++) {
      const a = sortKeyBetween(null, first);
      const b = sortKeyBetween(last, null);
      expect(a < first && last < b).toBe(true);
      expect(isValidSortKey(a) && isValidSortKey(b)).toBe(true);
      first = a;
      last = b;
      maxLen = Math.max(maxLen, a.length, b.length);
    }
    expect(maxLen).toBeLessThan(255);
  });

  it("무작위 위치 끼우기 — 정렬이 문자열 코드 단위 비교와 같고 중복 없음, 모두 유효", () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const r = rng(seed);
        const keys: string[] = [];
        for (let i = 0; i < 300; i++) {
          const pos = r.int(0, keys.length);
          const k = sortKeyBetween(keys[pos - 1] ?? null, keys[pos] ?? null);
          keys.splice(pos, 0, k);
        }
        const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        expect(keys).toEqual(sorted);
        expect(new Set(keys).size).toBe(keys.length);
        for (const k of keys) expect(isValidSortKey(k)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("sortKeysBetween n 개 — 엄격히 증가, 경계 사이", () => {
    const a = sortKeyBetween(null, null);
    const b = sortKeyBetween(a, null);
    for (const n of [0, 1, 2, 10, 500]) {
      const ks = sortKeysBetween(a, b, n);
      expect(ks.length).toBe(n);
      let prev = a;
      for (const k of ks) {
        expect(prev < k).toBe(true);
        prev = k;
      }
      if (n) expect(prev < b).toBe(true);
    }
    expect(() => sortKeyBetween(b, a)).toThrow(RangeError);
    expect(() => sortKeyBetween(a, a)).toThrow(RangeError);
  });
});

// ---------- 3. 선행 작업 표기 ----------
describe("QA 선행 작업 표기 — DOMAIN 6장", () => {
  it("예시 전부", () => {
    const cases: [string, PredecessorEntry[]][] = [
      ["3", [{ row: 3, type: "FS", lag: 0 }]],
      ["3FS+2", [{ row: 3, type: "FS", lag: 2 }]],
      ["5SS-1", [{ row: 5, type: "SS", lag: -1 }]],
      [
        "3,5SS+2",
        [
          { row: 3, type: "FS", lag: 0 },
          { row: 5, type: "SS", lag: 2 },
        ],
      ],
    ];
    for (const [text, entries] of cases) {
      const r = parsePredecessors(text);
      expect(r.ok && r.entries, text).toEqual(entries);
      expect(formatPredecessors(entries)).toBe(text);
    }
  });

  it("같은 행을 두 번 적으면 오류 (같은 쌍 중복 규칙과 맞음)", () => {
    const r = parsePredecessors("11,11SS");
    expect(r.ok).toBe(false);
  });

  it("빈 칸 = 항목 없음", () => {
    const r = parsePredecessors("");
    expect(r.ok && r.entries).toEqual([]);
    expect(formatPredecessors([])).toBe("");
  });

  it("왕복 — 항목 → 글자 → 항목", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            row: fc.integer({ min: 1, max: 5000 }),
            type: fc.constantFrom("FS" as const, "SS" as const),
            lag: fc.integer({ min: -10_000, max: 10_000 }),
          }),
          { maxLength: 8, selector: (e) => e.row },
        ),
        (entries) => {
          const text = formatPredecessors(entries);
          const r = parsePredecessors(text);
          expect(r.ok && r.entries).toEqual(entries);
          if (r.ok) expect(formatPredecessors(r.entries)).toBe(text);
        },
      ),
    );
  });

  it("오류 — 예외 없이 위치를 알려 준다", () => {
    const bad = [
      "0",
      "-3",
      "3FS+",
      "3XX",
      "3,,5",
      ",3",
      "3,",
      "FS",
      "+2",
      "3FS+2x",
      "3 4",
      "1.5",
      "3FS++2",
    ];
    for (const text of bad) {
      const r = parsePredecessors(text);
      expect(r.ok, text).toBe(false);
      if (!r.ok) {
        expect(r.error.position).toBeGreaterThanOrEqual(0);
        expect(r.error.position).toBeLessThanOrEqual(text.length);
        expect(r.error.message.length).toBeGreaterThan(0);
      }
    }
    const huge = parsePredecessors("9".repeat(400));
    expect(huge.ok).toBe(false); // 행번호가 안전한 정수를 넘는다
  });

  it("칸을 고치면 필요한 command 만 나오고, 적용 뒤 칸 글자가 맞다", () => {
    // 1 a, 2 b, 3 c, 4 d
    const k = sortKeysBetween(null, null, 4);
    const ids = ["a", "b", "c", "d"];
    let st = computed(
      applyOk(
        EMPTY,
        ids.map((id, i) => ({
          type: "CreateTask",
          taskId: id,
          parentId: null,
          sortKey: k[i] as string,
        })),
      ),
    ).state;
    let n = 0;
    const makeId = () => `dep${n++}`;
    const setText = (taskId: string, text: string) => {
      const rows = taskRows(st);
      const r = predecessorCommands(st, rows, taskId, text, makeId);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      st = computed(applyOk(st, r.commands)).state;
      return r.commands;
    };
    setText("d", "1,2SS+1");
    expect(predecessorText(st, taskRows(st), "d")).toBe("1,2SS+1");
    expect(setText("d", "1,2SS+1")).toEqual([]); // 그대로면 command 없음
    const cmds = setText("d", "2FS-1,3");
    expect(cmds.map((c) => c.type).sort()).toEqual([
      "AddDependency",
      "RemoveDependency",
      "UpdateDependency",
    ]);
    expect(predecessorText(st, taskRows(st), "d")).toBe("2FS-1,3");
    setText("d", "");
    expect(st.dependencies).toEqual([]);
    const out = predecessorCommands(st, taskRows(st), "d", "9", makeId);
    expect(out.ok).toBe(false); // 없는 행
    const self = predecessorCommands(st, taskRows(st), "d", "4", makeId);
    if (self.ok) expect(applyCommands(st, self.commands).ok).toBe(false); // 자기 자신
  });
});

function applyOk(state: GanttState, commands: GanttCommand[]): GanttState {
  const r = applyCommands(state, commands);
  if (!r.ok) throw new Error(`적용 실패: ${JSON.stringify(r.error)}`);
  return r.state;
}

// ---------- 4. 무작위 command 열 ----------
let seq = 0;
function randomCommand(state: GanttState, r: ReturnType<typeof rng>): GanttCommand {
  const tasks = state.tasks;
  const ids = tasks.map((t) => t.id);
  const anyTask = () => (ids.length ? r.pick(ids) : "none");
  const date = () => {
    const d = new Date(Date.UTC(2026, 10, 1 + r.int(0, 80)));
    return d.toISOString().slice(0, 10);
  };
  const siblingKey = (parentId: string | null) => {
    const keys = tasks
      .filter((t) => t.parentId === parentId)
      .map((t) => t.sortKey)
      .sort((a, b) => (a < b ? -1 : 1));
    const pos = r.int(0, keys.length);
    return sortKeyBetween(keys[pos - 1] ?? null, keys[pos] ?? null);
  };
  const op = r.int(0, 11);
  if (op <= 2 || ids.length === 0) {
    const parentId = ids.length && r.next() < 0.5 ? r.pick(ids) : null;
    const manual = r.next() < 0.3;
    return {
      type: "CreateTask",
      taskId: `T${seq++}`,
      parentId,
      sortKey: siblingKey(parentId),
      ...(r.next() < 0.5 ? {} : { duration: r.int(0, 6), progress: r.int(0, 100) }),
      ...(manual ? { mode: "manual" as const, manualStart: date() } : {}),
    };
  }
  if (op === 3) return { type: "UpdateTask", taskId: anyTask(), duration: r.int(0, 6) };
  if (op === 4) return { type: "UpdateTask", taskId: anyTask(), startDate: date() };
  if (op === 5)
    return { type: "UpdateTask", taskId: anyTask(), mode: r.next() < 0.5 ? "auto" : "manual" };
  if (op === 6) {
    const parentId = r.next() < 0.6 ? anyTask() : null;
    return { type: "MoveTask", taskId: anyTask(), parentId, sortKey: siblingKey(parentId) };
  }
  if (op === 7) return { type: "IndentTask", taskId: anyTask() };
  if (op === 8) return { type: "DeleteTask", taskId: anyTask() };
  if (op === 9 || op === 10)
    return {
      type: "AddDependency",
      dependencyId: `D${seq++}`,
      predecessorId: anyTask(),
      successorId: anyTask(),
      dependencyType: r.next() < 0.6 ? "FS" : "SS",
      lag: r.int(-4, 4),
    };
  const deps = state.dependencies;
  if (!deps.length) return { type: "UpdateTask", taskId: anyTask(), progress: r.int(0, 100) };
  const d = r.pick(deps);
  return r.next() < 0.5
    ? { type: "RemoveDependency", dependencyId: d.id }
    : { type: "UpdateDependency", dependencyId: d.id, lag: r.int(-4, 4) };
}

describe("QA 무작위 command 열", () => {
  it("되돌리기를 거꾸로 → 처음 상태(계산값 포함), 다시 하기 → 마지막 상태, 증분 = 전체, 입력 불변", () => {
    let applied = 0;
    const kinds = new Map<string, number>();
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const r = rng(seed);
        // 처음 상태: 작업 몇 개
        let cur = computed(EMPTY);
        for (let i = 0; i < r.int(0, 6); i++) {
          const res = applyCommand(cur.state, randomCommand(cur.state, r));
          if (res.ok) cur = computed(res.state);
        }
        const start = cur;
        const done: GanttCommand[] = [];
        const inverses: GanttCommand[][] = [];
        const states = [start];
        for (let i = 0; i < 25; i++) {
          const cmd = randomCommand(cur.state, r);
          const frozen = deepFreeze(cur.state);
          const snap = JSON.stringify(frozen);
          let res: ReturnType<typeof applyCommand>;
          try {
            res = applyCommand(frozen, cmd);
          } catch (e) {
            throw new Error(`예외: ${String(e)} ${JSON.stringify(cmd)}`);
          }
          expect(JSON.stringify(frozen)).toBe(snap);
          if (!res.ok) continue;
          applied++;
          kinds.set(cmd.type, (kinds.get(cmd.type) ?? 0) + 1);
          const full = computed(res.state);
          const inc = recomputeState(cur, res.state, res.changedTaskIds);
          if (!inc.ok) throw new Error(JSON.stringify(inc.error));
          expect(canon(inc.state)).toEqual(canon(full.state));
          expect(inc.violations).toEqual(full.violations);
          done.push(cmd);
          inverses.push(res.inverse);
          cur = full;
          states.push(cur);
        }
        // 한 단계씩 되돌리며 그 시점 상태와 비교
        let back = cur;
        for (let i = inverses.length - 1; i >= 0; i--) {
          back = computed(applyOk(back.state, inverses[i] as GanttCommand[]));
          expect(canon(back.state)).toEqual(canon((states[i] as typeof cur).state));
        }
        // 다시 하기 — 같은 command 를 다시 적용
        let again = back;
        for (const c of done) again = computed(applyOk(again.state, [c]));
        expect(canon(again.state)).toEqual(canon(cur.state));
        // 묶음 한 번에 + 묶음 되돌리기
        if (done.length) {
          const batch = applyCommands(start.state, done);
          if (!batch.ok) throw new Error(`묶음 실패: ${JSON.stringify(batch.error)}`);
          expect(canon(computed(batch.state).state)).toEqual(canon(cur.state));
          const undo = computed(applyOk(computed(batch.state).state, batch.inverse));
          expect(canon(undo.state)).toEqual(canon(start.state));
        }
      }),
      { numRuns: 400 },
    );
    expect(applied).toBeGreaterThan(3000);
    for (const t of [
      "CreateTask",
      "UpdateTask",
      "MoveTask",
      "IndentTask",
      "DeleteTask",
      "AddDependency",
      "UpdateDependency",
      "RemoveDependency",
    ]) {
      // 종류마다 최소 횟수 — 120개 seed 측정에서 가장 드문 UpdateDependency 가 46~101 (평균 70). 흔들리지 않게 10 으로
      expect(kinds.get(t) ?? 0, t).toBeGreaterThan(10);
    }
  });

  it("묶음 중간이 실패하면 전체 실패 + commandIndex, 입력 상태 그대로", () => {
    const st = deepFreeze(
      computed(applyOk(EMPTY, [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "V" }]))
        .state,
    );
    const r = applyCommands(st, [
      { type: "UpdateTask", taskId: "a", duration: 5 },
      { type: "CreateTask", taskId: "b", parentId: null, sortKey: "W" },
      { type: "DeleteTask", taskId: "zzz" },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.commandIndex).toBe(2);
      expect(r.error.code).toBe("TASK_NOT_FOUND");
    }
    expect(st.tasks.length).toBe(1);
    expect(st.tasks[0]?.duration).toBe(1);
  });

  it("CreateTask 의 id 가 이미 지운 작업 id 와 같아도(되돌리기 재생) 되고, 살아 있는 id 와 같으면 오류", () => {
    const st = computed(
      applyOk(EMPTY, [{ type: "CreateTask", taskId: "a", parentId: null, sortKey: "V" }]),
    ).state;
    const dup = applyCommands(st, [
      { type: "CreateTask", taskId: "a", parentId: null, sortKey: "W" },
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe("DUPLICATE_TASK_ID");
    const sameKey = applyCommands(st, [
      { type: "CreateTask", taskId: "b", parentId: null, sortKey: "V" },
    ]);
    expect(sameKey.ok).toBe(false);
    if (!sameKey.ok) expect(sameKey.error.code).toBe("DUPLICATE_SORT_KEY");
  });
});

describe("QA 저장된 계산값이 옛 값일 때 (DOMAIN 2.2 — 공휴일이 바뀐 뒤)", () => {
  it("옛 상태를 먼저 computeState 한 뒤 적용하면 '지금 계산된 시작일'은 새 캘린더 기준이다", () => {
    // 약속(B1 처리, API 문서 · apply.ts 머리 주석): applyCommand(s) 에는 계산된 상태를 넘긴다
    const base: GanttState = { startDate: "2026-11-16", holidays: [], tasks: [], dependencies: [] };
    const st = computed(
      applyOk(base, [
        { type: "CreateTask", taskId: "a", parentId: null, sortKey: "V", duration: 3 },
        { type: "CreateTask", taskId: "b", parentId: null, sortKey: "W" },
        {
          type: "AddDependency",
          dependencyId: "d",
          predecessorId: "a",
          successorId: "b",
          dependencyType: "FS",
          lag: 0,
        },
      ]),
    ).state;
    // b 의 저장된 시작일은 11-19. 그 뒤 11-17 이 공휴일이 됐다 → 새 계산으로는 11-20
    const stale: GanttState = { ...st, holidays: ["2026-11-17"] };
    const recomputed = computed(stale).state;
    const fresh = recomputed.tasks.find((t) => t.id === "b")?.startDate;
    expect(fresh).toBe("2026-11-20");
    const r = applyOk(recomputed, [{ type: "UpdateTask", taskId: "b", mode: "manual" }]);
    expect(r.tasks.find((t) => t.id === "b")?.manualStart).toBe(fresh);
  });
});
