import { NextResponse } from "next/server";
import { agentSettingsUpdateSchema } from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import { requireAdmin, requireUser } from "@/lib/convex/auth";
import { fetchMutation, fetchQuery } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const settings = await fetchQuery(
    api.settings.getAgentSettings,
    {},
    { token: auth.ctx.token }
  );
  return NextResponse.json({ settings });
}

export async function PATCH(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = agentSettingsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await fetchMutation(
      api.settings.updateAgentSettings,
      parsed.data,
      { token: auth.ctx.token }
    );
    const saved = await fetchQuery(
      api.settings.getAgentSettings,
      {},
      { token: auth.ctx.token }
    );
    return NextResponse.json({ settings: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 500 }
    );
  }
}
