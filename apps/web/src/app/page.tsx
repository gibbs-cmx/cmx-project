"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** / → /plans (정적 배포라 서버 리다이렉트 대신 화면에서 넘긴다) */
export default function RootPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/plans");
  }, [router]);
  return null;
}
