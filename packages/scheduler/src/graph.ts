/**
 * 의존성 그래프 — 위상 정렬 · 순환 검출. 작업 · 의존성의 의미는 모르고 id 와 간선만 본다.
 * 순서가 정해지지 않는 곳은 모두 id 의 문자열 순(코드 단위 비교)으로 정해 결과가 흔들리지 않게 한다.
 */

/** 간선 — from → to */
export interface Edge {
  id: string;
  from: string;
  to: string;
}

/** 문자열 최소 힙 — 위상 정렬에서 "지금 나올 수 있는 것 중 가장 작은 id" */
class MinHeap {
  private readonly items: string[] = [];

  get size(): number {
    return this.items.length;
  }

  push(value: string): void {
    const a = this.items;
    a.push(value);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]! <= a[i]!) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }

  pop(): string | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0 && last !== undefined) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]! < a[m]!) m = l;
        if (r < a.length && a[r]! < a[m]!) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * 위상 정렬 (Kahn). 동시에 나올 수 있는 노드는 id 가 작은 것부터 — 입력 순서와 상관없이 같은 결과.
 * nodes 에 없는 노드를 가리키는 간선은 무시한다.
 * @returns 순환이 있으면 null
 */
export function topologicalSort(nodes: readonly string[], edges: readonly Edge[]): string[] | null {
  const known = new Set(nodes);
  const indegree = new Map<string, number>();
  const out = new Map<string, string[]>();
  for (const n of known) indegree.set(n, 0);
  for (const e of edges) {
    if (!known.has(e.from) || !known.has(e.to)) continue;
    indegree.set(e.to, indegree.get(e.to)! + 1);
    const list = out.get(e.from);
    if (list) list.push(e.to);
    else out.set(e.from, [e.to]);
  }

  const heap = new MinHeap();
  for (const [n, d] of indegree) if (d === 0) heap.push(n);
  const order: string[] = [];
  while (heap.size > 0) {
    const n = heap.pop()!;
    order.push(n);
    for (const next of out.get(n) ?? []) {
      const d = indegree.get(next)! - 1;
      indegree.set(next, d);
      if (d === 0) heap.push(next);
    }
  }
  return order.length === known.size ? order : null;
}

/** 순환 하나 — nodeIds[i] → nodeIds[i+1] (마지막 → 첫째) 간선이 edgeIds[i] */
export interface Cycle {
  nodeIds: string[];
  edgeIds: string[];
}

/**
 * 그래프에서 순환 하나를 찾는다 (없으면 null).
 * 노드 · 간선을 id 순으로 훑는 DFS 라 같은 그래프면 늘 같은 순환을 돌려준다. 순환은 가장 작은 id 부터 시작하게 돌려 놓는다.
 */
export function findCycle(nodes: readonly string[], edges: readonly Edge[]): Cycle | null {
  const known = new Set(nodes);
  const out = new Map<string, Edge[]>();
  for (const e of edges) {
    if (!known.has(e.from) || !known.has(e.to)) continue;
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  for (const list of out.values()) list.sort((a, b) => cmp(a.to, b.to) || cmp(a.id, b.id));

  // 0 = 아직, 1 = 경로 위, 2 = 끝남
  const state = new Map<string, number>();
  const sorted = [...known].sort(cmp);
  for (const root of sorted) {
    if (state.get(root)) continue;
    // 반복 DFS — 경로(노드 · 들어온 간선)와 다음에 볼 간선 위치를 스택에 둔다
    const pathNodes: string[] = [root];
    const pathEdges: string[] = [];
    const cursor: number[] = [0];
    state.set(root, 1);
    while (pathNodes.length > 0) {
      const top = pathNodes.length - 1;
      const node = pathNodes[top]!;
      const list = out.get(node) ?? [];
      const i = cursor[top]!;
      if (i >= list.length) {
        state.set(node, 2);
        pathNodes.pop();
        cursor.pop();
        pathEdges.pop();
        continue;
      }
      cursor[top] = i + 1;
      const e = list[i]!;
      const s = state.get(e.to) ?? 0;
      if (s === 1) {
        const at = pathNodes.indexOf(e.to);
        return rotateCycle({
          nodeIds: pathNodes.slice(at),
          edgeIds: [...pathEdges.slice(at), e.id],
        });
      }
      if (s === 0) {
        state.set(e.to, 1);
        pathNodes.push(e.to);
        pathEdges.push(e.id);
        cursor.push(0);
      }
    }
  }
  return null;
}

/**
 * from → to 간선을 더하면 순환이 생기는가. 생기면 그 순환(새 간선 포함, newEdgeId 로 표시), 아니면 null.
 * from === to 면 노드 하나짜리 순환이다.
 */
export function findCycleWithEdge(edges: readonly Edge[], newEdge: Edge): Cycle | null {
  if (newEdge.from === newEdge.to) return { nodeIds: [newEdge.from], edgeIds: [newEdge.id] };
  const out = new Map<string, Edge[]>();
  for (const e of edges) {
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  for (const list of out.values()) list.sort((a, b) => cmp(a.to, b.to) || cmp(a.id, b.id));

  // newEdge.to 에서 newEdge.from 까지 가는 길이 있으면 순환 (BFS — 가장 짧은 길)
  const via = new Map<string, Edge>();
  const seen = new Set<string>([newEdge.to]);
  const queue: string[] = [newEdge.to];
  for (let qi = 0; qi < queue.length; qi++) {
    const node = queue[qi]!;
    if (node === newEdge.from) {
      const nodeIds: string[] = [];
      const edgeIds: string[] = [];
      let cur = node;
      while (cur !== newEdge.to) {
        const e = via.get(cur)!;
        nodeIds.push(e.from);
        edgeIds.push(e.id);
        cur = e.from;
      }
      nodeIds.reverse();
      edgeIds.reverse();
      // 지금 nodeIds = [to, …, from 앞], edgeIds = to → … → from. 마지막에 from 과 새 간선을 붙인다
      return rotateCycle({
        nodeIds: [...nodeIds, newEdge.from],
        edgeIds: [...edgeIds, newEdge.id],
      });
    }
    for (const e of out.get(node) ?? []) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      via.set(e.to, e);
      queue.push(e.to);
    }
  }
  return null;
}

/** 순환을 가장 작은 노드 id 부터 시작하게 돌린다 */
function rotateCycle(c: Cycle): Cycle {
  let min = 0;
  for (let i = 1; i < c.nodeIds.length; i++) if (c.nodeIds[i]! < c.nodeIds[min]!) min = i;
  return {
    nodeIds: [...c.nodeIds.slice(min), ...c.nodeIds.slice(0, min)],
    edgeIds: [...c.edgeIds.slice(min), ...c.edgeIds.slice(0, min)],
  };
}

/** 문자열 코드 단위 비교 (localeCompare 는 환경마다 다를 수 있어 쓰지 않는다) */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
