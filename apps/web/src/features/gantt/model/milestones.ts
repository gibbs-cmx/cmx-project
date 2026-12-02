/**
 * 마일스톤 계산 (간트 재디자인, 지시서 2장) — 순수 함수.
 * D-day(달력 날짜 차이, UTC 날 번호) · 마일스톤 레인 묶음 · 라벨 위/아래 배치 · 다음 마일스톤.
 * 마일스톤 = 기간 0 인 리프 작업 (DOMAIN.md 1장). 종류(TS/PP)는 task-kind.ts
 */
import { type MilestoneTone } from "./task-kind";
import { dateOf, dayNumber, milestoneLabel, weekdayOf, type Zoom } from "./timeline";

export interface MilestoneItem {
  id: string;
  name: string;
  date: string;
  /** 색 — 구분 우선, 없으면 이름 추측 (task-kind.ts milestoneKindOf) */
  type: MilestoneTone;
  /** 구분 값 (있을 때만 필드가 있다) — 레인 라벨 · 범례에 쓴다 */
  category?: string;
  /** 상위 요약 작업 이름 (최상위면 "") */
  groupName: string;
}

/** D-day 수 — 날짜 − 오늘 (달력 날짜). 양수 = 앞으로, 0 = 오늘, 음수 = 지남 */
export const dDay = (date: string, today: string) => dayNumber(date) - dayNumber(today);

/** "D-10" · "D-day" · "D+2" */
export const dDayLabel = (n: number) => (n > 0 ? `D-${n}` : n === 0 ? "D-day" : `D+${-n}`);

const GROUP_MAX = 14;

/** 레인 라벨용 그룹 이름 — " / " 앞까지, 14자가 넘으면 말줄임 ("Lobby / Guard Phone" → "Lobby") */
export function shortGroupName(name: string): string {
  const head = name.split(" / ")[0]!.trim();
  return head.length > GROUP_MAX ? `${head.slice(0, GROUP_MAX)}…` : head;
}

export interface LaneCluster {
  /** 묶음 키 */
  key: string;
  /** 다이아몬드를 그릴 날 — 묶음에서 가장 이른 날 */
  date: string;
  type: MilestoneTone;
  /** 행 순서대로 */
  ids: string[];
  label: string;
}

/**
 * 레인 묶음 — (날짜, 종류)가 같으면 하나. 분기 확대에서는 (같은 주, 종류)로 묶는다(다이아몬드가 몇 px 안에 겹치므로).
 * 날짜순(같으면 TS → PP). 라벨: 1개 "3/19 PP · Lobby", 여러 개 "3/2 TS ×2"
 */
export function laneClusters(items: readonly MilestoneItem[], zoom: Zoom): LaneCluster[] {
  const keyOf = (it: MilestoneItem) => {
    if (zoom !== "quarter") return `${it.date}|${it.type}`;
    const d = dayNumber(it.date);
    return `${dateOf(d - ((weekdayOf(d) + 6) % 7))}|${it.type}`;
  };
  const map = new Map<string, { date: string; type: MilestoneTone; list: MilestoneItem[] }>();
  for (const it of items) {
    const k = keyOf(it);
    const c = map.get(k);
    if (c) {
      c.list.push(it);
      if (it.date < c.date) c.date = it.date;
    } else map.set(k, { date: it.date, type: it.type, list: [it] });
  }
  return [...map.entries()]
    .map(([key, c]) => ({
      key,
      date: c.date,
      type: c.type,
      ids: c.list.map((x) => x.id),
      label:
        c.list.length === 1
          ? `${milestoneLabel(c.date)} ${shortKind(c.list[0]!)}${c.list[0]!.groupName ? ` · ${shortGroupName(c.list[0]!.groupName)}` : ""}`
          : `${milestoneLabel(c.date)} ${shortKind(c.list[0]!)} ×${c.list.length}`,
    }))
    .sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? -1 : 1) : toneOrder(a.type) - toneOrder(b.type),
    );
}

/** 레인 라벨의 종류 글자 — 구분 값, 없으면 TS · PP */
const shortKind = (it: MilestoneItem) => it.category ?? it.type;

/** 같은 날 묶음 순서 — TS → PP → 팔레트(C0~C7) */
const toneOrder = (t: MilestoneTone) => (t === "TS" ? -2 : t === "PP" ? -1 : Number(t.slice(1)));

export interface LaneLegendItem {
  type: MilestoneTone;
  label: string;
}

/**
 * 레인 범례 — 구분이 적힌 마일스톤이 없으면 "마일스톤" 하나("Test Sample" · "PP Sample" 은 이름 규칙을 쓰는 일정에서만 뜻이 있다).
 * 있으면 구분 값마다 하나(처음 나온 순서, 대소문자 · 공백 무시), 구분 없는 마일스톤이 섞여 있으면 끝에 "마일스톤". 마일스톤이 없으면 빈 목록
 */
export function laneLegend(items: readonly MilestoneItem[]): LaneLegendItem[] {
  if (items.length === 0) return [];
  const out: LaneLegendItem[] = [];
  const seen = new Set<string>();
  let plain = false;
  for (const it of items) {
    if (it.category === undefined) {
      plain = true;
      continue;
    }
    const key = it.category.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: it.type, label: it.category });
  }
  if (plain) out.push({ type: "TS", label: "마일스톤" });
  return out;
}

/** 라벨 사이 최소 간격 */
const LABEL_GAP = 6;

/**
 * 레인 라벨 줄 — 날짜순 짝수 번째는 위, 홀수 번째는 아래(지시서). 그 줄의 앞 라벨과 겹치면 다른 줄,
 * 둘 다 겹치면 null(라벨을 숨긴다 — 다이아몬드와 툴팁은 남는다). 겹쳐 그리지 않는다
 */
export function laneLabelRows(
  labels: readonly { x: number; width: number }[],
): ("top" | "bottom" | null)[] {
  const end = { top: -Infinity, bottom: -Infinity };
  return labels.map((l, i) => {
    const prefer = i % 2 === 0 ? "top" : "bottom";
    const other = prefer === "top" ? "bottom" : "top";
    for (const row of [prefer, other] as const)
      if (l.x >= end[row] + LABEL_GAP) {
        end[row] = l.x + l.width;
        return row;
      }
    return null;
  });
}

export interface NextMilestones {
  date: string;
  dDay: number;
  /** 그 날의 마일스톤 모두 (행 순서) */
  items: MilestoneItem[];
  /** 이름별 개수 — 많은 것부터 (같으면 먼저 나온 것) */
  names: { name: string; count: number }[];
  /** 대상 그룹 이름 — 처음 나온 순서, 겹치지 않게 */
  groups: string[];
}

/** 다음 마일스톤 — 오늘 이후(오늘 포함) 가장 이른 날의 마일스톤들. 없으면 null */
export function nextMilestones(
  items: readonly MilestoneItem[],
  today: string,
): NextMilestones | null {
  let date: string | null = null;
  for (const it of items) if (it.date >= today && (date === null || it.date < date)) date = it.date;
  if (date === null) return null;
  const on = items.filter((it) => it.date === date);
  const counts = new Map<string, number>();
  for (const it of on) counts.set(it.name, (counts.get(it.name) ?? 0) + 1);
  const names = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  const groups = [...new Set(on.map((it) => it.groupName).filter((g) => g !== ""))];
  return { date, dDay: dDay(date, today), items: on, names, groups };
}
