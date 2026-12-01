import { describe, expect, it } from "vitest";

import { findCycle, topologicalSort, type Edge } from "./graph";

const e = (from: string, to: string): Edge => ({ id: `${from}>${to}`, from, to });

describe("topologicalSort", () => {
  it("선행이 먼저, 순서가 같으면 id 순", () => {
    expect(topologicalSort(["d", "c", "b", "a"], [e("c", "a"), e("d", "b")])).toEqual([
      "c",
      "a",
      "d",
      "b",
    ]);
  });

  it("입력 순서와 상관없이 같은 결과", () => {
    const nodes = ["n1", "n2", "n3", "n4", "n5"];
    const edges = [e("n5", "n1"), e("n4", "n2"), e("n1", "n3")];
    const a = topologicalSort(nodes, edges);
    expect(topologicalSort([...nodes].reverse(), [...edges].reverse())).toEqual(a);
  });

  it("순환이면 null", () => {
    expect(topologicalSort(["a", "b"], [e("a", "b"), e("b", "a")])).toBeNull();
  });

  it("목록에 없는 노드를 가리키는 간선은 무시한다", () => {
    expect(topologicalSort(["b", "a"], [e("x", "a"), e("b", "y")])).toEqual(["a", "b"]);
  });
});

describe("findCycle", () => {
  it("없으면 null", () => {
    expect(findCycle(["a", "b", "c"], [e("a", "b"), e("b", "c"), e("a", "c")])).toBeNull();
  });

  it("순환 하나를 가장 작은 id 부터", () => {
    expect(findCycle(["x", "y", "z"], [e("z", "x"), e("y", "z"), e("x", "y")])).toEqual({
      nodeIds: ["x", "y", "z"],
      edgeIds: ["x>y", "y>z", "z>x"],
    });
  });
});
