"use client";

import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";

import { useGanttEditor } from "../model/store";

/**
 * 단축키 패널 (UX 개선 2차 P0-6) — 도구 막대의 키보드 단추 · ? 키로 연다. Esc 로 닫으면 연 곳으로 초점이 돌아간다.
 * 목업(editor.reference.html `s-keys`) 가운데 지금 되는 키만 적는다 (잘라내기 · T · G 는 아직 없다). M 은 간트 재디자인, 찾기 · 채우기 · 진척 끌기는 UX 개선 P1 에서 더했다.
 * 열람 전용이면 편집 키는 빼고 보여 준다
 */

type Row = { label: string; keys: string[]; edit?: boolean };
type Group = { title: string; rows: Row[]; edit?: boolean };

const LEFT: Group[] = [
  {
    title: "입력 · 이동",
    rows: [
      { label: "옆 칸으로 (고친 값 확정)", keys: ["Tab"] },
      { label: "앞 칸으로", keys: ["Shift", "Tab"] },
      { label: "아래 행 · 이름 칸이면 아래에 새 작업", keys: ["Enter"], edit: true },
      { label: "칸 고치기 · 그냥 글자를 쳐도 됨 (M 은 마일스톤 키)", keys: ["F2"], edit: true },
      { label: "고치던 것 취소", keys: ["Esc"], edit: true },
      { label: "날짜 칸 달력으로", keys: ["Alt", "↓"], edit: true },
      { label: "첫 행 · 마지막 행", keys: ["Ctrl", "↑", "↓"] },
      { label: "여러 행 고르기", keys: ["Shift", "↑", "↓"] },
      { label: "찾기 (이름 · 담당 · 구분 · 비고)", keys: ["Ctrl", "F"] },
      { label: "찾기 칸에서 다음 · 이전", keys: ["Enter", "Shift+Enter"] },
    ],
  },
  {
    title: "구조",
    rows: [
      { label: "들여쓰기 · 내어쓰기", keys: ["Alt", "Shift", "→", "←"], edit: true },
      { label: "행 위 · 아래로 옮기기", keys: ["Alt", "Shift", "↑", "↓"], edit: true },
      { label: "위에 작업 넣기", keys: ["Insert"], edit: true },
      { label: "아래에 작업 넣기", keys: ["Ctrl", "Enter"], edit: true },
      { label: "고른 행 순서대로 연결", keys: ["Ctrl", "F2"], edit: true },
      { label: "고른 행을 마일스톤으로 (기간 0)", keys: ["M"], edit: true },
      { label: "행 삭제", keys: ["Ctrl", "Delete"], edit: true },
      { label: "접기 · 펴기", keys: ["Alt", "←", "→"] },
    ],
  },
];

const RIGHT: Group[] = [
  {
    title: "편집",
    rows: [
      { label: "실행 취소 · 다시 실행", keys: ["Ctrl", "Z", "Y"], edit: true },
      { label: "복사 · 붙여넣기", keys: ["Ctrl", "C", "V"] },
      { label: "칸 비우기", keys: ["Delete"], edit: true },
      { label: "아래로 채우기 (고른 범위의 맨 위 값)", keys: ["Ctrl", "D"], edit: true },
      { label: "비고 편집 (Ctrl+Enter 저장)", keys: ["Shift", "F2"], edit: true },
      { label: "행 메뉴 (우클릭)", keys: ["Shift", "F10"] },
    ],
  },
  {
    title: "보기",
    rows: [
      { label: "확대 · 축소", keys: ["Ctrl", "휠"] },
      { label: "진척률 — 막대 아래 세모 끌기 (Shift 1%)", keys: ["끌기"], edit: true },
      { label: "단축키 패널", keys: ["?"] },
      { label: "열 너비 — 머리글 경계 끌기 · 두 번 누르면 내용에 맞춤", keys: ["끌기"] },
    ],
  },
  {
    title: "칸에 쓰는 법",
    edit: true,
    rows: [
      { label: "기간", keys: ["5 · 5일 · 2주"] },
      { label: "날짜", keys: ["12/7 · 1207 · +3"] },
      { label: "종료일 → 기간이 바뀐다", keys: ["12/11"] },
      { label: "선행 (행 번호)", keys: ["3 · 3FS+2 · 5SS-1"] },
      { label: "진척률", keys: ["50 · 50%"] },
    ],
  },
];

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="num inline-flex h-[18px] items-center rounded-[5px] bg-white px-[5px] text-[11px] font-medium text-ink-soft shadow-[inset_0_0_0_1px_var(--color-line-strong),0_1px_0_var(--color-line-strong)]">
      {children}
    </kbd>
  );
}

function Column({ groups, canEdit }: { groups: Group[]; canEdit: boolean }) {
  return (
    <div>
      {groups
        .filter((g) => canEdit || !g.edit)
        .map((g) => (
          <section key={g.title}>
            <h3 className="m-0 mt-2.5 mb-0.5 text-[11px] font-semibold text-muted-foreground">
              {g.title}
            </h3>
            <dl className="m-0">
              {g.rows
                .filter((r) => canEdit || !r.edit)
                .map((r) => (
                  <div
                    key={r.label}
                    className="flex h-[26px] items-center justify-between gap-2 text-[12.5px] text-ink-soft"
                  >
                    <dt>{r.label}</dt>
                    <dd className="m-0 flex flex-none gap-[3px]">
                      {g.title === "칸에 쓰는 법" ? (
                        <span className="num">{r.keys[0]}</span>
                      ) : (
                        r.keys.map((k) => <Kbd key={k}>{k}</Kbd>)
                      )}
                    </dd>
                  </div>
                ))}
            </dl>
          </section>
        ))}
    </div>
  );
}

export function ShortcutPanel() {
  const open = useGanttEditor((s) => s.helpOpen);
  const setOpen = useGanttEditor((s) => s.setHelpOpen);
  const canEdit = useGanttEditor((s) => s.canEdit);
  const resetColWidths = useGanttEditor((s) => s.resetColWidths);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="px-[18px] pt-4 pb-[18px] sm:max-w-[640px]"
        // 닫으면 그리드 칸으로 (없으면 연 곳으로) — 단축키를 보고 바로 이어 쓰게
        finalFocus={() =>
          document.querySelector<HTMLElement>("[data-gantt-grid] [role=gridcell] input") ?? true
        }
      >
        <DialogTitle className="text-[14px]">단축키</DialogTitle>
        <div className="grid grid-cols-1 gap-x-[26px] sm:grid-cols-2">
          <Column groups={LEFT} canEdit={canEdit} />
          <Column groups={RIGHT} canEdit={canEdit} />
        </div>
        <div className="m-0 mt-3 flex items-center justify-between gap-3 text-[11.5px] text-muted-foreground">
          <span>Mac 은 Ctrl 대신 ⌘, Alt 대신 Option. Esc 로 닫아요.</span>
          <button
            type="button"
            onClick={resetColWidths}
            className="h-7 flex-none rounded-md px-2 text-[12px] font-medium text-ink-soft shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-track"
          >
            열 너비 기본값으로
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
