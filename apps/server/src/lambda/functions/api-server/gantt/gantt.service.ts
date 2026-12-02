import {
  applyCommands,
  computeState,
  isStorableText,
  parseCommands,
  type GanttDependency,
  type GanttError,
  type GanttState,
  type GanttTask,
} from "@plan/gantt";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type GanttPlan } from "@prisma/client";

import type { AuthUser } from "../common/auth-user";
import { formatDate, parseDate, todayKst } from "../common/date";
import { PrismaService } from "../prisma/prisma.service";

import { canEditPlan, canManagePlan } from "./gantt-access";
import { summarizePlan, type PlanAggregate } from "./gantt-list";
import {
  diffById,
  rowToDependency,
  rowToTask,
  sameDependency,
  sameTask,
} from "./gantt-rows";
import type {
  CreateGanttPlanDto,
  DuplicateGanttPlanDto,
  GanttCommandsDto,
  SetGanttMembersDto,
  UpdateGanttPlanDto,
} from "./gantt.dto";

/** 일정당 작업 수 상한 */
export const MAX_TASKS_PER_PLAN = 5000;
/** raw UPDATE 한 문장에 넣는 행 수 — 바인딩 파라미터 상한(65535) 아래로 */
const UPDATE_CHUNK = 1000;

type Tx = Prisma.TransactionClient;

interface SaveResult {
  tasks: GanttTask[];
  removedTaskIds: string[];
  dependencies: GanttDependency[];
  removedDependencyIds: string[];
  violations: Record<string, string[]>;
}

/** 권한 확인을 통과한 일정 — 지정 편집자 id 포함 */
interface OpenedPlan {
  plan: GanttPlan;
  memberUserIds: number[];
}

/**
 * 일정 — 문서 · 편집자 · command 저장.
 * 규칙(command 검증 · 적용 · 계산)은 @plan/gantt (화면과 같은 코드), 여기는 권한 · 낙관적 잠금 · 저장만.
 * 로그인한 사용자는 모든 일정을 본다 (임시 기본값, gantt-access.ts). 없거나 삭제된 일정은 404
 */
@Injectable()
export class GanttService {
  private readonly logger = new Logger("Gantt");

  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  // ─── 목록 · 문서 ─────────────────────────────────────────────────────────

  /**
   * 목록 — 일정마다 문서를 계산하지 않는다. 저장된 계산값을 SQL 한 번으로 모아(planAggregates) 요약한다 (gantt-list.ts)
   */
  async list(user: AuthUser) {
    const today = todayKst();
    const [myMemberships, plans, aggregates] = await Promise.all([
      this.prisma.ganttMember.findMany({ where: { userId: user.id }, select: { planId: true } }),
      this.prisma.ganttPlan.findMany({
        where: { deletedAt: null },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      }),
      this.planAggregates(today),
    ]);
    const memberOf = new Set(myMemberships.map((m) => m.planId));
    const names = await this.userNames(
      plans.flatMap((p) => (p.updatedById === null ? [p.ownerId] : [p.ownerId, p.updatedById])),
    );
    return plans.map((p) => ({
      ...this.planHeader(p, names),
      ...summarizePlan(aggregates.get(p.id)),
      canEdit: canEditPlan({
        user,
        plan: p,
        memberUserIds: memberOf.has(p.id) ? [user.id] : [],
      }),
      canManage: canManagePlan({ user, plan: p, memberUserIds: [] }),
    }));
  }

  /**
   * 살아 있는 일정 전부의 요약 집계 — 한 문장. 리프 = 자기를 상위로 가진 작업이 없는 작업 (요약 작업 목록과 해시 조인)
   * 다음 마일스톤 = 진척 < 100 인 기간 0 리프 중 시작일이 가장 이른 것 (같으면 sort_key · id 순)
   */
  private async planAggregates(today: string): Promise<Map<number, PlanAggregate>> {
    const rows = await this.prisma.$queryRaw<(PlanAggregate & { planId: number })[]>`
      WITH live AS (SELECT id FROM gantt_plans WHERE deleted_at IS NULL),
      parents AS (
        SELECT DISTINCT t.plan_id, t.parent_id FROM gantt_tasks t JOIN live ON live.id = t.plan_id
        WHERE t.parent_id IS NOT NULL
      ),
      tk AS (
        SELECT t.plan_id, t.id, t.parent_id, t.name, t.duration, t.sort_key, t.start_date, t.end_date,
          t.calc_duration, t.calc_progress, (p.parent_id IS NULL) AS leaf
        FROM gantt_tasks t JOIN live ON live.id = t.plan_id
        LEFT JOIN parents p ON p.plan_id = t.plan_id AND p.parent_id = t.id
      ),
      agg AS (
        SELECT plan_id,
          COUNT(*)::int AS task_count,
          to_char(MIN(start_date), 'YYYY-MM-DD') AS span_start,
          to_char(MAX(end_date), 'YYYY-MM-DD') AS span_end,
          COUNT(*) FILTER (WHERE parent_id IS NULL)::int AS top_count,
          COALESCE(SUM(calc_duration) FILTER (WHERE parent_id IS NULL), 0)::float8 AS top_weight,
          COALESCE(SUM(calc_duration::float8 * calc_progress) FILTER (WHERE parent_id IS NULL), 0)::float8 AS top_weighted,
          COALESCE(SUM(calc_progress) FILTER (WHERE parent_id IS NULL), 0)::float8 AS top_progress_sum,
          COUNT(*) FILTER (WHERE leaf AND end_date < ${today}::date AND calc_progress < 100)::int AS late_count
        FROM tk GROUP BY plan_id
      ),
      ms AS (
        SELECT DISTINCT ON (plan_id) plan_id, name, to_char(start_date, 'YYYY-MM-DD') AS date
        FROM tk WHERE leaf AND duration = 0 AND calc_progress < 100
        ORDER BY plan_id, start_date, sort_key, id
      )
      SELECT agg.plan_id AS "planId", agg.task_count AS "taskCount", agg.span_start AS "spanStart",
        agg.span_end AS "spanEnd", agg.top_count AS "topCount", agg.top_weight AS "topWeight",
        agg.top_weighted AS "topWeighted", agg.top_progress_sum AS "topProgressSum",
        agg.late_count AS "lateCount", ms.name AS "nextMilestoneName", ms.date AS "nextMilestoneDate"
      FROM agg LEFT JOIN ms ON ms.plan_id = agg.plan_id`;
    return new Map(rows.map((r) => [r.planId, r]));
  }

  async create(user: AuthUser, dto: CreateGanttPlanDto) {
    this.assertName(dto.name);
    this.assertDate(dto.startDate);
    const plan = await this.prisma.ganttPlan.create({
      data: {
        name: dto.name.trim(),
        startDate: parseDate(dto.startDate),
        ownerId: user.id,
        updatedById: user.id,
      },
    });
    return { id: plan.id, version: plan.version };
  }

  /** 문서 전체 — 일정 · 작업 · 의존성(계산값 포함) · 공휴일 · 편집자 · 권한 · 위반 */
  async get(user: AuthUser, planId: number) {
    const { plan, memberUserIds } = await this.openPlan(planId);
    const [tasks, dependencies, holidays, owners] = await Promise.all([
      this.prisma.ganttTask.findMany({ where: { planId } }),
      this.prisma.ganttDependency.findMany({ where: { planId } }),
      this.prisma.holiday.findMany({ orderBy: { date: "asc" } }),
      this.userNames(plan.updatedById === null ? [plan.ownerId] : [plan.ownerId, plan.updatedById]),
    ]);
    const editorInfos = await this.userInfos(memberUserIds);
    const state: GanttState = {
      startDate: formatDate(plan.startDate),
      holidays: holidays.map((h) => formatDate(h.date)),
      tasks: tasks.map(rowToTask),
      dependencies: dependencies.map(rowToDependency),
    };
    // 계산해서 준다 (저장은 안 함) — 공휴일 · 시작일이 바뀌어 저장값이 낡았어도 화면은 지금 캘린더 기준 상태를 받는다.
    // 저장값은 다음 편집 때 맞춰진다. 위반 경고도 이 계산 결과
    const computed = computeState(state);
    if (!computed.ok) this.brokenState(planId, computed.error);
    const accessInput = { user, plan, memberUserIds };
    return {
      plan: this.planHeader(plan, owners),
      version: plan.version,
      tasks: computed.state.tasks,
      dependencies: computed.state.dependencies,
      holidays: holidays.map((h) => ({ date: formatDate(h.date), name: h.name })),
      editors: memberUserIds.map((id) => editorOf(id, editorInfos)),
      violations: computed.violations,
      canEdit: canEditPlan(accessInput),
      canManage: canManagePlan(accessInput),
    };
  }

  /** 이름 · 시작일. 시작일이 바뀌면 전체 재계산 + version+1. 문서 전체를 돌려준다 */
  async update(user: AuthUser, planId: number, dto: UpdateGanttPlanDto) {
    const opened = await this.openPlan(planId);
    this.assertCanEdit(user, opened);
    const { plan } = opened;
    if (dto.name !== undefined) this.assertName(dto.name);
    if (dto.startDate !== undefined) this.assertDate(dto.startDate);

    const startChanged =
      dto.startDate !== undefined && dto.startDate !== formatDate(plan.startDate);
    await this.prisma.$transaction(
      async (tx) => {
        await tx.ganttPlan.update({
          where: { id: planId },
          data: {
            updatedById: user.id,
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(startChanged && dto.startDate ? { startDate: parseDate(dto.startDate) } : {}),
          },
        });
        if (!startChanged) return;
        // 일정 행을 잠그고(version+1) 다시 계산 — 같은 일정의 command 저장과 차례로 돈다
        await tx.$executeRaw`UPDATE gantt_plans SET version = version + 1 WHERE id = ${planId}`;
        const state = await this.loadState(tx, planId);
        const computed = computeState(state);
        if (!computed.ok) this.brokenState(planId, computed.error);
        await this.saveChanges(tx, planId, state, computed.state);
      },
      { timeout: 20000 },
    );
    return this.get(user, planId);
  }

  /** 삭제 표시 — 소유자 · 관리자 */
  async remove(user: AuthUser, planId: number) {
    const opened = await this.openPlan(planId);
    if (!canManagePlan({ user, ...opened })) {
      throw new ForbiddenException("일정 소유자나 관리자만 삭제할 수 있습니다");
    }
    await this.prisma.ganttPlan.update({ where: { id: planId }, data: { deletedAt: new Date() } });
    return { id: planId };
  }

  /** 편집자 전체 교체 — 소유자 · 관리자. 소유자는 목록에 넣지 않는다(원래 편집 가능) */
  async setMembers(user: AuthUser, planId: number, dto: SetGanttMembersDto) {
    const opened = await this.openPlan(planId);
    const { plan } = opened;
    if (!canManagePlan({ user, ...opened })) {
      throw new ForbiddenException("일정 소유자나 관리자만 편집자를 정할 수 있습니다");
    }
    const userIds = [...new Set(dto.userIds)].filter((id) => id !== plan.ownerId);
    const found = await this.prisma.user.findMany({
      where: { id: { in: userIds }, isActive: true },
      select: { id: true },
    });
    if (found.length !== userIds.length) {
      throw new BadRequestException("없거나 사용할 수 없는 사용자가 있습니다");
    }
    await this.prisma.$transaction([
      this.prisma.ganttMember.deleteMany({ where: { planId } }),
      this.prisma.ganttMember.createMany({ data: userIds.map((userId) => ({ planId, userId })) }),
    ]);
    const infos = await this.userInfos(userIds);
    return { editors: userIds.map((id) => editorOf(id, infos)) };
  }

  /**
   * 복제 — 작업 · 의존성(자기 값 + 저장된 계산값)을 그대로 새 일정으로. 만든 사람이 새 일정의 소유자, 편집자는 옮기지 않는다.
   * 열람할 수 있으면(로그인한 사용자 전부) 복제할 수 있다. 시작일 · 공휴일이 같아 계산값도 그대로 맞다
   */
  async duplicate(user: AuthUser, planId: number, dto: DuplicateGanttPlanDto) {
    const { plan } = await this.openPlan(planId);
    const name = (dto.name ?? `${plan.name} (사본)`).trim().slice(0, 100);
    if (!name) throw new BadRequestException("이름을 적어 주세요");
    this.assertName(name);
    const created = await this.prisma.$transaction(
      async (tx) => {
        const copy = await tx.ganttPlan.create({
          data: { name, startDate: plan.startDate, ownerId: user.id, updatedById: user.id },
        });
        const [tasks, dependencies] = await Promise.all([
          tx.ganttTask.findMany({ where: { planId } }),
          tx.ganttDependency.findMany({ where: { planId } }),
        ]);
        for (let i = 0; i < tasks.length; i += UPDATE_CHUNK) {
          await tx.ganttTask.createMany({
            data: tasks
              .slice(i, i + UPDATE_CHUNK)
              .map(({ createdAt: _c, updatedAt: _u, ...t }) => ({ ...t, planId: copy.id })),
          });
        }
        for (let i = 0; i < dependencies.length; i += UPDATE_CHUNK) {
          await tx.ganttDependency.createMany({
            data: dependencies
              .slice(i, i + UPDATE_CHUNK)
              .map(({ createdAt: _c, updatedAt: _u, ...d }) => ({ ...d, planId: copy.id })),
          });
        }
        return copy;
      },
      { timeout: 20000 },
    );
    return { id: created.id, version: created.version };
  }

  // ─── command ─────────────────────────────────────────────────────────────

  /**
   * command 묶음 저장 — 한 트랜잭션: version 조건부 UPDATE 로 일정 행을 차지(동시 요청 중 하나만) →
   * 상태 읽기 → 적용(@plan/gantt) → 전체 계산 → 저장된 값과 달라진 행만 저장.
   * 도메인 오류 400(code · message · commandIndex) · 버전 충돌 409 · 권한 403 · 없는 일정 404
   */
  async applyCommands(user: AuthUser, planId: number, dto: GanttCommandsDto) {
    const opened = await this.openPlan(planId);
    this.assertCanEdit(user, opened);
    const { plan } = opened;
    const parsed = parseCommands(dto.commands);
    if (!parsed.ok) this.domainError(parsed.error);
    if (parsed.commands.length === 0) {
      // 빈 묶음 — 아무것도 바꾸지 않고 지금 version 을 돌려준다 (버전 검사도 하지 않음)
      const computed = computeState(await this.loadState(this.prisma, planId));
      if (!computed.ok) this.brokenState(planId, computed.error);
      const empty: SaveResult = {
        tasks: [],
        removedTaskIds: [],
        dependencies: [],
        removedDependencyIds: [],
        violations: computed.violations,
      };
      return { version: plan.version, ...empty };
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const claimed = await tx.$executeRaw`
          UPDATE gantt_plans SET version = version + 1, updated_at = ${utcNow()}, updated_by_id = ${user.id}
          WHERE id = ${planId} AND version = ${dto.baseVersion} AND deleted_at IS NULL`;
        if (claimed === 0) this.conflict();

        const state = await this.loadState(tx, planId);
        // 적용 전에 먼저 계산 — 공휴일 · 시작일이 바뀌어 저장된 계산값이 낡았어도 command 가 지금 캘린더의 값을 쓰게
        // (예: mode 만 manual 로 바꿀 때의 "지금 시작일"). diff 는 DB 에 저장된 값(state)과 비교해 낡은 행도 함께 맞춘다
        const current = computeState(state);
        if (!current.ok) this.brokenState(planId, current.error);
        const applied = applyCommands(current.state, parsed.commands);
        if (!applied.ok) this.domainError(applied.error);
        if (applied.state.tasks.length > MAX_TASKS_PER_PLAN) {
          throw new BadRequestException({
            code: "TOO_MANY_TASKS",
            message: `한 일정의 작업은 ${MAX_TASKS_PER_PLAN.toLocaleString()}개까지입니다`,
          });
        }
        const computed = computeState(applied.state);
        if (!computed.ok) this.brokenState(planId, computed.error);
        const saved = await this.saveChanges(tx, planId, state, computed.state);
        return { ...saved, violations: computed.violations };
      },
      { timeout: 20000 },
    );
    return { version: dto.baseVersion + 1, ...result };
  }

  // ─── 내부 ────────────────────────────────────────────────────────────────

  private async loadState(tx: Tx, planId: number): Promise<GanttState> {
    const [plan, tasks, dependencies, holidays] = await Promise.all([
      tx.ganttPlan.findUniqueOrThrow({ where: { id: planId } }),
      tx.ganttTask.findMany({ where: { planId } }),
      tx.ganttDependency.findMany({ where: { planId } }),
      tx.holiday.findMany({ select: { date: true } }),
    ]);
    return {
      startDate: formatDate(plan.startDate),
      holidays: holidays.map((h) => formatDate(h.date)),
      tasks: tasks.map(rowToTask),
      dependencies: dependencies.map(rowToDependency),
    };
  }

  /** 저장된 상태(before)와 계산 결과(after)를 비교해 달라진 행만 쓴다 */
  private async saveChanges(
    tx: Tx,
    planId: number,
    before: GanttState,
    after: GanttState,
  ): Promise<Omit<SaveResult, "violations">> {
    const taskDiff = diffById(before.tasks, after.tasks, sameTask);
    const depDiff = diffById(before.dependencies, after.dependencies, sameDependency);

    if (depDiff.removedIds.length > 0) {
      await tx.ganttDependency.deleteMany({ where: { planId, id: { in: depDiff.removedIds } } });
    }
    if (taskDiff.removedIds.length > 0) {
      await tx.ganttTask.deleteMany({ where: { planId, id: { in: taskDiff.removedIds } } });
    }
    if (taskDiff.created.length > 0) {
      await tx.ganttTask.createMany({ data: taskDiff.created.map((t) => taskData(planId, t)) });
    }
    for (let i = 0; i < taskDiff.updated.length; i += UPDATE_CHUNK) {
      await updateTasks(tx, planId, taskDiff.updated.slice(i, i + UPDATE_CHUNK));
    }
    if (depDiff.created.length > 0) {
      await tx.ganttDependency.createMany({
        data: depDiff.created.map((d) => ({
          planId,
          id: d.id,
          predecessorId: d.predecessorId,
          successorId: d.successorId,
          type: d.type,
          lag: d.lag,
        })),
      });
    }
    for (let i = 0; i < depDiff.updated.length; i += UPDATE_CHUNK) {
      await updateDependencies(tx, planId, depDiff.updated.slice(i, i + UPDATE_CHUNK));
    }
    return {
      tasks: [...taskDiff.created, ...taskDiff.updated],
      removedTaskIds: taskDiff.removedIds,
      dependencies: [...depDiff.created, ...depDiff.updated],
      removedDependencyIds: depDiff.removedIds,
    };
  }

  /** 살아 있는 일정 + 지정 편집자 (편집자는 지정한 순서). 없거나 삭제됐으면 404 */
  private async openPlan(planId: number): Promise<OpenedPlan> {
    const plan = await this.prisma.ganttPlan.findFirst({ where: { id: planId, deletedAt: null } });
    if (!plan) throw new NotFoundException("일정을 찾을 수 없습니다");
    const members = await this.prisma.ganttMember.findMany({
      where: { planId },
      orderBy: { id: "asc" },
      select: { userId: true },
    });
    return { plan, memberUserIds: members.map((m) => m.userId) };
  }

  private assertCanEdit(user: AuthUser, opened: OpenedPlan) {
    if (!canEditPlan({ user, ...opened })) {
      throw new ForbiddenException("이 일정을 편집할 권한이 없습니다");
    }
  }

  /** NUL · 짝 없는 서러게이트는 PostgreSQL text 에 저장할 수 없다 — 작업 이름과 같은 검사(@plan/gantt) */
  private assertName(value: string) {
    if (!isStorableText(value)) {
      throw new BadRequestException("일정 이름에 저장할 수 없는 글자(NUL 등)는 넣을 수 없습니다");
    }
  }

  private assertDate(value: string) {
    if (formatDateSafe(value) !== value) {
      throw new BadRequestException("없는 날짜입니다");
    }
  }

  private planHeader(p: GanttPlan, owners: Map<number, string>) {
    return {
      id: p.id,
      name: p.name,
      startDate: formatDate(p.startDate),
      ownerId: p.ownerId,
      ownerName: owners.get(p.ownerId) ?? "",
      updatedAt: p.updatedAt,
      /** 마지막으로 고친 사람 — 이 기록이 생기기 전 일정은 null */
      updatedByName: p.updatedById === null ? null : (owners.get(p.updatedById) ?? null),
    };
  }

  private async userInfos(ids: number[]): Promise<Map<number, { name: string; email: string }>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, { name: r.name, email: r.email }]));
  }

  private async userNames(ids: number[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private domainError(error: GanttError): never {
    throw new BadRequestException({ ...error });
  }

  private brokenState(planId: number, error: GanttError): never {
    this.logger.error(`일정 ${planId} 계산 실패: ${error.code} ${error.message}`);
    throw new InternalServerErrorException("일정 데이터를 계산할 수 없습니다");
  }

  private conflict(): never {
    throw new ConflictException("다른 곳에서 먼저 저장한 내용이 있어요. 최신 내용을 불러와 주세요");
  }
}

/** 편집자 한 명 — 이름 · 이메일 (목록 화면 편집자 관리에서 이메일로 보여 준다) */
function editorOf(id: number, infos: Map<number, { name: string; email: string }>) {
  const info = infos.get(id);
  return { userId: id, name: info?.name ?? "", email: info?.email ?? "" };
}

/** "YYYY-MM-DD" 가 실제 날짜면 그대로, 아니면 다른 값 (2026-02-30 → 2026-03-02) */
function formatDateSafe(value: string): string {
  const d = parseDate(value);
  return Number.isNaN(d.getTime()) ? "" : formatDate(d);
}

function taskData(planId: number, t: GanttTask): Prisma.GanttTaskCreateManyInput {
  return {
    planId,
    id: t.id,
    parentId: t.parentId,
    sortKey: t.sortKey,
    name: t.name,
    mode: t.mode,
    duration: t.duration,
    progress: t.progress,
    manualStart: t.manualStart ? parseDate(t.manualStart) : null,
    owner: t.owner ?? null,
    note: t.note ?? null,
    category: t.category ?? null,
    startDate: parseDate(t.startDate),
    endDate: parseDate(t.endDate),
    calcDuration: t.calcDuration,
    calcProgress: t.calcProgress,
  };
}

/**
 * raw SQL 의 수정 시각 — Prisma 가 다른 곳에서 쓰는 것과 같은 UTC 기준 (timestamp 열에 UTC 벽시계 값).
 * now() 를 쓰면 DB 세션 시간대(Asia/Seoul) 값이 timestamp(시간대 없음) 열에 들어가 9시간 앞선다.
 * JS Date 를 바인딩하면 Prisma 는 timestamptz 로 보내므로, 열에 넣을 때 세션 시간대로 바뀌지 않게 UTC 로 바꿔 넣는다
 */
const utcNow = () => Prisma.sql`(${new Date()}::timestamptz AT TIME ZONE 'UTC')`;

/** 행마다 다른 값 일괄 UPDATE — 값은 모두 바인딩 파라미터 */
async function updateTasks(tx: Tx, planId: number, tasks: readonly GanttTask[]) {
  if (tasks.length === 0) return;
  const values = Prisma.join(
    tasks.map(
      (t) =>
        Prisma.sql`(${t.id}::varchar, ${t.parentId}::varchar, ${t.sortKey}::text, ${t.name}::text,
          ${t.mode}::varchar, ${t.duration}::int, ${t.progress}::int, ${t.manualStart}::date,
          ${t.owner ?? null}::varchar, ${t.note ?? null}::text, ${t.category ?? null}::varchar, ${t.startDate}::date, ${t.endDate}::date, ${t.calcDuration}::int, ${t.calcProgress}::int)`,
    ),
  );
  await tx.$executeRaw`
    UPDATE gantt_tasks AS t SET
      parent_id = v.parent_id, sort_key = v.sort_key, name = v.name, mode = v.mode,
      duration = v.duration, progress = v.progress, manual_start = v.manual_start, owner = v.owner, note = v.note, category = v.category,
      start_date = v.start_date, end_date = v.end_date,
      calc_duration = v.calc_duration, calc_progress = v.calc_progress, updated_at = ${utcNow()}
    FROM (VALUES ${values}) AS v(id, parent_id, sort_key, name, mode, duration, progress,
      manual_start, owner, note, category, start_date, end_date, calc_duration, calc_progress)
    WHERE t.plan_id = ${planId} AND t.id = v.id`;
}

async function updateDependencies(tx: Tx, planId: number, deps: readonly GanttDependency[]) {
  if (deps.length === 0) return;
  const values = Prisma.join(
    deps.map(
      (d) =>
        Prisma.sql`(${d.id}::varchar, ${d.predecessorId}::varchar, ${d.successorId}::varchar,
          ${d.type}::varchar, ${d.lag}::int)`,
    ),
  );
  await tx.$executeRaw`
    UPDATE gantt_dependencies AS d SET
      predecessor_id = v.predecessor_id, successor_id = v.successor_id,
      type = v.type, lag = v.lag, updated_at = ${utcNow()}
    FROM (VALUES ${values}) AS v(id, predecessor_id, successor_id, type, lag)
    WHERE d.plan_id = ${planId} AND d.id = v.id`;
}
