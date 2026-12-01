/**
 * 모양 검사 — JSON 으로 들어온 값(unknown) → command 또는 오류. 새 라이브러리 없이 check.ts 의 규칙으로.
 * 자기 속성만 읽고, 검사를 통과한 필드만 새 객체로 복사해 돌려준다 (입력 객체를 그대로 돌려주지 않는다).
 */

import { copyCommand } from "./check";
import { invalidCommand } from "./messages";
import type { GanttCommand, GanttError } from "./types";

export function parseCommand(
  value: unknown,
): { ok: true; command: GanttCommand } | { ok: false; error: GanttError } {
  const r = copyCommand(value);
  return "code" in r ? { ok: false, error: r } : { ok: true, command: r };
}

/** command 배열. 하나라도 틀리면 그 위치(commandIndex)와 함께 오류 */
export function parseCommands(
  value: unknown,
): { ok: true; commands: GanttCommand[] } | { ok: false; error: GanttError } {
  if (!Array.isArray(value)) {
    return { ok: false, error: invalidCommand(undefined, "commands 는 배열이어야 합니다.") };
  }
  const commands: GanttCommand[] = [];
  for (let i = 0; i < value.length; i++) {
    const r = parseCommand(value[i]);
    if (!r.ok) return { ok: false, error: { ...r.error, commandIndex: i } };
    commands.push(r.command);
  }
  return { ok: true, commands };
}
