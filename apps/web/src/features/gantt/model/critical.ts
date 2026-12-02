/**
 * 임계 경로 (UX 개선 P1-5) — 화면용 연결. 계산은 @plan/scheduler totalFloat(DOMAIN 4.4), 저장하지 않는다.
 * 같은 문서(EditorView 객체)면 다시 계산하지 않는다 — 그리드 · 타임라인이 함께 쓴다.
 */
import { totalFloat } from "@plan/scheduler";

import type { EditorView } from "./editor-core";

export interface CriticalInfo {
  /** 작업 id → 전체 여유일(근무일). 요약 = 하위 최솟값 */
  float: Map<string, number>;
  /** 여유 ≤ 0 인 작업 */
  critical: Set<string>;
}

const cache = new WeakMap<EditorView, CriticalInfo>();

export function criticalInfo(view: EditorView): CriticalInfo {
  const hit = cache.get(view);
  if (hit) return hit;
  const { float } = totalFloat(view.computed.state, view.computed.schedule);
  const critical = new Set<string>();
  for (const [id, f] of float) if (f <= 0) critical.add(id);
  const info = { float, critical };
  cache.set(view, info);
  return info;
}

/** 여유 칸 글자 — "0일" · "12일" · 음수(수동 작업이 선행 조건을 어김)는 "−3일" */
export function floatLabel(f: number): string {
  return f < 0 ? `−${-f}일` : `${f}일`;
}
