import { NextResponse } from "next/server";
import { api } from "@convex/_generated/api";
import { requireUser } from "@/lib/convex/auth";
import { fetchQuery } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));

  const alerts = await fetchQuery(
    api.alerts.listAlerts,
    { limit },
    { token: auth.ctx.token }
  );

  return NextResponse.json({ alerts });
}
