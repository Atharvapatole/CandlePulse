import { NextResponse } from "next/server";
import { api } from "@convex/_generated/api";
import { requireUser } from "@/lib/convex/auth";
import { fetchQuery } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const stats = await fetchQuery(
    api.alerts.getStatistics,
    {},
    { token: auth.ctx.token }
  );

  return NextResponse.json(stats);
}
