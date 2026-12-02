/**
 * command 모양 · 값 검사 — JSON 으로 들어온 값(parse.ts)과 코드에서 만든 command(apply.ts)가 함께 쓴다.
 * 상태와 상관없는 것만 본다 (없는 작업 · 순환 같은 것은 apply 에서).
 */

import { DEPENDENCY_TYPES, SCHEDULE_MODES, isValidDate } from "@plan/scheduler";

import {
  DURATION_MAX,
  LAG_LIMIT,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  CATEGORY_MAX_LENGTH,
  OWNER_MAX_LENGTH,
  isValidDuration,
  isValidId,
  isValidLag,
  isValidName,
  isValidNote,
  isValidCategory,
  isValidOwner,
  isValidProgress,
} from "./limits";
import { invalidCommand } from "./messages";
import { isValidSortKey } from "./sort-key";
import type { GanttCommand, GanttCommandType, GanttError } from "./types";

interface FieldRule {
  check: (value: unknown) => boolean;
  message: string;
}

const ID_RULE: FieldRule = {
  check: isValidId,
  message: "id 는 1~36자의 영문 · 숫자 · '_' · '-' 여야 합니다.",
};
const DATE_MESSAGE = "날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.";
const isDate = (v: unknown): boolean => typeof v === "string" && isValidDate(v);

const FIELD_RULES: Record<string, FieldRule> = {
  taskId: ID_RULE,
  dependencyId: ID_RULE,
  predecessorId: ID_RULE,
  successorId: ID_RULE,
  parentId: { check: (v) => v === null || isValidId(v), message: ID_RULE.message },
  sortKey: {
    check: isValidSortKey,
    message: "순서 값(sortKey) 형식이 올바르지 않습니다.",
  },
  name: {
    check: isValidName,
    message: `작업 이름은 ${NAME_MAX_LENGTH}자까지 쓸 수 있고, 저장할 수 없는 글자(NUL 등)는 넣을 수 없습니다.`,
  },
  owner: {
    check: (v) => v === null || isValidOwner(v),
    message: `담당은 1~${OWNER_MAX_LENGTH}자로 적고(없으면 null), 저장할 수 없는 글자(NUL 등)는 넣을 수 없습니다.`,
  },
  note: {
    check: (v) => v === null || isValidNote(v),
    message: `비고는 1~${NOTE_MAX_LENGTH}자로 적고(없으면 null), 저장할 수 없는 글자(NUL 등)는 넣을 수 없습니다.`,
  },
  category: {
    check: (v) => v === null || isValidCategory(v),
    message: `구분은 1~${CATEGORY_MAX_LENGTH}자로 적고(없으면 null), 저장할 수 없는 글자(NUL 등)는 넣을 수 없습니다.`,
  },
  mode: {
    check: (v) => SCHEDULE_MODES.some((m) => m === v),
    message: "모드는 auto 또는 manual 이어야 합니다.",
  },
  duration: {
    check: isValidDuration,
    message: `기간은 0~${DURATION_MAX} 사이의 정수여야 합니다.`,
  },
  progress: { check: isValidProgress, message: "진척률은 0~100 사이의 정수여야 합니다." },
  manualStart: { check: (v) => v === null || isDate(v), message: DATE_MESSAGE },
  startDate: { check: isDate, message: DATE_MESSAGE },
  dependencyType: {
    check: (v) => DEPENDENCY_TYPES.some((t) => t === v),
    message: "의존성 종류는 FS 또는 SS 여야 합니다.",
  },
  lag: { check: isValidLag, message: `lag 는 −${LAG_LIMIT}~${LAG_LIMIT} 사이의 정수여야 합니다.` },
};

/** command 마다 필수 · 선택 필드 */
const SPECS: Record<GanttCommandType, { required: string[]; optional: string[] }> = {
  CreateTask: {
    required: ["taskId", "parentId", "sortKey"],
    optional: ["name", "mode", "duration", "progress", "manualStart", "owner", "note", "category"],
  },
  UpdateTask: {
    required: ["taskId"],
    optional: ["name", "mode", "duration", "progress", "startDate", "owner", "note", "category"],
  },
  MoveTask: { required: ["taskId", "parentId", "sortKey"], optional: [] },
  IndentTask: { required: ["taskId"], optional: [] },
  DeleteTask: { required: ["taskId"], optional: [] },
  AddDependency: {
    required: ["dependencyId", "predecessorId", "successorId", "dependencyType", "lag"],
    optional: [],
  },
  UpdateDependency: { required: ["dependencyId"], optional: ["dependencyType", "lag"] },
  RemoveDependency: { required: ["dependencyId"], optional: [] },
};

function isCommandType(value: unknown): value is GanttCommandType {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SPECS, value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 문제가 없으면 null. 선택 필드의 값이 undefined 면 없는 것으로 본다 */
export function checkCommand(input: unknown): GanttError | null {
  if (!isRecord(input)) return invalidCommand(undefined, "command 는 객체여야 합니다.");
  // 자기 속성만 본다 — 프로토타입에서 물려받은 값은 읽지 않는다
  const value = ownFields(input);
  const type = value.type;
  if (!isCommandType(type)) return invalidCommand("type", "알 수 없는 command 입니다.");
  const spec = SPECS[type];
  const has = (k: string): boolean => value[k] !== undefined;

  for (const key of Object.keys(value)) {
    if (key !== "type" && !spec.required.includes(key) && !spec.optional.includes(key)) {
      return invalidCommand(key, `알 수 없는 항목입니다: ${key}`);
    }
  }
  for (const key of spec.required) {
    if (!has(key)) return invalidCommand(key, `필수 항목이 없습니다: ${key}`);
  }
  for (const key of [...spec.required, ...spec.optional]) {
    const rule = FIELD_RULES[key]!;
    if (has(key) && !rule.check(value[key])) return invalidCommand(key, rule.message);
  }

  // command 별 규칙
  if (spec.optional.length > 0 && type.startsWith("Update") && !spec.optional.some(has)) {
    return invalidCommand(undefined, "고칠 항목이 없습니다.");
  }
  if (type === "UpdateTask" && value.mode === "auto" && has("startDate")) {
    return invalidCommand(
      "startDate",
      "시작일을 정하면 수동 모드가 됩니다. 자동 모드와 함께 줄 수 없습니다.",
    );
  }
  if (type === "CreateTask") {
    const manual = value.mode === "manual";
    const start = value.manualStart ?? null;
    if (manual && start === null) {
      return invalidCommand("manualStart", "수동 모드 작업은 시작일이 있어야 합니다.");
    }
    if (!manual && start !== null) {
      return invalidCommand("manualStart", "자동 모드 작업에는 시작일을 정할 수 없습니다.");
    }
  }
  return null;
}

/** command 모양인가 (checkCommand 가 null) */
export function isGanttCommand(value: unknown): value is GanttCommand {
  return checkCommand(value) === null;
}

/** 자기 속성(열거 가능한 문자열 키)만 담은 새 객체. "__proto__" 키도 자기 속성으로 남는다 */
function ownFields(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value));
}

/**
 * 검사를 통과하면 그 command 의 필드만(값이 undefined 인 선택 필드는 빼고) 새 객체로 복사해 돌려준다.
 * 입력 객체를 그대로 돌려주지 않으므로, 호출하는 쪽이 나중에 입력을 고쳐도 command 는 바뀌지 않는다.
 */
export function copyCommand(input: unknown): GanttCommand | GanttError {
  const error = checkCommand(input);
  if (error) return error;
  if (!isRecord(input)) return invalidCommand(undefined, "command 는 객체여야 합니다.");
  const value = ownFields(input);
  const type = value.type;
  if (!isCommandType(type)) return invalidCommand("type", "알 수 없는 command 입니다.");
  const spec = SPECS[type];
  const copy: Record<string, unknown> = { type };
  for (const key of [...spec.required, ...spec.optional]) {
    if (value[key] !== undefined) copy[key] = value[key];
  }
  // 같은 규칙을 통과한 값이라 늘 참이다 — 타입을 좁히려고 다시 확인한다
  return isGanttCommand(copy) ? copy : checkCommand(copy)!;
}
