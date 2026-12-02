/**
 * 09. 공휴일 목록 — GET /holidays?from&to (로그인 필요, 범위 최대 5년, 생략하면 전체)
 *
 * 일정 문서(GET /plans/:id)의 holidays 와 같은 표(holidays)를 읽는다. 공휴일은 테스트에서 직접 넣는다 (가상의 날짜)
 */
import type { GanttService } from "../../src/lambda/functions/api-server/gantt/gantt.service";

import type { ApiOf, ErrorBody } from "./support/http";
import { setupSuite } from "./support/suite";

type Doc = ApiOf<GanttService["get"]>;
type Holiday = { date: string; name: string };

const t = setupSuite();

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

beforeEach(async () => {
  await t.ctx.prisma.holiday.createMany({
    data: [
      { date: d("2027-01-01"), name: "신정" },
      { date: d("2026-12-25"), name: "성탄절" },
      { date: d("2026-10-09"), name: "한글날" },
      { date: d("2031-03-01"), name: "삼일절" },
    ],
  });
});

const list = (query?: Record<string, string | undefined>) =>
  t.ctx.api.get<Holiday[]>("holidays", { token: t.token("member1"), query });

describe("공휴일 목록", () => {
  it("범위 안 공휴일을 날짜순으로 — 양 끝 포함", async () => {
    const r = await list({ from: "2026-12-25", to: "2027-01-01" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual([
      { date: "2026-12-25", name: "성탄절" },
      { date: "2027-01-01", name: "신정" },
    ]);
  });

  it("생략하면 전체 — 일정 문서의 holidays 와 같다", async () => {
    const all = await list();
    expect(all.status).toBe(200);
    expect(all.body.map((h) => h.date)).toEqual([
      "2026-10-09",
      "2026-12-25",
      "2027-01-01",
      "2031-03-01",
    ]);

    const created = await t.ctx.api.post<{ id: number }>(
      "plans",
      { name: "공휴일 일정", startDate: "2026-11-16" },
      { token: t.token("member1") },
    );
    const doc = await t.ctx.api.get<Doc>(`plans/${created.body.id}`, {
      token: t.token("member1"),
    });
    expect(doc.body.holidays).toEqual(all.body);
  });

  it("범위에 하나도 없으면 빈 배열", async () => {
    const r = await list({ from: "2026-11-01", to: "2026-11-30" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual([]);
  });

  it("5년까지 — 넘으면 400", async () => {
    const ok = await list({ from: "2026-03-02", to: "2031-03-01" });
    expect(ok.status).toBe(200);
    expect(ok.body.map((h) => h.date)).toEqual([
      "2026-10-09",
      "2026-12-25",
      "2027-01-01",
      "2031-03-01",
    ]);

    const over = await list({ from: "2026-03-01", to: "2031-03-01" });
    expect(over.status).toBe(400);
    expect((over.body as unknown as ErrorBody).message).toContain("5년");
  });

  it("형식이 틀리거나 · 없는 날짜 · 뒤집힌 범위 · 한쪽만 · 모르는 필드는 400", async () => {
    for (const query of [
      { from: "2026/12/01", to: "2026-12-31" },
      { from: "2026-02-30", to: "2026-03-31" },
      { from: "2026-12-31", to: "2026-12-01" },
      { from: "2026-12-01" },
      { to: "2026-12-31" },
      { from: "2026-12-01", to: "2026-12-31", year: "2026" },
    ]) {
      const r = await list(query);
      expect(r.status, JSON.stringify(query)).toBe(400);
    }
  });

  it("로그인하지 않으면 401", async () => {
    const r = await t.ctx.api.get("holidays", { query: { from: "2026-12-01", to: "2026-12-31" } });
    expect(r.status).toBe(401);
  });
});
