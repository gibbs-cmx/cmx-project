"use client";

import { usePathname } from "next/navigation";

import { AuthProvider } from "@/shared/auth/auth-context";
import { useSidebarOpen } from "@/shared/lib/sidebar-pref";
import { cn } from "@/shared/lib/utils";
import { Sidebar } from "@/widgets/layout/ui/sidebar";

/**
 * 포털 틀 — 로그인 확인(AuthProvider) + 사이드바 + 본문.
 * 일정 편집은 본문 전체 폭 + 사이드바를 56px 띠로 접는다(UX 개선 2차 P0-1, 펼침은 이 브라우저에 기억).
 * --shell-side = 지금 사이드바 폭 (편집 화면 아래 토스트가 본문 가운데에 오게)
 */
function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wide = pathname.replace(/\/+$/, "") === "/plans/edit";
  const open = useSidebarOpen();
  const railed = wide && !open;

  return (
    <div
      className="flex min-h-dvh flex-col md:flex-row"
      style={{ "--shell-side": railed ? "56px" : "232px" } as React.CSSProperties}
    >
      <Sidebar collapsible={wide} open={!railed} />
      <main
        className={cn(
          "min-w-0 flex-1",
          wide ? "px-4 py-4 md:px-6 md:pt-[18px] md:pb-5" : "px-5 py-8 md:px-12 md:py-10",
        )}
      >
        <div className={cn("mx-auto flex flex-col gap-7", !wide && "max-w-[1160px]")}>
          {children}
        </div>
      </main>
    </div>
  );
}

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Shell>{children}</Shell>
    </AuthProvider>
  );
}
