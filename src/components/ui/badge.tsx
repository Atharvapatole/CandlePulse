import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide transition-colors",
  {
    variants: {
      variant: {
        default: "border-slate-700 bg-slate-800/80 text-slate-200",
        success: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
        danger: "border-rose-500/35 bg-rose-500/15 text-rose-300",
        warning: "border-amber-500/35 bg-amber-500/15 text-amber-300",
        info: "border-sky-500/35 bg-sky-500/15 text-sky-300",
        muted: "border-slate-700/70 bg-slate-900/70 text-slate-400",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}
