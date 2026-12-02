import * as React from "react";

import { cn } from "@/shared/lib/utils";

/** 기본 표면 — 흰 배경 + 1px 링(그림자) + 옅은 그림자 + 14px 라운드 */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "overflow-hidden rounded-xl bg-card text-card-foreground shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgba(16,24,40,0.04)]",
        className,
      )}
      {...props}
    />
  );
}

export { Card };
