import { NextResponse } from "next/server";
import { api } from "@convex/_generated/api";
import { requireAdmin } from "@/lib/convex/auth";
import { fetchMutation } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const res = await fetchMutation(
    api.settings.setMonitoringEnabled,
    { enabled: false },
    { token: auth.ctx.token }
  );
  return NextResponse.json(res);
}
