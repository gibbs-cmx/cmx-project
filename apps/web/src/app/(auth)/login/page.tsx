"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { api } from "@/shared/api/api";
import { ApiError, setAuthToken } from "@/shared/api/http";
import { storeAuthUser } from "@/shared/auth/auth-context";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { LogoMark, PRODUCT_NAME } from "@/shared/ui/logo";

/** 개발 모드 빠른 로그인 — apps/server/prisma/seed.ts 의 로컬 개발 사용자 (비밀번호 test1234, mock 연동) */
const DEV_ACCOUNTS =
  process.env.NODE_ENV === "development"
    ? [
        { label: "관리자", email: "dev-admin@commax.com" },
        { label: "연구원 1", email: "dev-lab1@commax.com" },
        { label: "연구원 2", email: "dev-lab2@commax.com" },
      ]
    : [];
const IS_DEV = process.env.NODE_ENV === "development";
const DEV_PASSWORD = "test1234";

/**
 * 브랜드 패널의 작은 일정표 (장식, 목업 shell-login.reference.html) — [이름, 왼쪽 %, 폭 %, 완료 비율], 폭 0 = 마일스톤.
 * 예시 이름은 가상이다. 붉은 세로선 = 오늘
 */
const SAMPLE_ROWS: [string, number, number, number][] = [
  ["요구사항 정의", 0, 26, 1],
  ["회로 · 기구 설계", 26, 24, 0.8],
  ["설계 검토", 50, 0, 0],
  ["시제품 제작", 52, 26, 0],
  ["검증 시험", 70, 24, 0],
  ["양산 승인", 95, 0, 0],
];

interface LoginError {
  title: string;
  detail?: string;
}

/** 서버 오류 → 사람이 읽을 말 (adr/0003-auth-lab-only.md 실패 응답 표) */
function describeLoginError(err: unknown): LoginError {
  if (!(err instanceof ApiError)) return { title: "로그인하지 못했습니다. 다시 시도해 주세요." };
  if (err.status === 0) {
    return {
      title: "서버에 연결할 수 없습니다.",
      detail: "네트워크를 확인한 뒤 다시 시도해 주세요.",
    };
  }
  if (err.status === 401) {
    return { title: err.message || "이메일 또는 비밀번호가 올바르지 않습니다." };
  }
  if (err.status === 403 && err.code === "LAB_PASSWORD_CHANGE_REQUIRED") {
    return {
      title: "연구소 업무 시스템에서 임시 비밀번호를 먼저 바꿔 주세요.",
      detail:
        "연구소 업무 시스템에 로그인해 비밀번호를 바꾼 뒤, 바꾼 비밀번호로 여기서 다시 로그인하세요.",
    };
  }
  if (err.status === 503 && err.code === "LAB_AUTH_UNAVAILABLE") {
    return {
      title: "연구소 업무 시스템 로그인 확인이 되지 않습니다.",
      detail: "연구소 업무 시스템이 잠시 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.",
    };
  }
  return { title: err.message };
}

/** 로그인 뒤 돌아갈 곳 — ?next=/plans/edit/?id=… (같은 사이트 경로만, "//" 로 시작하는 외부 주소는 무시) */
function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/plans";
}

export default function LoginPage() {
  const router = useRouter();
  // 개발 모드에서는 로컬 시드 계정을 미리 채운다 (배포 빌드에서는 빈 칸)
  const [email, setEmail] = useState(IS_DEV ? "dev-lab1@commax.com" : "");
  const [password, setPassword] = useState(IS_DEV ? DEV_PASSWORD : "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);

  const login = async (loginEmail: string, loginPassword: string) => {
    setError(null);
    setLoading(true);
    try {
      const result = await api.login(loginEmail, loginPassword);
      setAuthToken(result.accessToken);
      storeAuthUser(result.user);
      router.replace(nextPath());
    } catch (err) {
      setError(describeLoginError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void login(email, password);
  };

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <section
        aria-label="소개"
        className="flex flex-1 flex-col justify-between gap-10 bg-ink px-8 py-10 text-white md:px-14 md:py-12"
      >
        <div className="flex items-center gap-2.5">
          <LogoMark size={32} tone="light" />
          <span className="text-base font-bold tracking-[-0.01em]">{PRODUCT_NAME}</span>
        </div>

        <div className="flex max-w-[480px] flex-col">
          <h1 className="m-0 text-[32px] leading-tight font-semibold tracking-[-0.03em] md:text-[40px]">
            작업을 적으면
            <br />
            일정이 그려집니다
          </h1>
          <p className="m-0 mt-6 mb-7 max-w-[460px] text-[15px] leading-[1.7] text-side-text">
            작업과 기간, 앞뒤 순서만 적으면 주말 · 공휴일을 건너 날짜를 계산하고 Gantt 차트로
            그립니다. 앞 작업이 밀리면 뒤 작업도 함께 밀리고, 링크 하나로 모두가 같은 일정을 봅니다.
          </p>
          <div
            aria-hidden="true"
            className="rounded-[14px] border border-[#2c2f35] bg-side-raised px-[18px] pt-4 pb-[18px] max-sm:hidden"
          >
            <div className="num mb-2.5 flex justify-between text-[10.5px] font-medium text-[#7f838b]">
              <span>11월</span>
              <span>12월</span>
              <span>1월</span>
              <span>2월</span>
            </div>
            {SAMPLE_ROWS.map(([name, left, width, done]) => (
              <div key={name} className="flex h-[22px] items-center text-[11.5px] text-[#c9cbd0]">
                <span className="w-28 flex-none truncate">{name}</span>
                <div className="relative h-full flex-1">
                  {width === 0 ? (
                    <span
                      className="absolute top-1.5 size-2.5 rotate-45 bg-white"
                      style={{ left: `calc(${left}% - 5px)` }}
                    />
                  ) : (
                    <span
                      className="absolute top-1.5 h-2.5 overflow-hidden rounded-[3px] bg-[#3a3f4a]"
                      style={{ left: `${left}%`, width: `${width}%` }}
                    >
                      <span
                        className="block h-full bg-cobalt"
                        style={{ width: `${done * 100}%` }}
                      />
                    </span>
                  )}
                  <span className="absolute -top-1 -bottom-1 left-[44%] w-[1.5px] bg-bad" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <span className="text-xs text-[#8a8d93]">COMMAX 연구소 · 설치 없이 브라우저에서</span>
      </section>

      <section aria-label="로그인" className="flex flex-1 items-center justify-center px-6 py-12">
        <form onSubmit={handleSubmit} className="flex w-full max-w-[380px] flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <h2 className="m-0 text-2xl font-semibold tracking-[-0.02em]">로그인</h2>
            <p className="m-0 text-muted-foreground">
              연구소 업무 시스템 계정 그대로 로그인합니다.
            </p>
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-[13px] text-ink-soft">
                이메일
              </Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-12 rounded-lg text-[15px]"
                autoFocus
                required
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-[13px] text-ink-soft">
                비밀번호
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-12 rounded-lg text-[15px]"
                required
              />
            </div>
          </div>
          {error && (
            <div
              role="alert"
              className="flex flex-col gap-1 rounded-md bg-bad-bg px-3.5 py-2.5 text-[13px] text-bad-fg"
            >
              <span className="font-semibold">{error.title}</span>
              {error.detail && <span>{error.detail}</span>}
            </div>
          )}
          <Button type="submit" size="lg" className="h-[50px]" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />}
            {loading ? "로그인 중..." : "로그인"}
          </Button>
          <p className="m-0 -mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
            계정이 없거나 비밀번호를 잊었다면{" "}
            <b className="font-semibold text-ink-soft">연구소 업무 시스템</b>
            에서 해결합니다 — 여기서는 계정을 따로 만들지 않아요.
          </p>
          {DEV_ACCOUNTS.length > 0 && (
            <div className="flex flex-col gap-2 rounded-lg border border-dashed border-line-strong p-3">
              <span className="text-xs font-semibold text-muted-foreground">
                개발용 빠른 로그인 (로컬 시드 계정, 비밀번호 {DEV_PASSWORD})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {DEV_ACCOUNTS.map((acc) => (
                  <Button
                    key={acc.email}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading}
                    title={acc.email}
                    onClick={() => void login(acc.email, DEV_PASSWORD)}
                  >
                    {acc.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
