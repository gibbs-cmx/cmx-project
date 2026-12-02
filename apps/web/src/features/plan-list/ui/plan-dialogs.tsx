"use client";

import { X } from "lucide-react";
import { useState } from "react";

import { api } from "@/shared/api/api";
import { ApiError } from "@/shared/api/http";
import { usePlanActions, usePlanEditors } from "@/shared/api/queries";
import type { GanttEditor, GanttPlanSummary } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

import type { ToastMessage } from "./list-toast";

/** 목록 행 메뉴가 여는 대화상자 */
export type PlanDialogKind = "rename" | "startDate" | "editors" | "duplicate" | "delete";

interface DialogProps {
  plan: GanttPlanSummary;
  onClose: () => void;
  notify: (message: ToastMessage) => void;
}

/** 열린 대화상자 하나 — 닫으면 base-ui 가 ⋯ 단추로 초점을 돌려준다 */
export function PlanDialog({ kind, ...props }: DialogProps & { kind: PlanDialogKind }) {
  const Body = {
    rename: RenameForm,
    startDate: StartDateForm,
    editors: EditorsForm,
    duplicate: DuplicateForm,
    delete: DeleteForm,
  }[kind];
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className={kind === "editors" ? "sm:max-w-lg" : undefined}>
        <Body {...props} />
      </DialogContent>
    </Dialog>
  );
}

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="m-0 text-[13px] text-bad-fg">
      {error}
    </p>
  );
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : "요청에 실패했습니다");

function RenameForm({ plan, onClose, notify }: DialogProps) {
  const { update } = usePlanActions();
  const [name, setName] = useState(plan.name);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!next) return setError("이름을 적어 주세요.");
    if (next === plan.name) return onClose();
    update.mutate(
      { planId: plan.id, input: { name: next } },
      {
        onSuccess: () => {
          notify({ text: "이름을 바꿨어요" });
          onClose();
        },
        onError: (err) => setError(messageOf(err)),
      },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-col">
      <DialogBody>
        <DialogTitle>이름 바꾸기</DialogTitle>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-rename">이름</Label>
          <Input
            id="plan-rename"
            value={name}
            maxLength={100}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <ErrorText error={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          취소
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "저장 중…" : "저장"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function StartDateForm({ plan, onClose, notify }: DialogProps) {
  const { update } = usePlanActions();
  const [startDate, setStartDate] = useState(plan.startDate);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!startDate) return setError("날짜를 골라 주세요.");
    if (startDate === plan.startDate) return onClose();
    update.mutate(
      { planId: plan.id, input: { startDate } },
      {
        onSuccess: () => {
          notify({ text: "시작일을 바꾸고 날짜를 다시 계산했어요" });
          onClose();
        },
        onError: (err) => setError(messageOf(err)),
      },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-col">
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <DialogTitle>시작일 바꾸기</DialogTitle>
          <DialogDescription>
            시작일을 바꾸면 <b className="text-ink-soft">자동 일정 작업의 날짜가 모두 다시 계산</b>
            됩니다. 날짜를 직접 정한 작업(핀)은 그대로예요. 주말 · 공휴일이면 그 뒤 첫 근무일부터
            셉니다.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-start">시작일</Label>
          <Input
            id="plan-start"
            type="date"
            className="num"
            value={startDate}
            required
            autoFocus
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
        <ErrorText error={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          취소
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "계산 중…" : "바꾸기"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * 편집자 관리 — 연구소(lab-system) 계정 이메일로 추가 · 빼기, [저장]에 전체 교체(POST plans/:id/members).
 * 사용자 표는 로그인할 때 생기므로 COMMAX Project 에 한 번도 로그인하지 않은 사람은 아직 추가할 수 없다(서버 404 USER_NOT_FOUND)
 */
function EditorsForm({ plan, onClose, notify }: DialogProps) {
  const current = usePlanEditors(plan.id);
  const { setMembers } = usePlanActions();
  const [draft, setDraft] = useState<GanttEditor[] | null>(null);
  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editors = draft ?? current.data ?? [];
  const changed =
    draft !== null &&
    draft.map((e) => e.userId).join(",") !== (current.data ?? []).map((e) => e.userId).join(",");

  const add = async () => {
    const value = email.trim().toLowerCase();
    if (!value) return;
    setError(null);
    if (editors.some((e) => e.email === value)) {
      setError("이미 편집자예요.");
      return;
    }
    setAdding(true);
    try {
      const user = await api.lookupUser(value);
      if (user.id === plan.ownerId) {
        setError("소유자는 원래 편집할 수 있어요.");
      } else {
        setDraft([...editors, { userId: user.id, name: user.name, email: user.email }]);
        setEmail("");
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? `${value} — ${err.message}`
          : messageOf(err),
      );
    } finally {
      setAdding(false);
    }
  };

  const save = () => {
    setMembers.mutate(
      { planId: plan.id, userIds: editors.map((e) => e.userId) },
      {
        onSuccess: () => {
          notify({ text: "편집자를 저장했어요" });
          onClose();
        },
        onError: (err) => setError(messageOf(err)),
      },
    );
  };

  return (
    <div className="flex flex-col">
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <DialogTitle>편집자 관리</DialogTitle>
          <DialogDescription>
            「{plan.name}」을 고칠 수 있는 사람. 연구소 계정 이메일로 추가합니다. 편집자가 아니어도
            로그인한 사람은 누구나 볼 수 있어요.
          </DialogDescription>
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="plan-editor-email">이메일</Label>
            <Input
              id="plan-editor-email"
              type="email"
              autoFocus
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@commax.com"
            />
          </div>
          <Button type="submit" variant="outline" disabled={adding || !email.trim()}>
            {adding ? "찾는 중…" : "추가"}
          </Button>
        </form>
        <ErrorText error={error} />
        <ul className="m-0 flex list-none flex-col p-0" aria-label="편집자 목록">
          <li className="flex h-11 items-center gap-3 border-b border-line-soft text-[13px]">
            <span className="flex-1 font-semibold text-ink">{plan.ownerName || "—"}</span>
            <span className="rounded-full bg-track px-2 py-0.5 text-[11px] font-semibold text-sub">
              소유자
            </span>
          </li>
          {current.isLoading && (
            <li className="py-3 text-[13px] text-muted-foreground">불러오는 중…</li>
          )}
          {current.error && (
            <li className="py-3 text-[13px] text-bad-fg">{current.error.message}</li>
          )}
          {editors.map((e) => (
            <li
              key={e.userId}
              className="flex h-11 items-center gap-3 border-b border-line-soft text-[13px]"
            >
              <span className="min-w-0 flex-1 truncate">
                <b className="font-semibold text-ink">{e.name || "—"}</b>
                <span className="ml-2 text-muted-foreground">{e.email}</span>
              </span>
              <button
                type="button"
                aria-label={`${e.name || e.email} 빼기`}
                onClick={() => setDraft(editors.filter((x) => x.userId !== e.userId))}
                className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-track hover:text-ink focus-visible:ring-4 focus-visible:ring-ring/20"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
          {current.isSuccess && editors.length === 0 && (
            <li className="py-3 text-[13px] text-muted-foreground">
              아직 편집자가 없어요. 소유자와 관리자만 고칠 수 있습니다.
            </li>
          )}
        </ul>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          취소
        </Button>
        <Button type="button" onClick={save} disabled={!changed || setMembers.isPending}>
          {setMembers.isPending ? "저장 중…" : "저장"}
        </Button>
      </DialogFooter>
    </div>
  );
}

function DuplicateForm({ plan, onClose, notify }: DialogProps) {
  const { duplicate } = usePlanActions();
  const [name, setName] = useState(`${plan.name} (사본)`.slice(0, 100));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!next) return setError("이름을 적어 주세요.");
    duplicate.mutate(
      { planId: plan.id, name: next },
      {
        onSuccess: (r) => {
          notify({
            text: `「${next}」을 만들었어요`,
            action: { label: "열기", href: `/plans/edit/?id=${r.id}` },
          });
          onClose();
        },
        onError: (err) => setError(messageOf(err)),
      },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-col">
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <DialogTitle>복제해서 새 일정</DialogTitle>
          <DialogDescription>
            작업 {plan.taskCount.toLocaleString()}개와 순서(의존성) · 시작일을 그대로 복사합니다. 새
            일정의 소유자는 나, 편집자는 옮기지 않아요.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-dup-name">새 일정 이름</Label>
          <Input
            id="plan-dup-name"
            value={name}
            maxLength={100}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <ErrorText error={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          취소
        </Button>
        <Button type="submit" disabled={duplicate.isPending}>
          {duplicate.isPending ? "복제 중…" : "복제"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DeleteForm({ plan, onClose, notify }: DialogProps) {
  const { remove } = usePlanActions();
  const [error, setError] = useState<string | null>(null);
  const submit = () =>
    remove.mutate(plan.id, {
      onSuccess: () => {
        notify({ text: `「${plan.name}」을 삭제했어요` });
        onClose();
      },
      onError: (err) => setError(messageOf(err)),
    });
  return (
    <div className="flex flex-col">
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <DialogTitle>일정을 삭제할까요?</DialogTitle>
          <DialogDescription>
            「<b className="text-ink-soft">{plan.name}</b>」과 작업{" "}
            {plan.taskCount.toLocaleString()}개가 목록과 링크에서 사라집니다.{" "}
            <b className="text-bad-fg">되돌릴 수 없어요.</b>
          </DialogDescription>
        </div>
        <ErrorText error={error} />
      </DialogBody>
      <DialogFooter>
        {/* 실수로 Enter 를 눌러도 지워지지 않게 처음 초점은 [취소] */}
        <Button type="button" variant="outline" onClick={onClose} autoFocus>
          취소
        </Button>
        <Button type="button" variant="danger" onClick={submit} disabled={remove.isPending}>
          {remove.isPending ? "삭제 중…" : "삭제"}
        </Button>
      </DialogFooter>
    </div>
  );
}
