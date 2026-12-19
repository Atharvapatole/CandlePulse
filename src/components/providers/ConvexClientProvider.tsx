"use client";

import { useMemo, type ReactNode } from "react";
import { ConvexAuthNextjsProvider } from "@convex-dev/auth/nextjs";
import { ConvexReactClient } from "convex/react";

const FALLBACK_CONVEX_URL = "https://unconfigured.convex.cloud";

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convexUrl =
    process.env.NEXT_PUBLIC_CONVEX_URL?.trim() || FALLBACK_CONVEX_URL;

  const client = useMemo(() => new ConvexReactClient(convexUrl), [convexUrl]);

  return (
    <ConvexAuthNextjsProvider client={client}>
      {children}
    </ConvexAuthNextjsProvider>
  );
}
