import { cn } from "@/shared/lib/utils";

/**
 * COMMAX Project 로고 — 계단처럼 어긋난 막대 3개 (Gantt 막대가 순서대로 이어지는 모양).
 * docs/design/shell-login.reference.html 의 SVG 그대로. 잉크 바탕에 흰 막대, 잉크 패널 위에서는 반대(tone="light").
 * 장식이라 aria-hidden — 이름은 옆 글자나 링크의 aria-label 이 말한다
 */
export function LogoMark({
  size = 32,
  tone = "dark",
  className,
}: {
  /** 바깥 네모 한 변(px) — 막대는 그 안의 56% */
  size?: number;
  tone?: "dark" | "light";
  className?: string;
}) {
  const bars = Math.round(size * 0.56);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex flex-none items-center justify-center",
        tone === "dark" ? "bg-ink text-white" : "bg-white text-ink",
        className,
      )}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.31) }}
    >
      <svg width={bars} height={bars} viewBox="0 0 18 18" fill="currentColor">
        <rect x="1" y="2.5" width="9" height="3" rx="1" />
        <rect x="4.5" y="7.5" width="9" height="3" rx="1" />
        <rect x="8" y="12.5" width="9" height="3" rx="1" />
      </svg>
    </span>
  );
}

/** 제품 이름 — 로고 화면 · 사이드바 · 탭 제목에 같은 글자를 쓴다 */
export const PRODUCT_NAME = "COMMAX Project";
