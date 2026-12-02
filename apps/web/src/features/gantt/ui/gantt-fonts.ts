import { Inter, Noto_Sans_KR } from "next/font/google";

/**
 * Gantt 편집 화면 글꼴 (간트 재디자인, 지시서 1장) — Inter(영문 · 숫자) + Noto Sans KR(한글).
 * 앱 틀의 글꼴(Pretendard · IBM Plex Mono, app/layout.tsx)과 같은 방식(next/font — 빌드 때 받아 함께 배포, 외부 CDN 없음)으로,
 * 편집 화면에서만 불러 그 바깥(로그인 · 목록 · 사이드바)에는 영향이 없다. 쓰는 곳은 globals.css 의 --font-gantt
 */
export const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

// 한글은 Google 이 글자 묶음별(unicode-range)로 나눠 주므로 쓰는 글자의 묶음만 받는다. 미리 받기(preload)는 latin 만 가능해 끈다
export const notoSansKr = Noto_Sans_KR({
  variable: "--font-noto-kr",
  // 가변 글꼴 하나(굵기 100~900) — 굵기마다 따로 받지 않는다
  display: "swap",
  preload: false,
});

/** 편집 화면 바깥 상자에 붙이는 클래스 — 글꼴 변수 + 글꼴 + 숫자 tnum */
export const GANTT_FONT_CLASS = `${inter.variable} ${notoSansKr.variable} font-gantt gantt-scope`;
