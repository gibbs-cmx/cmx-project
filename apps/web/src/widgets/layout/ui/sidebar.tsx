"use client";

import { CalendarRange, ChevronLeft, ChevronRight, LogOut, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAuth } from "@/shared/auth/auth-context";
import { setSidebarOpen } from "@/shared/lib/sidebar-pref";
import { cn } from "@/shared/lib/utils";
import { LogoMark, PRODUCT_NAME } from "@/shared/ui/logo";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

/** 메뉴 — 지금은 "일정" 하나 (권한별 거르기 없음) */
const NAV: NavItem[] = [{ href: "/plans", label: "일정", icon: CalendarRange }];

/** 현재 경로가 이 메뉴 아래인가 — 정적 배포의 끝 "/" 를 무시한다 (/plans/ · /plans/edit/?id=) */
function isActive(pathname: string, href: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === href || path.startsWith(`${href}/`);
}

/** 사용자 카드 — 이니셜 · 이름 · 이메일 + 로그아웃 */
function UserCard() {
  const { user, logout } = useAuth();
  return (
    <div className="ml-auto flex items-center gap-2.5 md:mt-auto md:ml-0 md:border-t md:border-line-soft md:px-1 md:pt-4">
      <div
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-track text-sm font-bold text-ink-soft max-md:hidden"
      >
        {user?.name.slice(0, 1)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-px leading-tight max-md:hidden">
        <span className="truncate text-sm font-semibold text-ink">{user?.name}</span>
        <span className="truncate text-xs text-muted-foreground" title={user?.email}>
          {user?.email}
        </span>
      </div>
      <button
        type="button"
        onClick={logout}
        aria-label="로그아웃"
        title="로그아웃"
        className="flex size-10 shrink-0 items-center justify-center rounded-lg text-sub outline-none hover:bg-track hover:text-ink focus-visible:ring-4 focus-visible:ring-ring/20 md:size-8"
      >
        <LogOut className="size-4" strokeWidth={1.8} />
      </button>
    </div>
  );
}

/**
 * 접힌 띠 (56px) — 편집 화면 전용 (UX 개선 2차 P0-1, 사용자 승인). 로고 · 메뉴 · 펼치기 · 내 이니셜.
 * md 미만에서는 펼친 사이드바(위쪽 가로 막대)를 쓴다
 */
function Rail({ pathname }: { pathname: string }) {
  const { user } = useAuth();
  return (
    <aside
      aria-label="주 메뉴 (접힘)"
      className="sticky top-0 hidden h-dvh w-rail shrink-0 flex-col items-center gap-3.5 border-r border-line bg-card py-3.5 md:flex"
    >
      <Link href="/plans" aria-label={`${PRODUCT_NAME} — 일정 목록으로`} className="rounded-[10px]">
        <LogoMark size={32} />
      </Link>
      <nav aria-label="주 메뉴" className="flex flex-col gap-1">
        {NAV.map((item) => {
          const current = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex size-11 flex-col items-center justify-center gap-px rounded-[10px] text-[10px] font-semibold",
                current ? "bg-track text-ink" : "text-sub hover:bg-paper hover:text-ink",
              )}
            >
              <Icon className="size-[18px]" strokeWidth={2} aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <button
        type="button"
        onClick={() => setSidebarOpen(true)}
        aria-label="메뉴 펼치기"
        title="메뉴 펼치기"
        className="flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-ink focus-visible:ring-2 focus-visible:ring-cobalt"
      >
        <ChevronRight className="size-4" />
      </button>
      <span
        title={user ? `${user.name} · ${user.email}` : undefined}
        className="mt-auto flex size-8 items-center justify-center rounded-full bg-track text-xs font-bold text-ink-soft"
      >
        {user?.name.slice(0, 1)}
      </span>
    </aside>
  );
}

/**
 * 포털 사이드바 — 폭 232px · 흰 배경 + 오른쪽 1px 선. 현재 메뉴 = 옅은 회색 칩 + 600, aria-current.
 * md(768px) 미만에서는 위쪽 가로 막대. collapsible(편집 화면)이면 접힌 띠(Rail)로 접을 수 있다 — 선택은 이 브라우저에 기억
 */
export function Sidebar({
  collapsible = false,
  open = true,
}: {
  collapsible?: boolean;
  open?: boolean;
}) {
  const pathname = usePathname();
  if (collapsible && !open)
    return (
      <>
        <Rail pathname={pathname} />
        <div className="md:hidden">
          <Sidebar />
        </div>
      </>
    );

  return (
    <aside className="shrink-0 border-line bg-card text-ink max-md:border-b md:w-sidebar md:border-r">
      <div className="flex items-center gap-3 px-4 py-3 md:sticky md:top-0 md:h-dvh md:flex-col md:items-stretch md:gap-[22px] md:py-6">
        <div className="flex items-center gap-1">
          <Link
            href="/plans"
            aria-label={`${PRODUCT_NAME} — 일정 목록으로`}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md md:px-2"
          >
            <LogoMark size={32} />
            <span className="text-base font-bold tracking-[-0.01em] whitespace-nowrap max-sm:hidden">
              {PRODUCT_NAME}
            </span>
          </Link>
          {collapsible && (
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="메뉴 접기"
              title="메뉴 접기"
              className="hidden size-8 flex-none items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-ink focus-visible:ring-2 focus-visible:ring-cobalt md:flex"
            >
              <ChevronLeft className="size-4" />
            </button>
          )}
        </div>

        <nav aria-label="주 메뉴" className="flex gap-0.5 md:flex-col">
          {NAV.map((item) => {
            const current = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center gap-3 rounded-[10px] px-3 text-sm whitespace-nowrap transition-colors",
                  current
                    ? "bg-track font-semibold text-ink"
                    : "font-medium text-sub hover:bg-paper hover:text-ink",
                )}
              >
                <Icon className="size-[17px]" strokeWidth={2} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <UserCard />
      </div>
    </aside>
  );
}
