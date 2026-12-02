"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCreateGanttPlan } from "@/shared/api/queries";
import { todayKst } from "@/shared/lib/date";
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

/** 새 일정 — 이름 · 시작일(기본 오늘 KST). 만들면 편집 화면으로 */
export function NewPlanDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const create = useCreateGanttPlan();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(() => todayKst());
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("이름을 적어 주세요.");
      return;
    }
    setError(null);
    create.mutate(
      { name: name.trim(), startDate },
      {
        onSuccess: (r) => router.push(`/plans/edit?id=${r.id}`),
        onError: (err) => setError(err.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col">
          <DialogBody>
            <div className="flex flex-col gap-1.5">
              <DialogTitle>새 일정</DialogTitle>
              <DialogDescription>
                만든 사람이 소유자가 됩니다. 시작일이 주말 · 공휴일이면 그 뒤 첫 근무일부터
                계산해요.
              </DialogDescription>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="gantt-name">이름</Label>
              <Input
                id="gantt-name"
                value={name}
                maxLength={100}
                autoFocus
                onChange={(e) => setName(e.target.value)}
                placeholder="예: 신제품 개발 일정"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="gantt-start">시작일</Label>
              <Input
                id="gantt-start"
                type="date"
                className="num"
                value={startDate}
                required
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="m-0 text-[13px] text-bad-fg">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "만드는 중…" : "만들기"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
